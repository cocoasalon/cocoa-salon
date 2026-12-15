import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { OrdersService } from '../orders.service';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../enums/order-status.enum';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { DeliveryType } from '../enums/delivery-type.enum';
import { Customer } from '../../customers/entities/customer.entity';
import { GuestCustomer } from '../entities/guest-customer.entity';
import { Branch } from '../../branches/entities/branch.entity';
import { Product } from '../../products/entities/product.entity';
import { ProductStatus } from '../../products/enums/product-status.enum';
import { ProductVariantConfig } from '../../products/entities/product-variant-config.entity';
import { CheckoutIdempotency } from '../entities/checkout-idempotency.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../inventory/enums/reservation-status.enum';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { CuboService } from '../../payments/providers/cubo/cubo.service';
import { OrderEventsPublisherService } from '../services/order-events-publisher.service';
import { InventoryEventsPublisherService } from '../../inventory/services/inventory-events-publisher.service';
import { OrderOutboxService } from '../services/order-outbox.service';
import { OrderDelivery } from '../entities/order-delivery.entity';

describe('BE-CUBO-12: Creación del pedido y pago inicial pendiente CUBO', () => {
  let service: OrdersService;
  let mockOrderRepo: any;
  let mockCuboService: { generateOneUseLink: jest.Mock };
  let mockEventsPublisher: { publishOrderStatusChanged: jest.Mock };
  let mockInventoryEventsPublisher: { publishStockEvent: jest.Mock };
  let mockOutboxService: {
    enqueue: jest.Mock;
    processPendingEvents: jest.Mock;
  };

  const buildCheckoutFixture = () => ({
    source: CheckoutSource.BUY_NOW,
    paymentMethod: PaymentMethod.CUBO,
    items: [
      {
        variantId: '11111111-1111-4111-8111-111111111111',
        quantity: 2,
      },
    ],
    contact: {
      fullName: 'María López',
      email: 'maria.lopez@example.com',
      phone: '+50371234567',
    },
    delivery: {
      deliveryType: DeliveryType.HOME_DELIVERY,
      departmentId: 'SS',
      districtId: 'San_Salvador',
      city: 'San Salvador',
      addressLine: 'Colonia Escalón #123',
    },
  });

  const setupModule = async (opts?: { failOnAttemptSave?: boolean; failOnReservationSave?: boolean }) => {
    const timeline: string[] = [];
    const savedOrders: any[] = [];
    const savedDeliveries: any[] = [];
    const savedReservations: any[] = [];
    const savedPayments: any[] = [];
    const savedAttempts: any[] = [];
    const savedCustomers: any[] = [];

    const mockCustomer = {
      id: 'cust-uuid-1',
      firstName: 'María',
      lastName: 'López',
      email: 'maria.lopez@example.com',
      phone: '+50371234567',
      isActive: true,
      totalOrders: 4,
      totalSpent: '150.00',
      lastOrderAt: null,
    };

    const mockProduct = {
      id: 'prod-uuid-1',
      commercialName: 'Sérum Capilar COCOA',
      salePrice: '25.00',
      discount: 0,
      status: ProductStatus.ACTIVE,
      isActive: true,
      isPublished: true,
      deletedAt: null,
    };

    const mockInventory = {
      id: 'inv-uuid-1',
      stock: 10,
      reserved: 0,
    };

    const mockVariant = {
      id: '11111111-1111-4111-8111-111111111111',
      product: mockProduct,
      inventoryDetail: {
        id: 'inv-det-1',
        inventoryId: 'inv-uuid-1',
        sku: 'SKU-SERUM-01',
        size: '100ml',
        color: 'Ámbar',
        stock: 10,
        unitCost: 10.0,
        inventory: mockInventory,
      },
    };

    mockCuboService = {
      generateOneUseLink: jest.fn().mockImplementation(async (input: any) => {
        timeline.push('cubo:generateOneUseLink');
        return {
          attemptId: input.existingAttemptId || 'attempt-uuid-1',
          redirectUrl: 'https://checkout.cubopago.com/pay/tok_test_123',
          amountCents: 5000,
          currency: 'USD',
          status: PaymentAttemptStatus.ACTIVE,
        };
      }),
    };

    mockEventsPublisher = {
      publishOrderStatusChanged: jest.fn(),
    };

    mockInventoryEventsPublisher = {
      publishStockEvent: jest.fn(),
    };

    mockOutboxService = {
      enqueue: jest.fn().mockResolvedValue(undefined),
      processPendingEvents: jest.fn().mockResolvedValue(undefined),
    };

    mockOrderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        transaction: jest.fn().mockImplementation(async (cb: any) => {
          timeline.push('tx:start');
          const fakeTx: any = {
            createQueryBuilder: jest.fn().mockImplementation((entityClass?: any) => ({
              setLock: jest.fn().mockReturnThis(),
              where: jest.fn().mockReturnThis(),
              andWhere: jest.fn().mockReturnThis(),
              insert: jest.fn().mockReturnThis(),
              into: jest.fn().mockReturnThis(),
              values: jest.fn().mockReturnThis(),
              execute: jest.fn().mockResolvedValue({ affected: 1 }),
              getOne: jest.fn().mockResolvedValue(
                entityClass === InventoryDetail
                  ? mockVariant.inventoryDetail
                  : mockInventory,
              ),
              getMany: jest.fn().mockResolvedValue([]),
            })),
            findOne: jest.fn().mockImplementation((cls: any, query: any) => {
              if (cls === Customer) return Promise.resolve(mockCustomer);
              if (cls === GuestCustomer) return Promise.resolve(null);
              if (cls === ProductVariantConfig) {
                return Promise.resolve(
                  query?.where?.id === mockVariant.id ? mockVariant : null,
                );
              }
              return Promise.resolve(null);
            }),
            create: jest.fn().mockImplementation((cls: any, dto: any) => ({
              id:
                cls === Order
                  ? 'order-uuid-1'
                  : cls === Payment
                    ? 'payment-uuid-1'
                    : cls === PaymentAttempt
                      ? 'attempt-uuid-1'
                      : cls === GuestCustomer
                        ? 'guest-uuid-1'
                        : 'entity-uuid',
              ...dto,
            })),
            save: jest.fn().mockImplementation(async (cls: any, entity: any) => {
              const target = entity || cls;
              if (cls === Order) {
                savedOrders.push(target);
              } else if (cls === OrderDelivery) {
                savedDeliveries.push(target);
              } else if (cls === InventoryReservation) {
                if (opts?.failOnReservationSave) {
                  throw new Error('DB_RESERVATION_ERROR');
                }
                savedReservations.push(target);
              } else if (cls === Payment) {
                savedPayments.push(target);
              } else if (cls === PaymentAttempt) {
                if (opts?.failOnAttemptSave) {
                  throw new Error('DB_ATTEMPT_ERROR');
                }
                savedAttempts.push(target);
              } else if (cls === Customer) {
                savedCustomers.push(target);
              }
              return target;
            }),
            update: jest.fn().mockResolvedValue({ affected: 1 }),
            delete: jest.fn().mockResolvedValue({ affected: 1 }),
          };

          const txResult = await cb(fakeTx);
          timeline.push('tx:commit');
          return txResult;
        }),
      },
    };

    const emptyRepo = () => ({
      findOne: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
      })),
    });

    const mockCustomerRepo = {
      ...emptyRepo(),
      findOne: jest.fn().mockResolvedValue(mockCustomer),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: getRepositoryToken(Order), useValue: mockOrderRepo },
        { provide: getRepositoryToken(Customer), useValue: mockCustomerRepo },
        { provide: getRepositoryToken(GuestCustomer), useValue: emptyRepo() },
        { provide: getRepositoryToken(Branch), useValue: emptyRepo() },
        { provide: getRepositoryToken(Product), useValue: emptyRepo() },
        {
          provide: getRepositoryToken(ProductVariantConfig),
          useValue: emptyRepo(),
        },
        {
          provide: getRepositoryToken(CheckoutIdempotency),
          useValue: emptyRepo(),
        },
        { provide: CuboService, useValue: mockCuboService },
        {
          provide: OrderEventsPublisherService,
          useValue: mockEventsPublisher,
        },
        {
          provide: InventoryEventsPublisherService,
          useValue: mockInventoryEventsPublisher,
        },
        { provide: OrderOutboxService, useValue: mockOutboxService },
      ],
    }).compile();

    service = module.get(OrdersService);

    return {
      timeline,
      mockCustomer,
      savedOrders,
      savedDeliveries,
      savedReservations,
      savedPayments,
      savedAttempts,
      savedCustomers,
    };
  };

  it('crea orden, reserva, Payment PENDING y PaymentAttempt inicial antes de invocar a Cubo para cliente registrado sin incrementar gasto', async () => {
    const ctx = await setupModule();

    const result = await service.checkout(
      buildCheckoutFixture() as any,
      'cust-uuid-1',
      '11111111-2222-4333-8444-555555555555',
    );

    expect(result.success).toBe(true);
    expect(result.data.orderId).toBe('order-uuid-1');
    expect(result.data.paymentMethod).toBe(PaymentMethod.CUBO);
    expect(result.data.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(result.data.linkStatus).toBe('AVAILABLE');
    expect(result.data.paymentUrl).toBe(
      'https://checkout.cubopago.com/pay/tok_test_123',
    );
    expect(result.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/tok_test_123',
    );
    expect(result.data.expiresAt).toBeNull();
    expect(result.data.discount).toBe('0.00');
    expect(result.data.shippingCost).toBe('0.00');
    expect(result.data.attemptId).toBe('attempt-uuid-1');

    // Orden persistida con snapshots y estado inicial NEW
    expect(ctx.savedOrders).toHaveLength(1);
    const savedOrder = ctx.savedOrders[0];
    expect(savedOrder.status).toBe(OrderStatus.NEW);
    expect(savedOrder.totalAmount).toBe('50.00');
    expect(savedOrder.items).toHaveLength(1);
    expect(ctx.savedDeliveries).toHaveLength(1);

    // Reserva de stock activa sin consumo definitivo
    expect(ctx.savedReservations).toHaveLength(1);
    expect(ctx.savedReservations[0].status).toBe(ReservationStatus.ACTIVE);
    expect(ctx.savedReservations[0].quantity).toBe(2);

    // Pago en estado PENDING con campos de resolución en null
    expect(ctx.savedPayments).toHaveLength(1);
    const savedPayment = ctx.savedPayments[0];
    expect(savedPayment.paymentMethod).toBe(PaymentMethod.CUBO);
    expect(savedPayment.provider).toBe(PaymentProvider.CUBO);
    expect(savedPayment.status).toBe(PaymentStatus.PENDING);
    expect(savedPayment.amount).toBe(savedOrder.totalAmount);
    expect(savedPayment.currency).toBe('USD');
    expect(savedPayment.approvedAt).toBeNull();
    expect(savedPayment.failedAt).toBeNull();
    expect(savedPayment.responseCode).toBeNull();

    // PaymentAttempt inicial en PENDING con centavos exactos
    expect(ctx.savedAttempts).toHaveLength(1);
    expect(ctx.savedAttempts[0].paymentId).toBe(savedPayment.id);
    expect(ctx.savedAttempts[0].status).toBe(PaymentAttemptStatus.PENDING);
    expect(ctx.savedAttempts[0].expectedAmountCents).toBe(5000);
    expect(ctx.savedAttempts[0].currency).toBe('USD');

    // Cubo se invoca estrictamente DESPUÉS del commit de la transacción local
    expect(ctx.timeline).toEqual([
      'tx:start',
      'tx:commit',
      'cubo:generateOneUseLink',
    ]);
    expect(mockCuboService.generateOneUseLink).toHaveBeenCalledTimes(1);
    expect(mockCuboService.generateOneUseLink).toHaveBeenCalledWith(
      expect.objectContaining({
        existingAttemptId: 'attempt-uuid-1',
        payment: expect.objectContaining({
          id: 'payment-uuid-1',
          amount: '50.00',
          currency: 'USD',
        }),
      }),
    );

    // Prohibido incrementar métricas de Customer o emitir eventos de consumo/venta confirmada
    expect(ctx.mockCustomer.totalOrders).toBe(4);
    expect(ctx.mockCustomer.totalSpent).toBe('150.00');
    expect(ctx.mockCustomer.lastOrderAt).toBeNull();
    expect(ctx.savedCustomers).toHaveLength(0);
    expect(mockInventoryEventsPublisher.publishStockEvent).not.toHaveBeenCalled();
  });

  it('crea pedido pendiente CUBO para invitado con guestOrderAccessToken y llamada Cubo post-commit', async () => {
    const ctx = await setupModule();

    const result = await service.checkout(
      buildCheckoutFixture() as any,
      undefined,
      '22222222-3333-4444-8555-666666666666',
    );

    expect(result.success).toBe(true);
    expect(result.data.guestOrderAccessToken).toEqual(expect.any(String));
    expect(result.data.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(result.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/tok_test_123',
    );
    expect(ctx.savedPayments[0].status).toBe(PaymentStatus.PENDING);
    expect(ctx.savedAttempts[0].status).toBe(PaymentAttemptStatus.PENDING);
    expect(ctx.timeline).toEqual([
      'tx:start',
      'tx:commit',
      'cubo:generateOneUseLink',
    ]);
  });

  it('hace rollback total y jamás invoca a Cubo si falla la persistencia de PaymentAttempt', async () => {
    const ctx = await setupModule({ failOnAttemptSave: true });

    await expect(
      service.checkout(
        buildCheckoutFixture() as any,
        'cust-uuid-1',
        '33333333-4444-4555-8666-777777777777',
      ),
    ).rejects.toThrow('DB_ATTEMPT_ERROR');

    expect(ctx.timeline).toEqual(['tx:start']);
    expect(mockCuboService.generateOneUseLink).not.toHaveBeenCalled();
    expect(mockOutboxService.enqueue).not.toHaveBeenCalled();
    expect(mockEventsPublisher.publishOrderStatusChanged).not.toHaveBeenCalled();
  });

  it('hace rollback total y jamás invoca a Cubo si falla la reserva de inventario', async () => {
    const ctx = await setupModule({ failOnReservationSave: true });

    await expect(
      service.checkout(
        buildCheckoutFixture() as any,
        'cust-uuid-1',
        '44444444-5555-4666-8777-888888888888',
      ),
    ).rejects.toThrow('DB_RESERVATION_ERROR');

    expect(ctx.timeline).toEqual(['tx:start']);
    expect(ctx.savedPayments).toHaveLength(0);
    expect(ctx.savedAttempts).toHaveLength(0);
    expect(mockCuboService.generateOneUseLink).not.toHaveBeenCalled();
  });
});
