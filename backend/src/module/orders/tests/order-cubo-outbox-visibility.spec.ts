import { EntityManager, Repository } from 'typeorm';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import {
  ORDER_PAYMENT_APPROVED,
  ORDER_PAYMENT_REJECTED,
  ORDER_RECEIVED_PENDING_PAYMENT,
} from '../constants/order-events.constants';
import { OrderOutbox } from '../entities/order-outbox.entity';
import { Order } from '../entities/order.entity';
import { DeliveryMethod } from '../enums/delivery-method.enum';
import { OrderOutboxStatus } from '../enums/order-outbox-status.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderStatusNotificationListener } from '../listeners/order-status-notification.listener';
import { OrdersService } from '../orders.service';
import { OrderEventsPublisherService } from '../services/order-events-publisher.service';
import { OrderOutboxService } from '../services/order-outbox.service';
import { OrderPaymentCompletionHandler } from '../services/order-payment-completion.handler';

describe('BE-CUBO-24: Notificaciones, outbox y visibilidad administrativa ERP', () => {
  it('1. Encola recepción pendiente sanitizada sin secretos y encola aprobación dentro de la transacción autoritativa', async () => {
    const outboxRecords: OrderOutbox[] = [];
    const tx = {
      find: jest.fn(async (entity: unknown, options: any) => {
        if (entity === OrderOutbox) {
          return outboxRecords.filter(
            (r) =>
              r.aggregateId === options?.where?.aggregateId &&
              r.eventType === options?.where?.eventType,
          );
        }
        return [];
      }),
      findOne: jest.fn(async (entity: unknown, options: any) => {
        if (entity === Order) {
          return {
            id: 'ord-1',
            orderNumber: 'ORD-100',
            customerId: 'cust-1',
            status: OrderStatus.NEW,
            totalAmount: '45.00',
            contactSnapshot: {},
          };
        }
        if (entity === OrderOutbox) {
          return (
            outboxRecords.find(
              (r) =>
                r.aggregateId === options?.where?.aggregateId &&
                r.eventType === options?.where?.eventType,
            ) ?? null
          );
        }
        return null;
      }),
      create: jest.fn((_entity: unknown, data: any) => ({
        id: `ob-${outboxRecords.length + 1}`,
        ...data,
      })),
      save: jest.fn(async (entity: unknown, data: any) => {
        if (entity === OrderOutbox) {
          outboxRecords.push(data);
        }
        return data;
      }),
    } as unknown as EntityManager;

    const eventsPublisher = new OrderEventsPublisherService();
    const outboxRepo = { save: jest.fn() } as unknown as Repository<OrderOutbox>;
    const outboxService = new OrderOutboxService(outboxRepo, eventsPublisher);

    // A. Encolado en creación pendiente CUBO intentando colar secretos
    const pendingRecord = await outboxService.enqueue(tx, {
      aggregateId: 'ord-1',
      eventType: ORDER_RECEIVED_PENDING_PAYMENT,
      correlationId: 'corr-1',
      payload: {
        orderId: 'ord-1',
        orderNumber: 'ORD-100',
        status: OrderStatus.NEW,
        totalAmount: '45.00',
        currency: 'USD',
        paymentIntentToken: 'SECRET_TOKEN',
        paymentUrl: 'https://cubo.secret/link',
        CUBO_API_KEY: 'SECRET_KEY',
      },
    });

    expect(pendingRecord.payload.paymentIntentToken).toBeUndefined();
    expect(pendingRecord.payload.paymentUrl).toBeUndefined();
    expect(pendingRecord.payload.CUBO_API_KEY).toBeUndefined();
    expect(pendingRecord.payload.deduplicationKey).toBe(
      `ord-1:${ORDER_RECEIVED_PENDING_PAYMENT}`,
    );

    // B. Confirmación autoritativa encola ORDER_PAYMENT_APPROVED en la misma tx
    const handler = new OrderPaymentCompletionHandler(
      undefined,
      { consumeOrderReservations: jest.fn() } as any,
      outboxService,
    );
    await handler.onPaymentCompleted({
      orderId: 'ord-1',
      paymentId: 'pay-1',
      attemptId: 'att-1',
      status: 'APPROVED',
      correlationId: 'corr-2',
      manager: tx,
    });

    const approvedOutbox = outboxRecords.find(
      (r) => r.eventType === ORDER_PAYMENT_APPROVED,
    );
    expect(approvedOutbox).toBeDefined();
    expect(approvedOutbox?.payload.deduplicationKey).toBe(
      `ord-1:${ORDER_PAYMENT_APPROVED}`,
    );
    expect(approvedOutbox?.payload.totalAmount).toBe('45.00');
    expect(approvedOutbox?.payload.currency).toBe('USD');
  });

  it('2. Deduplicación efectiva en outbox y publisher ante reintentos y entregas repetidas', async () => {
    const outboxRecords: OrderOutbox[] = [];
    const tx = {
      find: jest.fn(async (_entity: unknown, options: any) =>
        outboxRecords.filter(
          (r) =>
            r.aggregateId === options?.where?.aggregateId &&
            r.eventType === options?.where?.eventType,
        ),
      ),
      create: jest.fn((_entity: unknown, data: any) => ({
        id: `ob-${outboxRecords.length + 1}`,
        ...data,
      })),
      save: jest.fn(async (_entity: unknown, data: any) => {
        outboxRecords.push(data);
        return data;
      }),
    } as unknown as EntityManager;

    const eventsPublisher = new OrderEventsPublisherService();
    const receivedApproved: any[] = [];
    eventsPublisher.onOrderPaymentApproved$.subscribe((ev) =>
      receivedApproved.push(ev),
    );

    const outboxRepo = {
      save: jest.fn(async (d: any) => d),
    } as unknown as Repository<OrderOutbox>;
    const outboxService = new OrderOutboxService(outboxRepo, eventsPublisher);

    await outboxService.enqueue(tx, {
      aggregateId: 'ord-dup',
      eventType: ORDER_PAYMENT_APPROVED,
      payload: {
        orderId: 'ord-dup',
        orderNumber: 'ORD-DUP',
        status: OrderStatus.PENDING,
        totalAmount: '10.00',
        currency: 'USD',
      },
    });
    // Segundo enqueue con misma deduplicationKey -> no duplica registro
    await outboxService.enqueue(tx, {
      aggregateId: 'ord-dup',
      eventType: ORDER_PAYMENT_APPROVED,
      payload: {
        orderId: 'ord-dup',
        orderNumber: 'ORD-DUP',
        status: OrderStatus.PENDING,
        totalAmount: '10.00',
        currency: 'USD',
      },
    });

    expect(outboxRecords).toHaveLength(1);

    // Publicar dos veces -> solo emite una vez
    await outboxService.publishEvent(outboxRecords[0]);
    await outboxService.publishEvent(outboxRecords[0]);
    expect(receivedApproved).toHaveLength(1);
  });

  it('3. Fallo en el servicio de notificaciones programa reintento en outbox sin revertir pago aprobado', async () => {
    const eventsPublisher = new OrderEventsPublisherService();
    const customerNotificationsService = {
      createOrderStatusNotification: jest
        .fn()
        .mockRejectedValue(new Error('SMTP/Notification timeout')),
    };
    const listener = new OrderStatusNotificationListener(
      eventsPublisher,
      customerNotificationsService as any,
    );

    const savedOutbox: OrderOutbox[] = [];
    const outboxRepo = {
      save: jest.fn(async (rec: any) => {
        savedOutbox.push({ ...rec });
        return rec;
      }),
    } as unknown as Repository<OrderOutbox>;
    const outboxService = new OrderOutboxService(outboxRepo, eventsPublisher);

    outboxService.registerHandler(ORDER_PAYMENT_APPROVED, async (record) => {
      await listener.handleOrderPaymentApproved({
        eventId: record.id,
        deduplicationKey: record.payload.deduplicationKey,
        orderId: record.payload.orderId,
        orderNumber: record.payload.orderNumber,
        customerId: record.payload.customerId,
        status: record.payload.status,
        totalAmount: record.payload.totalAmount,
        currency: record.payload.currency,
      });
    });

    const record = {
      id: 'ob-fail-1',
      aggregateId: 'ord-fail-1',
      eventType: ORDER_PAYMENT_APPROVED,
      status: OrderOutboxStatus.PENDING,
      retryCount: 0,
      maxRetries: 5,
      payload: {
        orderId: 'ord-fail-1',
        orderNumber: 'ORD-FAIL-1',
        customerId: 'cust-1',
        status: OrderStatus.PENDING,
        totalAmount: '50.00',
        currency: 'USD',
        deduplicationKey: `ord-fail-1:${ORDER_PAYMENT_APPROVED}`,
      },
    } as OrderOutbox;

    const ok = await outboxService.publishEvent(record);
    expect(ok).toBe(false);
    expect(record.status).toBe(OrderOutboxStatus.PENDING);
    expect(record.retryCount).toBe(1);
    expect(record.nextRetryAt).toBeInstanceOf(Date);
    expect(savedOutbox).toHaveLength(1);
  });

  it('4. Suprime notificación/evento de rechazo atrasado cuando el pago ya es APPROVED o existe un intento más reciente activo', async () => {
    const outboxRecords: OrderOutbox[] = [];
    const outboxService = {
      enqueue: jest.fn(async (_tx: any, params: any) => {
        outboxRecords.push(params);
        return params;
      }),
    } as unknown as OrderOutboxService;

    const handler = new OrderPaymentCompletionHandler(
      undefined,
      undefined,
      outboxService,
    );

    const txWithNewerActiveAttempt = {
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === Payment) {
          return {
            id: 'pay-1',
            orderId: 'ord-late-rej',
            status: PaymentStatus.PENDING,
          };
        }
        if (entity === Order) {
          return {
            id: 'ord-late-rej',
            orderNumber: 'ORD-LR',
            customerId: 'cust-1',
            status: OrderStatus.NEW,
            totalAmount: '30.00',
          };
        }
        return null;
      }),
      find: jest.fn(async (entity: unknown) => {
        if (entity === PaymentAttempt) {
          return [
            { id: 'att-old', status: PaymentAttemptStatus.REJECTED },
            { id: 'att-new', status: PaymentAttemptStatus.ACTIVE },
          ];
        }
        return [];
      }),
    } as unknown as EntityManager;

    await handler.onPaymentCompleted({
      orderId: 'ord-late-rej',
      paymentId: 'pay-1',
      attemptId: 'att-old',
      status: 'REJECTED',
      reason: 'DECLINED',
      manager: txWithNewerActiveAttempt,
    });

    expect(outboxRecords).toHaveLength(0);

    // Caso válido: sin intento nuevo y pago sigue PENDING -> sí encola ORDER_PAYMENT_REJECTED
    const txValidRejection = {
      ...txWithNewerActiveAttempt,
      find: jest.fn(async () => [
        { id: 'att-old', status: PaymentAttemptStatus.REJECTED },
      ]),
    } as unknown as EntityManager;

    await handler.onPaymentCompleted({
      orderId: 'ord-late-rej',
      paymentId: 'pay-1',
      attemptId: 'att-old',
      status: 'REJECTED',
      reason: 'DECLINED',
      manager: txValidRejection,
    });

    expect(outboxRecords).toHaveLength(1);
    expect((outboxRecords[0] as any).eventType).toBe(ORDER_PAYMENT_REJECTED);
  });

  it('5. Proyección ERP distingue orden CUBO pendiente/IN_REVIEW de venta confirmada PAID', async () => {
    const pendingCuboOrder = {
      id: 'ord-erp-1',
      orderNumber: 'ORD-ERP-1',
      customerName: 'Ana',
      customerEmail: 'ana@example.com',
      createdAt: new Date(),
      totalAmount: '40.00',
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      status: OrderStatus.NEW,
      customerId: 'cust-1',
      contactSnapshot: {},
    } as unknown as Order;
    const paidCuboOrder = {
      id: 'ord-erp-2',
      orderNumber: 'ORD-ERP-2',
      customerName: 'Luis',
      customerEmail: 'luis@example.com',
      createdAt: new Date(),
      totalAmount: '60.00',
      deliveryMethod: DeliveryMethod.STORE_PICKUP,
      status: OrderStatus.PENDING,
      customerId: 'cust-2',
      contactSnapshot: {},
    } as unknown as Order;

    const pendingPayment = {
      id: 'pay-erp-1',
      orderId: 'ord-erp-1',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
      amount: '40.00',
    } as Payment;
    const paidPayment = {
      id: 'pay-erp-2',
      orderId: 'ord-erp-2',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.APPROVED,
      amount: '60.00',
    } as Payment;

    const orderQb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      getManyAndCount: jest
        .fn()
        .mockResolvedValue([[pendingCuboOrder, paidCuboOrder], 2]),
      getRawMany: jest.fn().mockResolvedValue([
        { status: OrderStatus.NEW, count: '1' },
        { status: OrderStatus.PENDING, count: '1' },
      ]),
    };

    const paymentRepo = {
      find: jest.fn().mockResolvedValue([pendingPayment, paidPayment]),
      findOne: jest.fn().mockResolvedValue(pendingPayment),
    };
    const attemptRepo = {
      find: jest.fn().mockResolvedValue([
        { paymentId: 'pay-erp-1', status: PaymentAttemptStatus.UNCERTAIN },
      ]),
      findOne: jest.fn().mockResolvedValue({
        paymentId: 'pay-erp-1',
        status: PaymentAttemptStatus.UNCERTAIN,
      }),
    };

    const mockOrderRepo = {
      createQueryBuilder: jest.fn(() => orderQb),
      findOne: jest.fn().mockResolvedValue(pendingCuboOrder),
      manager: {
        getRepository: jest.fn((entity: unknown) => {
          if (entity === Payment) return paymentRepo;
          if (entity === PaymentAttempt) return attemptRepo;
          return {};
        }),
      },
    } as any;

    const service = new OrdersService(
      mockOrderRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const listRes = await service.findAllForAdmin({ page: 1, limit: 10 });
    expect(listRes.data.items[0].isConfirmedSale).toBe(false);
    expect(listRes.data.items[0].erpPaymentState).toBe('IN_REVIEW');
    expect(listRes.data.items[1].isConfirmedSale).toBe(true);
    expect(listRes.data.items[1].erpPaymentState).toBe('PAID');
    expect(listRes.data.summary.pendingCuboPayment).toBe(1);
    expect(listRes.data.summary.confirmedSales).toBe(1);

    const compositeRes = await service.getCompositeStatus('ord-erp-1');
    expect(compositeRes.stockStatus).toBe('RESERVED');
    expect(compositeRes.requiresOperationalIntervention).toBe(true);
    expect(compositeRes.summary).toContain('IN_REVIEW');
  });
});
