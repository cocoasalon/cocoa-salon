import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { Customer } from '../../customers/entities/customer.entity';
import {
  PaymentCompletionEvent,
  PaymentCompletionPort,
} from '../../payments/interfaces/payment-completion.interface';
import { PaymentCompletionDispatcher } from '../../payments/payments.module';
import { ORDER_STATUS_CHANGED } from '../constants/order-events.constants';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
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

    if (
      event.status === 'REJECTED' &&
      event.reason === 'EXPIRED' &&
      event.manager
    ) {
      await this.inventoryCoordinator?.releaseOrderReservations(
        event.orderId,
        event.manager,
        event.correlationId,
      );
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

    // 2. Avanzar estado de Order (NEW -> PENDING) y registrar historial
    const order = await tx.findOne(Order, { where: { id: event.orderId } });
    if (order && order.status === OrderStatus.NEW) {
      const previousStatus = order.status;
      order.status = OrderStatus.PENDING;

      if (order.customerId && !order.customerMetricsCountedAt) {
        order.customerMetricsCountedAt = new Date();
        const customer = await tx.findOne(Customer, {
          where: { id: order.customerId },
        });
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
      }
    }
  }
}
