import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { EntityManager } from 'typeorm';
import { CartItem } from '../../cart/entities/cart-item.entity';
import { Cart } from '../../cart/entities/cart.entity';
import { CartStatus } from '../../cart/enums/cart-status.enum';
import { Customer } from '../../customers/entities/customer.entity';
import {
  PaymentCompletionEvent,
  PaymentCompletionPort,
} from '../../payments/interfaces/payment-completion.interface';
import { PaymentCompletionDispatcher } from '../../payments/payments.module';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import {
  ORDER_PAYMENT_APPROVED,
  ORDER_PAYMENT_REJECTED,
  ORDER_STATUS_CHANGED,
} from '../constants/order-events.constants';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderInventoryCoordinatorService } from './order-inventory-coordinator.service';
import { OrderOutboxService } from './order-outbox.service';

/**
 * Adaptador desacoplado en OrdersModule que recibe notificaciones de
 * finalización de pago desde PaymentsModule sin crear dependencias circulares.
 */
@Injectable()
export class OrderPaymentCompletionHandler
  implements PaymentCompletionPort, OnModuleInit
{
  private readonly logger = new Logger(OrderPaymentCompletionHandler.name);

  constructor(
    @Optional()
    private readonly dispatcher?: PaymentCompletionDispatcher,
    @Optional()
    private readonly inventoryCoordinator?: OrderInventoryCoordinatorService,
    @Optional()
    private readonly outboxService?: OrderOutboxService,
  ) {}

  onModuleInit(): void {
    this.dispatcher?.registerHandler(this);
  }

  async onPaymentCompleted(event: PaymentCompletionEvent): Promise<void> {
    this.logger.log(
      `order_payment_completion_received orderId=${event.orderId} attemptId=${event.attemptId} status=${event.status}`,
    );

    if (event.status === 'REJECTED' && event.manager) {
      if (event.reason === 'EXPIRED') {
        await this.inventoryCoordinator?.releaseOrderReservations(
          event.orderId,
          event.manager,
          event.correlationId,
        );
      }

      if (this.outboxService) {
        const tx = event.manager;
        const payment =
          typeof tx.findOne === 'function'
            ? await tx.findOne(Payment, { where: { orderId: event.orderId } })
            : null;
        const order =
          typeof tx.findOne === 'function'
            ? await tx.findOne(Order, { where: { id: event.orderId } })
            : null;

        // Supresión de rechazo atrasado si el pago ya fue aprobado o existe un intento más reciente activo/pendiente/exitoso
        let suppressRejection = payment?.status === PaymentStatus.APPROVED;
        if (!suppressRejection && payment && typeof tx.find === 'function') {
          const attempts = await tx.find(PaymentAttempt, {
            where: { paymentId: payment.id },
          });
          suppressRejection = (attempts || []).some(
            (att) =>
              att.id !== event.attemptId &&
              (att.status === PaymentAttemptStatus.ACTIVE ||
                att.status === PaymentAttemptStatus.PENDING ||
                att.status === PaymentAttemptStatus.SUCCEEDED),
          );
        }

        if (!suppressRejection && order) {
          await this.outboxService.enqueue(tx, {
            aggregateId: order.id,
            eventType: ORDER_PAYMENT_REJECTED,
            deduplicationKey: `${order.id}:${ORDER_PAYMENT_REJECTED}:${event.attemptId}`,
            correlationId: event.correlationId ?? null,
            payload: {
              eventId: crypto.randomUUID(),
              orderId: order.id,
              orderNumber: order.orderNumber,
              customerId: order.customerId ?? null,
              attemptId: event.attemptId,
              status: order.status,
              reason: event.reason || 'REJECTED',
              totalAmount: order.totalAmount,
              currency: 'USD',
            },
          });
        }
      }
      return;
    }

    if (event.status !== 'APPROVED' || !event.manager) {
      return;
    }

    const tx = event.manager;

    // 1. Consumir reservas activas y descontar stock físico en el mismo EntityManager
    await this.inventoryCoordinator?.consumeOrderReservations(
      event.orderId,
      tx,
      event.correlationId,
    );

    // 2. Avanzar estado de Order (NEW -> PENDING), contar métricas bajo bloqueo y limpiar carrito quirúrgicamente
    const order = await tx.findOne(Order, { where: { id: event.orderId } });
    if (order && order.status === OrderStatus.NEW) {
      const previousStatus = order.status;
      order.status = OrderStatus.PENDING;

      if (order.customerId && !order.customerMetricsCountedAt) {
        order.customerMetricsCountedAt = new Date();
        let customer: Customer | null = null;
        if (typeof tx.createQueryBuilder === 'function') {
          customer = await tx
            .createQueryBuilder(Customer, 'c')
            .setLock('pessimistic_write')
            .where('c.id = :id', { id: order.customerId })
            .getOne();
        }
        if (!customer && typeof tx.findOne === 'function') {
          customer = await tx.findOne(Customer, {
            where: { id: order.customerId },
          });
        }
        if (customer) {
          customer.totalOrders = Number(customer.totalOrders || 0) + 1;
          customer.totalSpent = (
            Number(customer.totalSpent || 0) + Number(order.totalAmount || 0)
          ).toFixed(2);
          customer.lastOrderAt = event.processedAt ?? new Date();
          await tx.save(Customer, customer);
        }
      }

      await tx.save(Order, order);

      await this.cleanupPurchasedCartItems(order, tx);

      const history = tx.create(OrderStatusHistory, {
        orderId: order.id,
        statusBefore: previousStatus,
        statusAfter: OrderStatus.PENDING,
        notes: 'Pago Cubo confirmado atómicamente',
        changedById: null,
        correlationId: event.correlationId,
      });
      await tx.save(OrderStatusHistory, history);

      // 3. Registrar evento de dominio en Outbox dentro de la misma transacción
      if (this.outboxService) {
        await this.outboxService.enqueue(tx, {
          aggregateId: order.id,
          eventType: ORDER_STATUS_CHANGED,
          correlationId: event.correlationId ?? null,
          payload: {
            eventId: crypto.randomUUID(),
            correlationId: event.correlationId ?? null,
            orderId: order.id,
            orderNumber: order.orderNumber,
            customerId: order.customerId ?? null,
            previousStatus,
            newStatus: OrderStatus.PENDING,
            changedById: null,
            changedAt: new Date(),
          },
        });
        await this.outboxService.enqueue(tx, {
          aggregateId: order.id,
          eventType: ORDER_PAYMENT_APPROVED,
          deduplicationKey: `${order.id}:${ORDER_PAYMENT_APPROVED}`,
          correlationId: event.correlationId ?? null,
          payload: {
            eventId: crypto.randomUUID(),
            orderId: order.id,
            orderNumber: order.orderNumber,
            customerId: order.customerId ?? null,
            status: OrderStatus.PENDING,
            totalAmount: order.totalAmount,
            currency: 'USD',
          },
        });
      }
    }
  }

  private async cleanupPurchasedCartItems(
    order: Order,
    tx: EntityManager,
  ): Promise<void> {
    const snapshot = order.contactSnapshot as Record<string, any> | undefined;
    if (
      !snapshot ||
      snapshot.checkoutSource !== CheckoutSource.CART ||
      !order.customerId
    ) {
      return;
    }

    const purchasedItems: Array<{ variantId: string; quantity: number }> =
      Array.isArray(snapshot.purchasedCartItems)
        ? snapshot.purchasedCartItems
        : [];
    if (purchasedItems.length === 0) {
      return;
    }

    let cartId: string | null = snapshot.cartId || null;
    if (!cartId && typeof tx.findOne === 'function') {
      const activeCart = await tx.findOne(Cart, {
        where: { customerId: order.customerId, status: CartStatus.ACTIVE },
      });
      cartId = activeCart?.id ?? null;
    }
    if (!cartId) {
      return;
    }

    for (const item of purchasedItems) {
      if (!item?.variantId || !Number.isInteger(item.quantity) || item.quantity <= 0) {
        continue;
      }
      const cartItem = await tx.findOne(CartItem, {
        where: { cartId, variantId: item.variantId },
      });
      if (!cartItem) {
        continue;
      }

      if (cartItem.quantity > item.quantity) {
        cartItem.quantity -= item.quantity;
        await tx.save(CartItem, cartItem);
      } else if (typeof tx.delete === 'function') {
        await tx.delete(CartItem, { id: cartItem.id });
      }
    }
  }
}
