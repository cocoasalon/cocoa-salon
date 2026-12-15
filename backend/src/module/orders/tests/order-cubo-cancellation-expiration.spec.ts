import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../../inventory/entities/inventory-movement.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { MovementType } from '../../inventory/enums/movement-type.enum';
import { ReservationStatus } from '../../inventory/enums/reservation-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { PaymentEvent } from '../../payments/entities/payment-event.entity';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import { CuboPaymentConfirmationService } from '../../payments/providers/cubo/cubo-payment-confirmation.service';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderCancellationCoordinatorService } from '../services/order-cancellation-coordinator.service';
import { OrderInventoryCoordinatorService } from '../services/order-inventory-coordinator.service';

describe('BE-CUBO-23: Cancelaciones, vencimientos y devoluciones E-commerce', () => {
  let coordinator: OrderCancellationCoordinatorService;

  beforeEach(() => {
    coordinator = new OrderCancellationCoordinatorService();
  });

  function createCancellationTxMock(state: {
    order: Partial<Order>;
    payment?: Partial<Payment> | null;
    attempts?: Array<Partial<PaymentAttempt>>;
    reservations?: Array<Partial<InventoryReservation>>;
    inventories?: Array<Partial<Inventory>>;
    details?: Array<Partial<InventoryDetail>>;
    movements?: Array<Partial<InventoryMovement>>;
  }) {
    const movements = state.movements ?? [];
    const reservations = state.reservations ?? [];
    const inventories = state.inventories ?? [];
    const details = state.details ?? [];
    const attempts = state.attempts ?? [];

    const createQb = (entity: unknown) => {
      let filterId: string | undefined;
      let filterOrderId: string | undefined;
      let filterPaymentId: string | undefined;
      let filterSku: string | undefined;

      const qb: any = {
        where: jest.fn((_sql: string, params: Record<string, any>) => {
          filterId = params?.id;
          filterOrderId = params?.orderId;
          filterPaymentId = params?.paymentId;
          filterSku = params?.sku;
          return qb;
        }),
        orderBy: jest.fn(() => qb),
        setLock: jest.fn(() => qb),
        getOne: jest.fn(async () => {
          if (entity === Payment) {
            return state.payment &&
              (!filterOrderId || state.payment.orderId === filterOrderId)
              ? state.payment
              : null;
          }
          if (entity === Inventory) {
            return inventories.find((i) => i.id === filterId) ?? null;
          }
          if (entity === InventoryDetail) {
            return details.find((d) => d.sku === filterSku) ?? null;
          }
          return null;
        }),
        getMany: jest.fn(async () => {
          if (entity === PaymentAttempt) {
            return attempts.filter(
              (a) => !filterPaymentId || a.paymentId === filterPaymentId,
            );
          }
          if (entity === InventoryReservation) {
            return reservations.filter(
              (r) => !filterOrderId || r.orderId === filterOrderId,
            );
          }
          return [];
        }),
      };
      return qb;
    };

    const tx = {
      createQueryBuilder: jest.fn((entity: unknown) => createQb(entity)),
      findOne: jest.fn(async (entity: unknown, options: any) => {
        if (entity === Payment) {
          return state.payment ?? null;
        }
        if (entity === InventoryMovement) {
          if (options?.where?.idempotencyKey) {
            return (
              movements.find(
                (m) => m.idempotencyKey === options.where.idempotencyKey,
              ) ?? null
            );
          }
          if (options?.where?.referenceId) {
            return (
              movements.find(
                (m) =>
                  m.referenceId === options.where.referenceId &&
                  m.type === options.where.type &&
                  m.channel === options.where.channel,
              ) ?? null
            );
          }
        }
        if (entity === InventoryDetail) {
          return details.find((d) => d.sku === options?.where?.sku) ?? null;
        }
        if (entity === Inventory) {
          return inventories.find((i) => i.id === options?.where?.id) ?? null;
        }
        return null;
      }),
      find: jest.fn(async (entity: unknown) => {
        if (entity === InventoryDetail) {
          return details;
        }
        return [];
      }),
      save: jest.fn(async (entity: unknown, data: any) => {
        if (entity === InventoryMovement) {
          movements.push(data);
        }
        if (entity === InventoryDetail) {
          // syncInventoryStockAndProduct reads/updates details & inventory
          return data;
        }
        return data;
      }),
      create: jest.fn((_entity: unknown, data: any) => data),
      update: jest.fn(async () => ({ affected: 1 })),
    } as unknown as EntityManager;

    return { tx, movements };
  }

  it('1. Orden CUBO pendiente (sin intento activo) libera reservas lógicas sin restitución física y es idempotente', async () => {
    const inventory: Partial<Inventory> = {
      id: 'inv-1',
      stock: 10,
      reserved: 2,
      productId: 'prod-1',
    };
    const reservation: Partial<InventoryReservation> = {
      id: 'res-1',
      orderId: 'ord-cubo-1',
      inventoryId: 'inv-1',
      productId: 'prod-1',
      quantity: 2,
      status: ReservationStatus.ACTIVE,
    };
    const payment: Partial<Payment> = {
      id: 'pay-cubo-1',
      orderId: 'ord-cubo-1',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
    };
    const order: Partial<Order> = {
      id: 'ord-cubo-1',
      orderNumber: 'ORD-C1',
      status: OrderStatus.NEW,
    };

    const { tx, movements } = createCancellationTxMock({
      order,
      payment,
      attempts: [
        {
          id: 'att-1',
          paymentId: 'pay-cubo-1',
          status: PaymentAttemptStatus.EXPIRED,
        },
      ],
      reservations: [reservation],
      inventories: [inventory],
    });

    const first = await coordinator.cancelOrder(
      order as Order,
      tx,
      { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
      'Cliente desistió tras expirar link',
      'corr-cubo-1',
    );

    expect(first.compensationStrategy).toBe('LOGICAL_RESERVATION_RELEASE');
    expect(first.releasedReservationsCount).toBe(1);
    expect(first.restoredItemsCount).toBe(0);
    expect(first.paymentUpdatedStatus).toBe(PaymentStatus.CANCELLED);
    expect(inventory.stock).toBe(10); // Stock físico intacto
    expect(inventory.reserved).toBe(0);
    expect(reservation.status).toBe(ReservationStatus.RELEASED);
    expect(movements).toHaveLength(1);

    // Segunda cancelación: estrictamente idempotente
    const second = await coordinator.cancelOrder(
      order as Order,
      tx,
      { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
      'Reintento cancelación',
      'corr-cubo-1b',
    );
    expect(second.releasedReservationsCount).toBe(0);
    expect(second.restoredItemsCount).toBe(0);
    expect(movements).toHaveLength(1);
  });

  it('2. Orden CUBO pagada (APPROVED): restitución física única, REFUND_PENDING solo ADMIN, prohíbe simulación y nunca marca REFUNDED', async () => {
    const inventory: Partial<Inventory> = {
      id: 'inv-2',
      stock: 8,
      reserved: 0,
      productId: 'prod-2',
    };
    const detail: Partial<InventoryDetail> = {
      id: 'det-2',
      inventoryId: 'inv-2',
      sku: 'SKU-CUBO-2',
      stock: 8,
    };
    const payment: Partial<Payment> = {
      id: 'pay-cubo-2',
      orderId: 'ord-cubo-2',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.APPROVED,
    };
    const order: Partial<Order> = {
      id: 'ord-cubo-2',
      orderNumber: 'ORD-C2',
      status: OrderStatus.PENDING,
      customerId: 'cust-2',
      items: [
        {
          id: 'item-2',
          sku: 'SKU-CUBO-2',
          quantity: 2,
          variantId: 'var-2',
          product: { id: 'prod-2' } as any,
        } as any,
      ],
    };

    const { tx, movements } = createCancellationTxMock({
      order,
      payment,
      inventories: [inventory],
      details: [detail],
    });

    // Cliente o rol no ADMIN no puede iniciar REFUND_PENDING en CUBO pagado
    await expect(
      coordinator.cancelOrder(order as Order, tx, {
        id: 'cust-2',
        type: 'CUSTOMER',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Simulación prohibida explícitamente
    await expect(
      coordinator.cancelOrder(
        order as Order,
        tx,
        { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
        'Cancelación admin',
        'corr-sim',
        { simulateGateway: 'SUCCESS' },
      ),
    ).rejects.toThrow(BadRequestException);

    // Cancelación autorizada ADMIN -> stock físico restituido una sola vez y REFUND_PENDING
    const res = await coordinator.cancelOrder(
      order as Order,
      tx,
      { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
      'Devolución aprobada por soporte',
      'corr-cubo-2',
    );

    expect(res.compensationStrategy).toBe('PHYSICAL_STOCK_RESTORE');
    expect(res.restoredItemsCount).toBe(1);
    expect(res.paymentUpdatedStatus).toBe(PaymentStatus.REFUND_PENDING);
    expect(res.financialStatus).toBe('REFUND_PENDING');
    expect(payment.status).not.toBe(PaymentStatus.REFUNDED);
    expect(detail.stock).toBe(10);
    expect(movements).toHaveLength(1);
    expect(movements[0].type).toBe(MovementType.IN);
    expect(movements[0].idempotencyKey).toBe('order-restock:ord-cubo-2:item-2');
    expect(movements[0].referenceType).toBe('ORDER_CANCELLATION');

    // Idempotencia si se intenta cancelar nuevamente
    const second = await coordinator.cancelOrder(
      order as Order,
      tx,
      { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
    );
    expect(second.restoredItemsCount).toBe(0);
    expect(movements).toHaveLength(1);
  });

  it('3. Bloquea cancelación con enlace ACTIVE o UNCERTAIN y registra POST_CANCELLATION_CHARGE_DETECTED ante cobro tardío', async () => {
    const order: Partial<Order> = {
      id: 'ord-cubo-3',
      orderNumber: 'ORD-C3',
      status: OrderStatus.NEW,
    };
    const payment: Partial<Payment> = {
      id: 'pay-cubo-3',
      orderId: 'ord-cubo-3',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
    };

    const activeCtx = createCancellationTxMock({
      order,
      payment,
      attempts: [
        {
          id: 'att-active',
          paymentId: 'pay-cubo-3',
          status: PaymentAttemptStatus.ACTIVE,
          expiresAt: new Date(Date.now() + 10 * 60_000),
        },
      ],
    });

    await expect(
      coordinator.cancelOrder(order as Order, activeCtx.tx, {
        id: 'admin-1',
        roles: [{ name: 'ADMIN' }],
      }),
    ).rejects.toThrow(ConflictException);

    const uncertainCtx = createCancellationTxMock({
      order,
      payment,
      attempts: [
        {
          id: 'att-uncertain',
          paymentId: 'pay-cubo-3',
          status: PaymentAttemptStatus.UNCERTAIN,
        },
      ],
    });

    await expect(
      coordinator.cancelOrder(order as Order, uncertainCtx.tx, {
        id: 'admin-1',
        roles: [{ name: 'ADMIN' }],
      }),
    ).rejects.toThrow(ConflictException);

    // Cobro posterior a cancelación -> no reaprueba ni descuenta stock, marca REVIEW_REQUIRED
    const cancelledOrder: Partial<Order> = {
      id: 'ord-cubo-3',
      status: OrderStatus.CANCELLED,
      channel: 'ECOMMERCE' as any,
    };
    const cancelledPayment: Partial<Payment> = {
      id: 'pay-cubo-3',
      orderId: 'ord-cubo-3',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.CANCELLED,
    };
    const attempt: Partial<PaymentAttempt> = {
      id: 'att-expired',
      paymentId: 'pay-cubo-3',
      paymentIntentToken: 'tok-late-1',
      status: PaymentAttemptStatus.EXPIRED,
    };
    const event: Partial<PaymentEvent> = {
      id: 'evt-late-1',
      status: 'RECEIVED',
      rawPayload: {},
    };

    const txConfirm = {
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === PaymentAttempt) {
          return { ...attempt, payment: cancelledPayment };
        }
        return null;
      }),
      createQueryBuilder: jest.fn((entity: unknown) => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(async () => {
          if (entity === Order) return cancelledOrder;
          if (entity === Payment) return cancelledPayment;
          if (entity === PaymentAttempt) return attempt;
          return null;
        }),
      })),
      save: jest.fn(async (_entity: unknown, data: any) => data),
    };

    const dataSource = {
      transaction: jest.fn(async (cb: any) => cb(txConfirm)),
    } as unknown as DataSource;

    const confirmationService = new CuboPaymentConfirmationService(dataSource);
    const result = await confirmationService.confirmAuthorizedPayment({
      normalized: {
        paymentIntentToken: 'tok-late-1',
        referenceId: 'ref-late-1',
        authorizationCode: 'AUTH-1',
        amountCents: 2500,
        currency: 'USD',
        normalizedStatus: 'APPROVED',
        rawStatus: 'SUCCEEDED',
        contractValidated: true,
        processedAt: new Date(),
      },
      event: event as PaymentEvent,
      correlationId: 'corr-late-1',
    });

    expect(result.outcome).toBe('REVIEW_REQUIRED');
    expect(result.reason).toBe('POST_CANCELLATION_CHARGE_DETECTED');
    expect(attempt.status).toBe(PaymentAttemptStatus.UNCERTAIN);
    expect(attempt.failureReason).toBe('POST_CANCELLATION_CHARGE_DETECTED');
    expect(event.status).toBe('REVIEW_REQUIRED');
    expect(cancelledPayment.status).toBe(PaymentStatus.CANCELLED);
  });

  it('4. Vencimiento seguro (checkAndReleaseExpiredReservations): cede ante aprobación simultánea y expira CUBO vencido sin intento activo', async () => {
    const expiredOrderApprovedRace: Partial<Order> = {
      id: 'ord-race-1',
      status: OrderStatus.NEW,
      paymentDeadline: new Date(Date.now() - 60_000),
    };
    const expiredCuboOrder: Partial<Order> = {
      id: 'ord-exp-2',
      status: OrderStatus.NEW,
      paymentDeadline: null,
    };
    const approvedPayment: Partial<Payment> = {
      id: 'pay-race-1',
      orderId: 'ord-race-1',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.APPROVED, // Ganó el webhook antes del lock
    };
    const pendingExpiredPayment: Partial<Payment> = {
      id: 'pay-exp-2',
      orderId: 'ord-exp-2',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
    };
    const expiredAttempt: Partial<PaymentAttempt> = {
      id: 'att-exp-2',
      paymentId: 'pay-exp-2',
      status: PaymentAttemptStatus.ACTIVE,
      expiresAt: new Date(Date.now() - 30_000),
      payment: pendingExpiredPayment as Payment,
    };
    const resExp2: Partial<InventoryReservation> = {
      id: 'res-exp-2',
      orderId: 'ord-exp-2',
      inventoryId: 'inv-exp-2',
      productId: 'prod-exp-2',
      quantity: 1,
      status: ReservationStatus.ACTIVE,
    };
    const invExp2: Partial<Inventory> = {
      id: 'inv-exp-2',
      stock: 5,
      reserved: 1,
    };

    const tx = {
      createQueryBuilder: jest.fn((entity: unknown) => {
        let targetId: string | undefined;
        let targetOrderId: string | undefined;
        const qb: any = {
          setLock: jest.fn(() => qb),
          where: jest.fn((_sql: string, params: any) => {
            targetId = params?.id;
            targetOrderId = params?.orderId;
            return qb;
          }),
          andWhere: jest.fn(() => qb),
          orderBy: jest.fn(() => qb),
          getMany: jest.fn(async () => {
            if (entity === Order) return [expiredOrderApprovedRace];
            if (entity === InventoryReservation) {
              return targetOrderId === 'ord-exp-2' ? [resExp2] : [];
            }
            return [];
          }),
          getOne: jest.fn(async () => {
            if (entity === Order && targetId === 'ord-exp-2') {
              return expiredCuboOrder;
            }
            if (entity === Payment) {
              if (targetOrderId === 'ord-race-1') return approvedPayment;
              if (targetOrderId === 'ord-exp-2') return pendingExpiredPayment;
            }
            if (entity === Inventory && targetId === 'inv-exp-2') {
              return invExp2;
            }
            return null;
          }),
        };
        return qb;
      }),
      find: jest.fn(async (entity: unknown, options: any) => {
        if (entity === PaymentAttempt) {
          if (options?.where?.status === PaymentAttemptStatus.ACTIVE) {
            return [expiredAttempt];
          }
          if (options?.where?.paymentId === 'pay-exp-2') {
            return [expiredAttempt];
          }
        }
        return [];
      }),
      findOne: jest.fn(async () => null),
      save: jest.fn(async (_entity: unknown, data: any) => data),
      create: jest.fn((_entity: unknown, data: any) => data),
      update: jest.fn(async () => ({ affected: 1 })),
    } as unknown as EntityManager;

    const invCoordinator = new OrderInventoryCoordinatorService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const out = await invCoordinator.checkAndReleaseExpiredReservations(tx);

    expect(out.cancelledOrdersCount).toBe(1);
    expect(expiredOrderApprovedRace.status).toBe(OrderStatus.NEW); // No cancelada porque ya estaba APPROVED
    expect(expiredCuboOrder.status).toBe(OrderStatus.CANCELLED);
    expect(pendingExpiredPayment.status).toBe(PaymentStatus.CANCELLED);
    expect(expiredAttempt.status).toBe(PaymentAttemptStatus.EXPIRED);
    expect(resExp2.status).toBe(ReservationStatus.RELEASED);
    expect(invExp2.reserved).toBe(0);
    expect(invExp2.stock).toBe(5);
  });

  it('5. Regresión de estrategias históricas CARD y PAY_AT_STORE intactas', async () => {
    // PAY_AT_STORE -> LOGICAL_RESERVATION_RELEASE
    const payAtStoreOrder: Partial<Order> = {
      id: 'ord-pas-1',
      status: OrderStatus.PENDING,
      paymentDeadline: new Date(Date.now() + 86_400_000),
    };
    const pasPayment: Partial<Payment> = {
      id: 'pay-pas-1',
      orderId: 'ord-pas-1',
      paymentMethod: PaymentMethod.PAY_AT_STORE,
      status: PaymentStatus.PENDING,
    };
    const pasCtx = createCancellationTxMock({
      order: payAtStoreOrder,
      payment: pasPayment,
      reservations: [
        {
          id: 'res-pas-1',
          orderId: 'ord-pas-1',
          inventoryId: 'inv-pas-1',
          productId: 'prod-pas-1',
          quantity: 1,
          status: ReservationStatus.ACTIVE,
        },
      ],
      inventories: [{ id: 'inv-pas-1', stock: 5, reserved: 1 }],
    });

    const pasRes = await coordinator.cancelOrder(
      payAtStoreOrder as Order,
      pasCtx.tx,
    );
    expect(pasRes.compensationStrategy).toBe('LOGICAL_RESERVATION_RELEASE');
    expect(pasRes.releasedReservationsCount).toBe(1);
    expect(pasPayment.status).toBe(PaymentStatus.CANCELLED);

    // CARD -> PHYSICAL_STOCK_RESTORE
    const cardOrder: Partial<Order> = {
      id: 'ord-card-1',
      status: OrderStatus.PENDING,
      items: [
        {
          id: 'item-card-1',
          sku: 'SKU-CARD-1',
          quantity: 1,
          product: { id: 'prod-card-1' } as any,
        } as any,
      ],
    };
    const cardPayment: Partial<Payment> = {
      id: 'pay-card-1',
      orderId: 'ord-card-1',
      paymentMethod: PaymentMethod.CARD,
      status: PaymentStatus.APPROVED,
    };
    const cardDetail: Partial<InventoryDetail> = {
      id: 'det-card-1',
      inventoryId: 'inv-card-1',
      sku: 'SKU-CARD-1',
      stock: 4,
    };
    const cardCtx = createCancellationTxMock({
      order: cardOrder,
      payment: cardPayment,
      details: [cardDetail],
      inventories: [{ id: 'inv-card-1', stock: 4, reserved: 0 }],
    });

    const cardRes = await coordinator.cancelOrder(
      cardOrder as Order,
      cardCtx.tx,
      { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
      'Cancelación histórica CARD',
      'corr-card-1',
      { simulateGateway: 'PENDING' },
    );
    expect(cardRes.compensationStrategy).toBe('PHYSICAL_STOCK_RESTORE');
    expect(cardRes.restoredItemsCount).toBe(1);
    expect(cardRes.paymentUpdatedStatus).toBe(PaymentStatus.REFUND_PENDING);
    expect(cardDetail.stock).toBe(5);
  });
});
