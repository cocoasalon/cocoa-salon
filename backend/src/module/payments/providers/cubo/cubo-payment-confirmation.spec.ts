import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { InventoryDetail } from '../../../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../../../inventory/entities/inventory-movement.entity';
import { InventoryReservation } from '../../../inventory/entities/inventory-reservation.entity';
import { Inventory } from '../../../inventory/entities/inventory.entity';
import { ReservationStatus } from '../../../inventory/enums/reservation-status.enum';
import { OrderItem } from '../../../orders/entities/order-item.entity';
import { OrderStatusHistory } from '../../../orders/entities/order-status-history.entity';
import { Order } from '../../../orders/entities/order.entity';
import { OrderStatus } from '../../../orders/enums/order-status.enum';
import { OrderInventoryCoordinatorService } from '../../../orders/services/order-inventory-coordinator.service';
import { OrderOutboxService } from '../../../orders/services/order-outbox.service';
import { OrderPaymentCompletionHandler } from '../../../orders/services/order-payment-completion.handler';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';
import { PAYMENT_COMPLETION_PORT } from '../../interfaces/payment-completion.interface';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import { NormalizedCuboTransaction } from './cubo-transaction-normalizer';

describe('BE-CUBO-18: Confirmación atómica del pago y consumo del inventario', () => {
  const orderId = '11111111-1111-4111-8111-111111111111';
  const paymentId = '22222222-2222-4222-8222-222222222222';
  const attemptId = '33333333-3333-4333-8333-333333333333';
  const token = 'pi_cubo_confirm_001';

  const makeNormalized = (): NormalizedCuboTransaction => ({
    normalizedStatus: 'APPROVED',
    providerStatus: 'SUCCEEDED',
    paymentIntentToken: token,
    referenceId: 'cubo_ref_confirm_001',
    authorizationCode: 'AUTH777',
    amountCents: 5000,
    currency: 'USD',
    processedAt: new Date('2026-12-15T16:10:00.000Z'),
    contractValidated: true,
  });

  const createTransactionalHarness = (opts?: {
    expiredReservation?: boolean;
    releasedReservation?: boolean;
    failOutbox?: boolean;
  }) => {
    const state = {
      order: {
        id: orderId,
        orderNumber: 'ORD18001',
        status: OrderStatus.NEW,
        channel: 'ONLINE',
        totalAmount: '50.00',
        customerId: null,
      } as any,
      payment: {
        id: paymentId,
        orderId,
        paymentMethod: PaymentMethod.CUBO,
        status: PaymentStatus.PENDING,
        amount: '50.00',
        currency: 'USD',
        approvedAt: null,
        externalReference: null,
        transactionId: null,
        responseCode: null,
      } as any,
      attempt: {
        id: attemptId,
        paymentId,
        paymentIntentToken: token,
        expectedAmountCents: 5000,
        currency: 'USD',
        status: PaymentAttemptStatus.ACTIVE,
        referenceId: null,
        authorizationCode: null,
        confirmedAt: null,
      } as any,
      inventory: {
        id: 'inv-1',
        stock: 10,
        reserved: 2,
      } as any,
      inventoryDetail: {
        id: 'det-1',
        inventoryId: 'inv-1',
        stock: 10,
        sku: 'SKU-18',
      } as any,
      reservation: {
        id: 'res-1',
        orderId,
        productId: 'prod-1',
        inventoryId: 'inv-1',
        inventoryDetailId: 'det-1',
        quantity: 2,
        status: opts?.releasedReservation
          ? ReservationStatus.RELEASED
          : ReservationStatus.ACTIVE,
        expiresAt: opts?.expiredReservation
          ? new Date(Date.now() - 60_000)
          : new Date(Date.now() + 30 * 60_000),
      } as any,
      orderItems: [{ id: 'oi-1', orderId, quantity: 2 }] as any[],
      movements: [] as any[],
      histories: [] as any[],
      outboxEvents: [] as any[],
      event: {
        id: 'evt-1',
        eventKey: 'evt_key_18',
        status: 'VERIFIED_APPROVED',
        processedAt: null,
        rawPayload: {},
      } as any,
    };

    let mutex = Promise.resolve();

    const mockOutboxService = {
      enqueue: jest.fn().mockImplementation(async (_tx: any, payload: any) => {
        if (opts?.failOutbox) {
          throw new Error('OUTBOX_WRITE_FAILED');
        }
        state.outboxEvents.push(payload);
      }),
    };

    const mockDataSource = {
      transaction: jest.fn().mockImplementation(async (cb: any) => {
        let release!: () => void;
        const prev = mutex;
        mutex = new Promise<void>((r) => {
          release = r;
        });
        await prev;

        // Snapshot para rollback simulado en caso de excepción
        const snapshot = JSON.parse(JSON.stringify(state));
        const restore = () => {
          state.order = snapshot.order;
          state.payment = snapshot.payment;
          state.attempt = snapshot.attempt;
          state.inventory = snapshot.inventory;
          state.inventoryDetail = snapshot.inventoryDetail;
          state.reservation = snapshot.reservation;
          state.movements = snapshot.movements;
          state.histories = snapshot.histories;
          state.outboxEvents = snapshot.outboxEvents;
          state.event = snapshot.event;
        };

        const tx: any = {
          findOne: jest.fn().mockImplementation(async (cls: any) => {
            if (cls === PaymentAttempt) {
              return { ...state.attempt, payment: state.payment };
            }
            if (cls === Order) return state.order;
            if (cls === Inventory) return state.inventory;
            if (cls === InventoryDetail) return state.inventoryDetail;
            return null;
          }),
          find: jest.fn().mockImplementation(async (cls: any) => {
            if (cls === OrderItem) return state.orderItems;
            if (cls === InventoryReservation) return [state.reservation];
            return [];
          }),
          create: jest.fn().mockImplementation((_cls: any, dto: any) => ({ ...dto })),
          save: jest.fn().mockImplementation(async (cls: any, entity: any) => {
            if (cls === InventoryMovement) state.movements.push(entity);
            if (cls === OrderStatusHistory) state.histories.push(entity);
            return entity;
          }),
          createQueryBuilder: jest
            .fn()
            .mockImplementation((cls: any) => ({
              setLock: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              orderBy: jest.fn().mockReturnThis(),
              getOne: jest.fn().mockImplementation(async () => {
                if (cls === Order) return state.order;
                if (cls === Payment) return state.payment;
                if (cls === PaymentAttempt) return state.attempt;
                if (cls === Inventory) return state.inventory;
                if (cls === InventoryDetail) return state.inventoryDetail;
                return null;
              }),
              getMany: jest.fn().mockImplementation(async () => {
                if (cls === InventoryReservation) return [state.reservation];
                return [];
              }),
            })),
        };

        try {
          return await cb(tx);
        } catch (err) {
          restore();
          throw err;
        } finally {
          release();
        }
      }),
    };

    const inventoryCoordinator = new OrderInventoryCoordinatorService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    const consumeSpy = jest.spyOn(
      inventoryCoordinator,
      'consumeOrderReservations',
    );

    const completionHandler = new OrderPaymentCompletionHandler(
      undefined,
      inventoryCoordinator,
      mockOutboxService as any,
    );

    return {
      state,
      mockDataSource,
      mockOutboxService,
      inventoryCoordinator,
      consumeSpy,
      completionHandler,
    };
  };

  const buildService = async (
    harness: ReturnType<typeof createTransactionalHarness>,
  ) => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CuboPaymentConfirmationService,
        { provide: DataSource, useValue: harness.mockDataSource },
        {
          provide: PAYMENT_COMPLETION_PORT,
          useValue: harness.completionHandler,
        },
      ],
    }).compile();

    return module.get(CuboPaymentConfirmationService);
  };

  it('confirma atómicamente PENDING->APPROVED, consume reserva/stock, avanza Order, marca PaymentEvent y escribe en Outbox', async () => {
    const harness = createTransactionalHarness();
    const service = await buildService(harness);

    const res = await service.confirmAuthorizedPayment({
      normalized: makeNormalized(),
      event: harness.state.event,
      correlationId: 'corr-18-ok',
    });

    expect(res).toMatchObject({
      outcome: 'CONFIRMED',
      idempotent: false,
      orderId,
      paymentId,
      attemptId,
    });

    expect(harness.state.payment.status).toBe(PaymentStatus.APPROVED);
    expect(harness.state.payment.externalReference).toBe('cubo_ref_confirm_001');
    expect(harness.state.payment.approvedAt).toEqual(
      new Date('2026-12-15T16:10:00.000Z'),
    );
    expect(harness.state.attempt.status).toBe(PaymentAttemptStatus.SUCCEEDED);
    expect(harness.state.attempt.authorizationCode).toBe('AUTH777');
    expect(harness.consumeSpy).toHaveBeenCalledTimes(1);
    expect(harness.state.reservation.status).toBe(ReservationStatus.CONSUMED);
    expect(harness.state.inventory.stock).toBe(8);
    expect(harness.state.inventoryDetail.stock).toBe(8);
    expect(harness.state.order.status).toBe(OrderStatus.PENDING);
    expect(harness.state.histories).toHaveLength(1);
    expect(harness.state.event.status).toBe('PROCESSED');
    expect(harness.state.outboxEvents).toHaveLength(1);
  });

  it('hace rollback completo si falla el outbox después de actualizar Payment y consumir inventario', async () => {
    const harness = createTransactionalHarness({ failOutbox: true });
    const service = await buildService(harness);

    await expect(
      service.confirmAuthorizedPayment({
        normalized: makeNormalized(),
        event: harness.state.event,
      }),
    ).rejects.toThrow('OUTBOX_WRITE_FAILED');

    expect(harness.state.payment.status).toBe(PaymentStatus.PENDING);
    expect(harness.state.attempt.status).toBe(PaymentAttemptStatus.ACTIVE);
    expect(harness.state.inventory.stock).toBe(10);
    expect(harness.state.inventoryDetail.stock).toBe(10);
    expect(harness.state.order.status).toBe(OrderStatus.NEW);
    expect(harness.state.outboxEvents).toHaveLength(0);
  });

  it('deriva pago tardío sin reserva activa (expirada/liberada) a REVIEW_REQUIRED sin aprobar ni descontar stock', async () => {
    const harness = createTransactionalHarness({ expiredReservation: true });
    const service = await buildService(harness);

    const res = await service.confirmAuthorizedPayment({
      normalized: makeNormalized(),
      event: harness.state.event,
    });

    expect(res.outcome).toBe('REVIEW_REQUIRED');
    expect(res.reason).toBe('LATE_PAYMENT_RESERVATION_MISSING');
    expect(harness.state.payment.status).toBe(PaymentStatus.PENDING);
    expect(harness.state.attempt.status).toBe(PaymentAttemptStatus.UNCERTAIN);
    expect(harness.state.event.status).toBe('REVIEW_REQUIRED');
    expect(harness.state.inventory.stock).toBe(10);
    expect(harness.consumeSpy).not.toHaveBeenCalled();
    expect(harness.state.outboxEvents).toHaveLength(0);
  });

  it('ante webhook repetido y carrera concurrente aplica confirmación y consumeOrderReservations una sola vez', async () => {
    const harness = createTransactionalHarness();
    const service = await buildService(harness);

    const [r1, r2] = await Promise.all([
      service.confirmAuthorizedPayment({
        normalized: makeNormalized(),
        event: harness.state.event,
        correlationId: 'corr-race-1',
      }),
      service.confirmAuthorizedPayment({
        normalized: makeNormalized(),
        event: harness.state.event,
        correlationId: 'corr-race-2',
      }),
    ]);

    const outcomes = [r1.outcome, r2.outcome].sort();
    expect(outcomes).toEqual(['ALREADY_APPROVED', 'CONFIRMED']);
    expect(harness.consumeSpy).toHaveBeenCalledTimes(1);
    expect(harness.state.inventory.stock).toBe(8);
    expect(harness.state.inventoryDetail.stock).toBe(8);
    expect(harness.state.outboxEvents).toHaveLength(1);
  });
});
