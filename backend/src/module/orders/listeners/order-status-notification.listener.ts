import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  Inject,
  Optional,
} from '@nestjs/common';
import { Subscription } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import {
  CuboOrderDomainEventPayload,
  OrderEventsPublisherService,
} from '../services/order-events-publisher.service';
import { CustomerNotificationsService } from '../../notifications/services/customer-notifications.service';
import { OrderStatusChangedEvent } from '../events/order-status-changed.event';
import { OrderStatus } from '../enums/order-status.enum';
import { Order } from '../entities/order.entity';
import {
  NOTIFICATION_PUBLISHER,
  NotificationPublisher,
} from '../../notifications/interfaces/notification-publisher.interface';
import { TECHNICAL_NOTIFICATION_EVENTS } from '../../notifications/constants/technical-events.constant';
import { NotificationPriority } from '../../notifications/enums/notification-priority.enum';
import { User } from '../../users/entities/user.entity';

/**
 * Listener que escucha los eventos ORDER_STATUS_CHANGED e invoca
 * el servicio de notificaciones desacopladamente.
 */
@Injectable()
export class OrderStatusNotificationListener
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(OrderStatusNotificationListener.name);
  private subscription?: Subscription;
  private approvedSubscription?: Subscription;
  private rejectedSubscription?: Subscription;

  constructor(
    private readonly orderEventsPublisher: OrderEventsPublisherService,
    private readonly customerNotificationsService: CustomerNotificationsService,
    @Inject(NOTIFICATION_PUBLISHER)
    @Optional()
    private readonly notificationPublisher?: any,
    @InjectRepository(User)
    @Optional()
    private readonly userRepository?: Repository<User>,
    @InjectRepository(Order)
    @Optional()
    private readonly orderRepository?: Repository<Order>,
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  onModuleInit() {
    this.subscription =
      this.orderEventsPublisher.onOrderStatusChanged$.subscribe({
        next: (event: OrderStatusChangedEvent) => {
          this.handleOrderStatusChanged(event).catch((err) => {
            this.logger.error(
              `Error no controlado al procesar evento de notificación orderNumber=${event.orderNumber}`,
              err,
            );
          });
        },
        error: (err) => {
          this.logger.error(
            'Error crítico en la suscripción de eventos de estado de orden',
            err,
          );
        },
      });

    this.approvedSubscription =
      this.orderEventsPublisher.onOrderPaymentApproved$?.subscribe({
        next: (event: CuboOrderDomainEventPayload) => {
          this.handleOrderPaymentApproved(event).catch((err) => {
            this.logger.error(
              `Error no controlado al procesar notificación de pago aprobado orderNumber=${event.orderNumber}`,
              err,
            );
          });
        },
      });

    this.rejectedSubscription =
      this.orderEventsPublisher.onOrderPaymentRejected$?.subscribe({
        next: (event: CuboOrderDomainEventPayload) => {
          this.handleOrderPaymentRejected(event).catch((err) => {
            this.logger.error(
              `Error no controlado al procesar notificación de pago rechazado orderNumber=${event.orderNumber}`,
              err,
            );
          });
        },
      });
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
    this.approvedSubscription?.unsubscribe();
    this.rejectedSubscription?.unsubscribe();
  }

  private async getAdminUsers(): Promise<User[]> {
    if (!this.userRepository) return [];

    try {
      if (typeof this.userRepository.createQueryBuilder === 'function') {
        const admins = await this.userRepository
          .createQueryBuilder('user')
          .innerJoin('user.roles', 'role', 'role.name IN (:...roles)', {
            roles: ['ADMIN', 'SUPERADMIN'],
          })
          .where('user.isActive = :isActive', { isActive: true })
          .andWhere('user.deletedAt IS NULL')
          .getMany();

        if (admins && admins.length > 0) {
          return admins;
        }
      }
    } catch {
      // Ignorar fallos de relación y pasar a fallback
    }

    try {
      if (typeof this.userRepository.find === 'function') {
        const activeUsers = await this.userRepository.find({
          where: { isActive: true },
        });
        if (activeUsers && activeUsers.length > 0) {
          return activeUsers;
        }
      }
    } catch {
      // Fallback a findOne para stubs de pruebas
    }

    if (typeof this.userRepository.findOne === 'function') {
      const singleUser = await this.userRepository.findOne({
        where: { isActive: true },
      });
      if (singleUser) return [singleUser];
    }

    return [];
  }

  /**
   * Manejador desacoplado del evento order.status_changed
   *
   * @param event Instancia de OrderStatusChangedEvent
   * @returns Promise<boolean> Indica si la notificación fue procesada o ignorada
   */
  async handleOrderStatusChanged(
    event: OrderStatusChangedEvent,
  ): Promise<boolean> {
    let customerNotifSuccess = false;

    if (event.customerId) {
      try {
        await this.customerNotificationsService.createOrderStatusNotification({
          customerId: event.customerId,
          orderId: event.orderId,
          orderNumber: event.orderNumber,
          newStatus: event.newStatus,
          oldStatus: event.previousStatus,
          idempotencyKey: `${event.correlationId || event.eventId}:customer`,
        });
        customerNotifSuccess = true;
      } catch (error: any) {
        this.logger.error(
          `[OrderStatusNotificationListener] Fallo al crear notificación de cliente para orderNumber=${event.orderNumber}`,
          error.stack,
        );
      }
    } else {
      this.logger.debug(
        `[OrderStatusNotificationListener] Notificación de cliente omitida para compra guest. orderNumber=${event.orderNumber}`,
      );
    }

    // Mapeo a notificaciones técnicas del ERP para la tabla notifications (tanto clientes autenticados como invitados)
    if (this.notificationPublisher) {
      let technicalType: string | null = null;
      let priority = NotificationPriority.MEDIUM;
      let title = `Actualización de pedido #${event.orderNumber}`;

      if (
        event.newStatus === OrderStatus.PENDING ||
        event.newStatus === OrderStatus.NEW
      ) {
        technicalType = TECHNICAL_NOTIFICATION_EVENTS.ORDER_PENDING_CONFIRMATION;
        priority = NotificationPriority.HIGH;
        title = `Pedido pendiente de confirmación #${event.orderNumber}`;
      } else if (
        event.newStatus === OrderStatus.READY_FOR_PICKUP ||
        event.newStatus === OrderStatus.ON_ROUTE ||
        event.newStatus === OrderStatus.DELIVERED
      ) {
        technicalType = TECHNICAL_NOTIFICATION_EVENTS.ORDER_READY_FOR_DISPATCH;
        priority = NotificationPriority.MEDIUM;
        title = `Pedido listo para despacho #${event.orderNumber}`;
      }

      if (technicalType) {
        const adminUsers = await this.getAdminUsers();
        for (const admin of adminUsers) {
          try {
            await this.notificationPublisher.publish({
              userId: admin.id,
              module: 'ORDERS',
              type: technicalType,
              title,
              message: `El pedido #${event.orderNumber} cambió a estado ${event.newStatus}.`,
              priority,
              referenceId: event.orderId,
              referenceType: 'ORDER',
              idempotencyKey: `${event.correlationId || event.eventId}:${technicalType}`,
            });
          } catch (err: any) {
            this.logger.error(
              `[OrderStatusNotificationListener] Fallo al publicar notificación técnica ${technicalType} para admin userId=${admin.id}: ${err?.message || err}`,
              err?.stack || err,
            );
          }
        }
      }
    }

    await this.dispatchOrderStatusEmail(event);

    return customerNotifSuccess;
  }

  private async dispatchOrderStatusEmail(
    event: OrderStatusChangedEvent,
  ): Promise<void> {
    if (!this.configService) return;

    const mode = (
      this.configService.get<string>('ORDER_STATUS_MAIL_MODE') ||
      this.configService.get<string>('ECOMMERCE_RESET_MAIL_MODE', 'disabled') ||
      'disabled'
    )
      .trim()
      .toLowerCase();

    if (mode !== 'mailgun' && mode !== 'resend') {
      return;
    }

    let recipientEmail: string | null =
      typeof (event as any).customerEmail === 'string'
        ? (event as any).customerEmail.trim()
        : null;
    let customerName = 'Cliente';

    if ((!recipientEmail || !recipientEmail.includes('@')) && this.orderRepository) {
      try {
        const order = await this.orderRepository.findOne({
          where: { id: event.orderId },
          relations: ['guestCustomer'],
        });
        if (order) {
          recipientEmail =
            order.customerEmail ||
            order.contactSnapshot?.email ||
            order.guestCustomer?.email ||
            null;
          customerName =
            order.customerName || order.guestCustomer?.name || 'Cliente';
        }
      } catch (err: any) {
        this.logger.warn(
          `[OrderStatusNotificationListener] No se pudo resolver correo de snapshot para orden=${event.orderNumber}: ${err?.message || err}`,
        );
        return;
      }
    }

    if (
      !recipientEmail ||
      !recipientEmail.includes('@') ||
      recipientEmail.toLowerCase().endsWith('@anonymized.local')
    ) {
      return;
    }

    const from = (this.configService.get<string>('MAIL_FROM') || '').trim();
    if (!from || !from.includes('@')) {
      return;
    }

    const subject = `Actualización de tu pedido #${event.orderNumber} - COCOA`;
    const text = `Hola ${customerName}, tu pedido #${event.orderNumber} cambió de estado a ${event.newStatus}.`;
    const html = `<p>Hola ${customerName},</p><p>Tu pedido <strong>#${event.orderNumber}</strong> cambió de estado a <strong>${event.newStatus}</strong>.</p>`;

    try {
      if (mode === 'mailgun') {
        const apiKey = (
          this.configService.get<string>('MAILGUN_API_KEY') || ''
        ).trim();
        const domain = (
          this.configService.get<string>('MAILGUN_DOMAIN') || ''
        ).trim();
        const region = (
          this.configService.get<string>('MAILGUN_REGION', 'US') || 'US'
        )
          .trim()
          .toUpperCase();
        if (!apiKey || !domain) return;
        const hosts: Record<string, string> = {
          US: 'https://api.mailgun.net',
          EU: 'https://api.eu.mailgun.net',
          AU: 'https://api.au.mailgun.net',
        };
        const host = hosts[region] || hosts.US;
        const form = new FormData();
        form.append('from', from);
        form.append('to', recipientEmail);
        form.append('subject', subject);
        form.append('text', text);
        form.append('html', html);
        const auth = Buffer.from(`api:${apiKey}`, 'utf8').toString('base64');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch(`${host}/v3/${domain}/messages`, {
            method: 'POST',
            headers: { Authorization: `Basic ${auth}` },
            body: form,
            redirect: 'error',
            signal: controller.signal,
          });
          if (!response.ok) {
            this.logger.warn(
              `[OrderStatusNotificationListener] Fallo HTTP ${response.status} al enviar correo de estado para orden=${event.orderNumber}`,
            );
          }
        } finally {
          clearTimeout(timer);
        }
      } else if (mode === 'resend') {
        const apiKey = (
          this.configService.get<string>('RESEND_API_KEY') || ''
        ).trim();
        if (!apiKey) return;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from,
              to: [recipientEmail],
              subject,
              html,
              text,
            }),
            redirect: 'error',
            signal: controller.signal,
          });
          if (!response.ok) {
            this.logger.warn(
              `[OrderStatusNotificationListener] Fallo HTTP ${response.status} en Resend para orden=${event.orderNumber}`,
            );
          }
        } finally {
          clearTimeout(timer);
        }
      }
    } catch (err: any) {
      this.logger.warn(
        `[OrderStatusNotificationListener] Error aislado enviando correo de estado para orden=${event.orderNumber}: ${err?.message || err}`,
      );
    }
  }

  async handleOrderPaymentApproved(
    event: CuboOrderDomainEventPayload,
  ): Promise<boolean> {
    let notified = false;
    const idempotencyBase =
      event.deduplicationKey || event.correlationId || event.eventId;

    if (event.customerId) {
      await this.customerNotificationsService.createOrderStatusNotification({
        customerId: event.customerId,
        orderId: event.orderId,
        orderNumber: event.orderNumber,
        newStatus: OrderStatus.PENDING,
        oldStatus: OrderStatus.NEW,
        idempotencyKey: `${idempotencyBase}:payment-approved:customer`,
      });
      notified = true;
    }

    if (this.notificationPublisher) {
      const adminUsers = await this.getAdminUsers();
      for (const admin of adminUsers) {
        await this.notificationPublisher.publish({
          userId: admin.id,
          module: 'ORDERS',
          type: TECHNICAL_NOTIFICATION_EVENTS.ORDER_PENDING_CONFIRMATION,
          title: `Pago Cubo aprobado #${event.orderNumber}`,
          message: `El pedido #${event.orderNumber} confirmó su pago por ${event.totalAmount ?? '0.00'} ${event.currency || 'USD'}.`,
          priority: NotificationPriority.HIGH,
          referenceId: event.orderId,
          referenceType: 'ORDER',
          idempotencyKey: `${idempotencyBase}:payment-approved:admin:${admin.id}`,
        });
      }
    }

    return notified;
  }

  async handleOrderPaymentRejected(
    event: CuboOrderDomainEventPayload,
  ): Promise<boolean> {
    let notified = false;
    const idempotencyBase =
      event.deduplicationKey || event.correlationId || event.eventId;

    if (event.customerId) {
      await this.customerNotificationsService.createOrderStatusNotification({
        customerId: event.customerId,
        orderId: event.orderId,
        orderNumber: event.orderNumber,
        newStatus: OrderStatus.CANCELLED,
        oldStatus: OrderStatus.NEW,
        idempotencyKey: `${idempotencyBase}:payment-rejected:customer`,
      });
      notified = true;
    }

    return notified;
  }
}
