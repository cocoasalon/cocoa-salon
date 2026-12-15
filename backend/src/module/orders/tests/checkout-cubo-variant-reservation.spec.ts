import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { OrdersService } from '../orders.service';
import { Order } from '../entities/order.entity';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { DeliveryType } from '../enums/delivery-type.enum';
import { Customer } from '../../customers/entities/customer.entity';
import { GuestCustomer } from '../entities/guest-customer.entity';
import { Branch } from '../../branches/entities/branch.entity';
import { Product } from '../../products/entities/product.entity';
import { ProductStatus } from '../../products/enums/product-status.enum';
import { ProductVariantConfig } from '../../products/entities/product-variant-config.entity';
import { CheckoutIdempotency } from '../entities/checkout-idempotency.entity';
import { CheckoutIdempotencyStatus } from '../enums/checkout-idempotency-status.enum';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../inventory/enums/reservation-status.enum';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentAttempt } from '../../payments/entities/payment-attempt.entity';
import { CHECKOUT_CONFIG } from '../config/checkout.config';

describe('BE-CUBO-13: Reserva de existencias por variante y sucursal (CUBO)', () => {
  const branchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const variantAId = '11111111-1111-4111-8111-111111111111';
  const variantZId = '99999999-9999-4999-8999-999999999999';

  const makeVariant = (opts: {
    id: string;
    sku: string;
    stock: number;
    isActive?: boolean;
  }) => ({
    id: opts.id,
    productId: `prod-${opts.id}`,
    inventoryDetailId: `det-${opts.id}`,
    product: {
      id: `prod-${opts.id}`,
      commercialName: `Producto ${opts.sku}`,
      salePrice: '30.00',
      discount: 0,
      status:
        opts.isActive === false ? ProductStatus.INACTIVE : ProductStatus.ACTIVE,
      isActive: opts.isActive !== false,
      isPublished: true,
      deletedAt: null,
    },
    inventoryDetail: {
      id: `det-${opts.id}`,
      inventoryId: `inv-${opts.id}`,
      branchId,
      sku: opts.sku,
      size: 'M',
      color: 'Negro',
      stock: opts.stock,
      unitCost: 12.0,
      inventory: {
        id: `inv-${opts.id}`,
        stock: opts.stock,
        reserved: 0,
      },
    },
  });

  const createHarness = (variantsById: Record<string, any>) => {
    const lockedOrder: string[] = [];
    const persistedReservations: InventoryReservation[] = [];
    const idempotencyStore = new Map<string, any>();
    let mutex = Promise.resolve();

    const mockBranchRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: branchId,
        name: 'Sucursal Central',
        isActive: true,
        allowsPickup: true,
      }),
    };

    const mockIdempRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        return idempotencyStore.get(where.key) ?? null;
      }),
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
      })),
    };

    const mockOrderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      manager: {
        transaction: jest.fn().mockImplementation(async (cb: any) => {
          // Simular serialización por bloqueo pesimista en PostgreSQL
          let release!: () => void;
          const prev = mutex;
          mutex = new Promise<void>((resolve) => {
            release = resolve;
          });
          await prev;

          const txReservations: InventoryReservation[] = [];
          try {
            const fakeTx: any = {
              findOne: jest
                .fn()
                .mockImplementation(async (cls: any, query: any) => {
                  if (cls === Branch) return mockBranchRepo.findOne();
                  if (cls === GuestCustomer) return null;
                  if (cls === ProductVariantConfig) {
                    const id = query?.where?.id;
                    if (id) lockedOrder.push(id);
                    return variantsById[id] ?? null;
                  }
                  if (cls === CheckoutIdempotency) {
                    return idempotencyStore.get(query?.where?.key) ?? null;
                  }
                  return null;
                }),
              create: jest.fn().mockImplementation((cls: any, dto: any) => ({
                id:
                  cls === Order
                    ? `order-${Math.random().toString(16).slice(2, 8)}`
                    : cls === Payment
                      ? `pay-${Math.random().toString(16).slice(2, 8)}`
                      : cls === PaymentAttempt
                        ? `att-${Math.random().toString(16).slice(2, 8)}`
                        : `ent-${Math.random().toString(16).slice(2, 8)}`,
                ...dto,
              })),
              save: jest.fn().mockImplementation(async (cls: any, entity: any) => {
                const target = entity || cls;
                if (cls === Order && Array.isArray(target.items)) {
                  target.items = target.items.map((it: any, idx: number) => ({
                    id: it.id || `oi-${idx + 1}`,
                    ...it,
                  }));
                }
                if (cls === InventoryReservation) {
                  txReservations.push(target);
                }
                if (cls === CheckoutIdempotency) {
                  idempotencyStore.set(target.key, target);
                }
                return target;
              }),
              update: jest
                .fn()
                .mockImplementation(async (cls: any, where: any, data: any) => {
                  if (cls === CheckoutIdempotency && where?.key) {
                    const existing = idempotencyStore.get(where.key) || {
                      key: where.key,
                    };
                    idempotencyStore.set(where.key, { ...existing, ...data });
                  }
                  return { affected: 1 };
                }),
              delete: jest.fn().mockResolvedValue({ affected: 1 }),
              createQueryBuilder: jest
                .fn()
                .mockImplementation((entityClass?: any) => ({
                  setLock: jest.fn().mockReturnThis(),
                  where: jest.fn().mockImplementation((_sql: string, params: any) => {
                    (fakeTx as any)._lastParams = params;
                    return fakeTx._qb;
                  }),
                  andWhere: jest.fn().mockReturnThis(),
                  insert: jest.fn().mockReturnThis(),
                  into: jest.fn().mockReturnThis(),
                  values: jest.fn().mockImplementation((val: any) => {
                    if (val?.key) idempotencyStore.set(val.key, val);
                    return fakeTx._qb;
                  }),
                  execute: jest.fn().mockResolvedValue({ affected: 1 }),
                  getOne: jest.fn().mockImplementation(async () => {
                    const params = (fakeTx as any)._lastParams || {};
                    const allVariants = Object.values(variantsById);
                    if (entityClass === InventoryDetail) {
                      return (
                        allVariants.find(
                          (v) => v.inventoryDetail.id === params.detailId,
                        )?.inventoryDetail ?? null
                      );
                    }
                    if (entityClass === Inventory) {
                      return (
                        allVariants.find(
                          (v) => v.inventoryDetail.inventoryId === params.inventoryId,
                        )?.inventoryDetail.inventory ?? null
                      );
                    }
                    return null;
                  }),
                  getMany: jest.fn().mockImplementation(async () => {
                    const params = (fakeTx as any)._lastParams || {};
                    return persistedReservations.filter(
                      (r) =>
                        r.inventoryDetailId === params.detailId &&
                        r.status === ReservationStatus.ACTIVE,
                    );
                  }),
                })),
            };
            fakeTx._qb = fakeTx.createQueryBuilder();
            // Sobrescribir createQueryBuilder para mantener _qb ligado a params
            fakeTx.createQueryBuilder = jest
              .fn()
              .mockImplementation((entityClass?: any) => {
                let lastParams: any = {};
                const qb: any = {
                  setLock: jest.fn().mockReturnThis(),
                  where: jest.fn().mockImplementation((_s: string, p: any) => {
                    lastParams = p || {};
                    return qb;
                  }),
                  andWhere: jest.fn().mockReturnThis(),
                  insert: jest.fn().mockReturnThis(),
                  into: jest.fn().mockReturnThis(),
                  values: jest.fn().mockImplementation((val: any) => {
                    if (val?.key) idempotencyStore.set(val.key, val);
                    return qb;
                  }),
                  execute: jest.fn().mockResolvedValue({ affected: 1 }),
                  getOne: jest.fn().mockImplementation(async () => {
                    const allVariants = Object.values(variantsById);
                    if (entityClass === InventoryDetail) {
                      return (
                        allVariants.find(
                          (v) => v.inventoryDetail.id === lastParams.detailId,
                        )?.inventoryDetail ?? null
                      );
                    }
                    if (entityClass === Inventory) {
                      return (
                        allVariants.find(
                          (v) =>
                            v.inventoryDetail.inventoryId ===
                            lastParams.inventoryId,
                        )?.inventoryDetail.inventory ?? null
                      );
                    }
                    return null;
                  }),
                  getMany: jest.fn().mockImplementation(async () => {
                    return persistedReservations.filter(
                      (r) =>
                        r.inventoryDetailId === lastParams.detailId &&
                        r.status === ReservationStatus.ACTIVE,
                    );
                  }),
                };
                return qb;
              });

            const res = await cb(fakeTx);
            persistedReservations.push(...txReservations);
            return res;
          } finally {
            release();
          }
        }),
      },
    };

    return {
      lockedOrder,
      persistedReservations,
      mockOrderRepo,
      mockBranchRepo,
      mockIdempRepo,
    };
  };

  const buildService = async (harness: ReturnType<typeof createHarness>) => {
    const emptyRepo = () => ({ findOne: jest.fn().mockResolvedValue(null) });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: getRepositoryToken(Order), useValue: harness.mockOrderRepo },
        { provide: getRepositoryToken(Customer), useValue: emptyRepo() },
        { provide: getRepositoryToken(GuestCustomer), useValue: emptyRepo() },
        { provide: getRepositoryToken(Branch), useValue: harness.mockBranchRepo },
        { provide: getRepositoryToken(Product), useValue: emptyRepo() },
        {
          provide: getRepositoryToken(ProductVariantConfig),
          useValue: emptyRepo(),
        },
        {
          provide: getRepositoryToken(CheckoutIdempotency),
          useValue: harness.mockIdempRepo,
        },
      ],
    }).compile();

    return module.get(OrdersService);
  };

  it('ordena bloqueos determinísticamente y revierte toda la transacción si falla la segunda línea por stock insuficiente', async () => {
    const variantA = makeVariant({ id: variantAId, sku: 'SKU-A', stock: 1 });
    const variantZ = makeVariant({ id: variantZId, sku: 'SKU-Z', stock: 10 });
    const harness = createHarness({
      [variantAId]: variantA,
      [variantZId]: variantZ,
    });
    const service = await buildService(harness);

    await expect(
      service.checkout(
        {
          source: CheckoutSource.BUY_NOW,
          paymentMethod: PaymentMethod.CUBO,
          // Se envían desordenadas (Z primero, A después)
          items: [
            { variantId: variantZId, quantity: 2 },
            { variantId: variantAId, quantity: 3 }, // Excede stock=1
          ],
          contact: {
            fullName: 'Carlos Méndez',
            email: 'carlos@example.com',
            phone: '+50371234567',
          },
          delivery: {
            deliveryType: DeliveryType.STORE_PICKUP,
            branchId,
          },
        } as any,
        undefined,
        'aaaaaaaa-1111-4111-8111-111111111111',
      ),
    ).rejects.toThrow(ConflictException);

    // Orden determinista ascendente: variantAId antes que variantZId
    expect(harness.lockedOrder).toEqual([variantAId, variantZId]);
    // Rollback total: cero reservas huérfanas y cero descuento físico
    expect(harness.persistedReservations).toHaveLength(0);
    expect(variantA.inventoryDetail.stock).toBe(1);
    expect(variantZ.inventoryDetail.stock).toBe(10);
  });

  it('bajo contención concurrente por la última unidad (stock = 1), exactamente una compra reserva y la otra falla con ConflictException', async () => {
    const variantA = makeVariant({ id: variantAId, sku: 'SKU-LAST', stock: 1 });
    const harness = createHarness({ [variantAId]: variantA });
    const service = await buildService(harness);

    const makeDto = (email: string) => ({
      source: CheckoutSource.BUY_NOW,
      paymentMethod: PaymentMethod.CUBO,
      items: [{ variantId: variantAId, quantity: 1 }],
      contact: {
        fullName: 'Comprador Concurrente',
        email,
        phone: '+50371234567',
      },
      delivery: {
        deliveryType: DeliveryType.STORE_PICKUP,
        branchId,
      },
    });

    const [r1, r2] = await Promise.allSettled([
      service.checkout(
        makeDto('uno@example.com') as any,
        undefined,
        'bbbbbbbb-1111-4111-8111-111111111111',
      ),
      service.checkout(
        makeDto('dos@example.com') as any,
        undefined,
        'cccccccc-1111-4111-8111-111111111111',
      ),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );

    // Solo una reserva activa vinculada a orderId, orderItemId y branchId, sin descuento físico
    expect(harness.persistedReservations).toHaveLength(1);
    const res = harness.persistedReservations[0];
    expect(res.orderId).toBeDefined();
    expect(res.orderItemId).toBeDefined();
    expect(res.branchId).toBe(branchId);
    expect(res.productVariantId).toBe(variantAId);
    expect(res.quantity).toBe(1);
    expect(res.status).toBe(ReservationStatus.ACTIVE);
    expect(variantA.inventoryDetail.stock).toBe(1);

    // Ventana provisional conservadora (< 2 horas, muy por debajo de 72h de PAY_AT_STORE)
    const ttlMinutes =
      (res.expiresAt.getTime() - Date.now()) / (60 * 1000);
    expect(ttlMinutes).toBeGreaterThan(0);
    expect(ttlMinutes).toBeLessThanOrEqual(
      CHECKOUT_CONFIG.CUBO_PROVISIONAL_RESERVATION_MINUTES + 1,
    );
  });

  it('rechaza checkout si falta variantId o la variante está inactiva', async () => {
    const inactiveVariant = makeVariant({
      id: variantAId,
      sku: 'SKU-INACT',
      stock: 5,
      isActive: false,
    });
    const harness = createHarness({ [variantAId]: inactiveVariant });
    const service = await buildService(harness);

    await expect(
      service.checkout(
        {
          source: CheckoutSource.BUY_NOW,
          paymentMethod: PaymentMethod.CUBO,
          items: [{ variantId: '', quantity: 1 }],
          contact: {
            fullName: 'Ana',
            email: 'ana@example.com',
            phone: '+50371234567',
          },
          delivery: { deliveryType: DeliveryType.STORE_PICKUP, branchId },
        } as any,
        undefined,
        'dddddddd-1111-4111-8111-111111111111',
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.checkout(
        {
          source: CheckoutSource.BUY_NOW,
          paymentMethod: PaymentMethod.CUBO,
          items: [{ variantId: variantAId, quantity: 1 }],
          contact: {
            fullName: 'Ana',
            email: 'ana@example.com',
            phone: '+50371234567',
          },
          delivery: { deliveryType: DeliveryType.STORE_PICKUP, branchId },
        } as any,
        undefined,
        'eeeeeeee-1111-4111-8111-111111111111',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(harness.persistedReservations).toHaveLength(0);
  });

  it('no duplica InventoryReservation ante reintentos idempotentes de checkout', async () => {
    const variantA = makeVariant({ id: variantAId, sku: 'SKU-IDEM', stock: 5 });
    const harness = createHarness({ [variantAId]: variantA });
    const service = await buildService(harness);

    const dto = {
      source: CheckoutSource.BUY_NOW,
      paymentMethod: PaymentMethod.CUBO,
      items: [{ variantId: variantAId, quantity: 2 }],
      contact: {
        fullName: 'Luis',
        email: 'luis@example.com',
        phone: '+50371234567',
      },
      delivery: { deliveryType: DeliveryType.STORE_PICKUP, branchId },
    };
    const idemKey = 'ffffffff-1111-4111-8111-111111111111';

    const first = await service.checkout(dto as any, undefined, idemKey);
    const second = await service.checkout(dto as any, undefined, idemKey);

    expect(first.data.orderNumber).toBe(second.data.orderNumber);
    expect(harness.persistedReservations).toHaveLength(1);
  });
});
