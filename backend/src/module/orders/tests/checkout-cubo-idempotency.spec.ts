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
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { CuboService } from '../../payments/providers/cubo/cubo.service';

describe('BE-CUBO-14: Idempotencia de checkout y emisión del enlace único CUBO', () => {
  const branchId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const variantId = '11111111-1111-4111-8111-111111111111';

  const makePayload = (email = 'cliente@example.com') => ({
    source: CheckoutSource.BUY_NOW,
    paymentMethod: PaymentMethod.CUBO,
    items: [{ variantId, quantity: 1 }],
    contact: {
      fullName: 'Cliente Idempotente',
      email,
      phone: '+50371234567',
    },
    delivery: {
      deliveryType: DeliveryType.STORE_PICKUP,
      branchId,
    },
  });

  const createHarness = () => {
    const idempotencyStore = new Map<string, any>();
    const ordersStore = new Map<string, any>();
    const attemptsStore = new Map<string, any>();
    const persistedReservations: any[] = [];
    let mutex = Promise.resolve();

    const variant = {
      id: variantId,
      productId: 'prod-1',
      inventoryDetailId: 'det-1',
      product: {
        id: 'prod-1',
        commercialName: 'Shampoo COCOA',
        salePrice: '20.00',
        discount: 0,
        status: ProductStatus.ACTIVE,
        isActive: true,
        isPublished: true,
        deletedAt: null,
      },
      inventoryDetail: {
        id: 'det-1',
        inventoryId: 'inv-1',
        branchId,
        sku: 'SKU-SHAMP-01',
        size: '250ml',
        color: 'Natural',
        stock: 10,
        unitCost: 8.0,
        inventory: { id: 'inv-1', stock: 10, reserved: 0 },
      },
    };

    const mockCuboService = {
      generateOneUseLink: jest.fn().mockImplementation(async (input: any) => {
        const att = attemptsStore.get(input.existingAttemptId);
        if (att) {
          att.status = PaymentAttemptStatus.ACTIVE;
          att.redirectUrl = `https://checkout.cubopago.com/pay/${att.id}`;
        }
        return {
          attemptId: input.existingAttemptId,
          redirectUrl: `https://checkout.cubopago.com/pay/${input.existingAttemptId}`,
          amountCents: 2000,
          currency: 'USD',
          status: PaymentAttemptStatus.ACTIVE,
        };
      }),
    };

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
      update: jest.fn().mockImplementation(async (where: any, data: any) => {
        const cur = idempotencyStore.get(where.key);
        if (cur) {
          idempotencyStore.set(where.key, {
            ...cur,
            ...data,
            updatedAt: new Date(),
          });
        }
        return { affected: 1 };
      }),
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
      })),
    };

    const mockOrderRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        if (where?.id) return ordersStore.get(where.id) ?? null;
        return null;
      }),
      manager: {
        findOne: jest.fn().mockImplementation(async (cls: any, query: any) => {
          if (cls === PaymentAttempt && query?.where?.id) {
            return attemptsStore.get(query.where.id) ?? null;
          }
          return null;
        }),
        transaction: jest.fn().mockImplementation(async (cb: any) => {
          let release!: () => void;
          const prev = mutex;
          mutex = new Promise<void>((r) => {
            release = r;
          });
          await prev;

          const txReservations: any[] = [];
          try {
            const fakeTx: any = {
              findOne: jest
                .fn()
                .mockImplementation(async (cls: any, query: any) => {
                  if (cls === Branch) return mockBranchRepo.findOne();
                  if (cls === GuestCustomer) return null;
                  if (cls === ProductVariantConfig) {
                    return query?.where?.id === variantId ? variant : null;
                  }
                  if (cls === CheckoutIdempotency) {
                    return idempotencyStore.get(query?.where?.key) ?? null;
                  }
                  return null;
                }),
              create: jest.fn().mockImplementation((cls: any, dto: any) => ({
                id:
                  cls === Order
                    ? 'order-uuid-1'
                    : cls === Payment
                      ? 'payment-uuid-1'
                      : cls === PaymentAttempt
                        ? 'attempt-uuid-1'
                        : `ent-${Math.random().toString(16).slice(2, 6)}`,
                ...dto,
              })),
              save: jest
                .fn()
                .mockImplementation(async (cls: any, entity: any) => {
                  const target = entity || cls;
                  if (cls === Order) {
                    if (Array.isArray(target.items)) {
                      target.items = target.items.map(
                        (it: any, idx: number) => ({
                          id: it.id || `oi-${idx + 1}`,
                          ...it,
                        }),
                      );
                    }
                    ordersStore.set(target.id, target);
                  }
                  if (cls === Payment) {
                    const ord = ordersStore.get(target.orderId);
                    if (ord) ord.payment = target;
                  }
                  if (cls === PaymentAttempt) {
                    attemptsStore.set(target.id, target);
                  }
                  if (cls === InventoryReservation) {
                    txReservations.push(target);
                  }
                  return target;
                }),
              update: jest
                .fn()
                .mockImplementation(async (cls: any, where: any, data: any) => {
                  if (cls === CheckoutIdempotency && where?.key) {
                    const cur = idempotencyStore.get(where.key) || {
                      key: where.key,
                    };
                    idempotencyStore.set(where.key, {
                      ...cur,
                      ...data,
                      updatedAt: new Date(),
                    });
                  }
                  return { affected: 1 };
                }),
              delete: jest.fn().mockResolvedValue({ affected: 1 }),
              createQueryBuilder: jest
                .fn()
                .mockImplementation((entityClass?: any) => {
                  const qb: any = {
                    setLock: jest.fn().mockReturnThis(),
                    where: jest.fn().mockReturnThis(),
                    andWhere: jest.fn().mockReturnThis(),
                    insert: jest.fn().mockReturnThis(),
                    into: jest.fn().mockReturnThis(),
                    values: jest.fn().mockImplementation((val: any) => {
                      if (val?.key) {
                        if (idempotencyStore.has(val.key)) {
                          const dupErr: any = new Error(
                            'duplicate key value violates unique constraint',
                          );
                          dupErr.code = '23505';
                          qb._dupErr = dupErr;
                        } else {
                          idempotencyStore.set(val.key, {
                            ...val,
                            updatedAt: new Date(),
                          });
                        }
                      }
                      return qb;
                    }),
                    execute: jest.fn().mockImplementation(async () => {
                      if (qb._dupErr) throw qb._dupErr;
                      return { affected: 1 };
                    }),
                    getOne: jest.fn().mockImplementation(async () => {
                      if (entityClass === InventoryDetail) {
                        return variant.inventoryDetail;
                      }
                      if (entityClass === Inventory) {
                        return variant.inventoryDetail.inventory;
                      }
                      return null;
                    }),
                    getMany: jest.fn().mockResolvedValue([]),
                  };
                  return qb;
                }),
            };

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
      idempotencyStore,
      ordersStore,
      attemptsStore,
      persistedReservations,
      mockCuboService,
      mockBranchRepo,
      mockIdempRepo,
      mockOrderRepo,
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
        { provide: CuboService, useValue: harness.mockCuboService },
      ],
    }).compile();

    return module.get(OrdersService);
  };

  it('ante doble clic y 10 solicitudes concurrentes con la misma Idempotency-Key crea 1 orden, 1 reserva y 1 solo POST a Cubo, sanitizando el cache de invitado', async () => {
    const harness = createHarness();
    const service = await buildService(harness);
    const key = '11111111-aaaa-4111-8111-111111111111';
    const dto = makePayload();

    const results = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        service.checkout(dto as any, undefined, key),
      ),
    );

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    expect(fulfilled.length).toBeGreaterThanOrEqual(1);
    expect(harness.ordersStore.size).toBe(1);
    expect(harness.persistedReservations).toHaveLength(1);
    expect(harness.mockCuboService.generateOneUseLink).toHaveBeenCalledTimes(1);

    // El token de invitado solo se devuelve en la creación inicial y NO queda en el cache idempotente
    const cachedRecord = harness.idempotencyStore.get(key);
    expect(cachedRecord.status).toBe(CheckoutIdempotencyStatus.COMPLETED);
    expect(cachedRecord.response.data.guestOrderAccessToken).toBeUndefined();
    expect(cachedRecord.response.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/attempt-uuid-1',
    );

    // Refresco posterior devuelve el mismo enlace sin volver a llamar a Cubo
    const replay = await service.checkout(dto as any, undefined, key);
    expect(replay.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/attempt-uuid-1',
    );
    expect(replay.data.guestOrderAccessToken).toBeUndefined();
    expect(harness.mockCuboService.generateOneUseLink).toHaveBeenCalledTimes(1);
  });

  it('rechaza reutilización de Idempotency-Key con actor distinto (409) o payload distinto (400)', async () => {
    const harness = createHarness();
    const service = await buildService(harness);
    const key = '22222222-aaaa-4222-8222-222222222222';

    await service.checkout(makePayload('user1@example.com') as any, undefined, key);

    // Actor distinto (ej. distinto x-cart-token o email distinto)
    await expect(
      service.checkout(
        makePayload('otro@example.com') as any,
        undefined,
        key,
      ),
    ).rejects.toMatchObject({
      response: { code: 'IDEMPOTENCY_KEY_ACTOR_MISMATCH' },
    });

    // Mismo actor, distinto payload (cantidad 2 en vez de 1)
    const diffPayload = makePayload('user1@example.com');
    diffPayload.items[0].quantity = 2;
    await expect(
      service.checkout(diffPayload as any, undefined, key),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(harness.mockCuboService.generateOneUseLink).toHaveBeenCalledTimes(1);
  });

  it('reutiliza enlace activo si LINK_PENDING ya tiene PaymentAttempt ACTIVE sin llamar a Cubo', async () => {
    const harness = createHarness();
    const service = await buildService(harness);
    const key = '33333333-aaaa-4333-8333-333333333333';
    const dto = makePayload('active@example.com');

    await service.checkout(dto as any, undefined, key);
    // Simular estado LINK_PENDING con intento ya ACTIVE en BD
    const cur = harness.idempotencyStore.get(key);
    cur.status = CheckoutIdempotencyStatus.LINK_PENDING;
    harness.mockCuboService.generateOneUseLink.mockClear();

    const recovered = await service.checkout(dto as any, undefined, key);
    expect(recovered.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/attempt-uuid-1',
    );
    expect(harness.mockCuboService.generateOneUseLink).not.toHaveBeenCalled();
    expect(harness.idempotencyStore.get(key).status).toBe(
      CheckoutIdempotencyStatus.COMPLETED,
    );
  });

  it('bloquea reemisión automática (409 PAYMENT_ATTEMPT_UNCERTAIN) cuando el intento quedó UNCERTAIN', async () => {
    const harness = createHarness();
    const service = await buildService(harness);
    const key = '44444444-aaaa-4444-8444-444444444444';
    const dto = makePayload('uncertain@example.com');

    await service.checkout(dto as any, undefined, key);
    const cur = harness.idempotencyStore.get(key);
    cur.status = CheckoutIdempotencyStatus.LINK_PENDING;
    const att = harness.attemptsStore.get('attempt-uuid-1');
    att.status = PaymentAttemptStatus.UNCERTAIN;
    harness.mockCuboService.generateOneUseLink.mockClear();

    await expect(
      service.checkout(dto as any, undefined, key),
    ).rejects.toMatchObject({
      response: { code: 'PAYMENT_ATTEMPT_UNCERTAIN' },
    });
    expect(harness.mockCuboService.generateOneUseLink).not.toHaveBeenCalled();
  });

  it('recupera caída post-commit retomando PaymentAttempt PENDING con el mismo attemptId', async () => {
    const harness = createHarness();
    const service = await buildService(harness);
    const key = '55555555-aaaa-4555-8555-555555555555';
    const dto = makePayload('crash@example.com');

    // Primera llamada cae en Cubo antes de obtener link -> PaymentAttempt queda PENDING
    harness.mockCuboService.generateOneUseLink.mockRejectedValueOnce(
      new Error('PROCESS_CRASH_BEFORE_CUBO_CALL'),
    );

    await expect(service.checkout(dto as any, undefined, key)).rejects.toThrow(
      'PROCESS_CRASH_BEFORE_CUBO_CALL',
    );

    // Simular que pasaron >= 15s (registro LINK_PENDING vencido para recuperación)
    const cur = harness.idempotencyStore.get(key);
    expect(cur.status).toBe(CheckoutIdempotencyStatus.LINK_PENDING);
    cur.updatedAt = new Date(Date.now() - 20_000);

    const recovered = await service.checkout(dto as any, undefined, key);
    expect(recovered.data.attemptId).toBe('attempt-uuid-1');
    expect(recovered.data.redirectUrl).toBe(
      'https://checkout.cubopago.com/pay/attempt-uuid-1',
    );
    expect(harness.mockCuboService.generateOneUseLink).toHaveBeenLastCalledWith(
      expect.objectContaining({
        existingAttemptId: 'attempt-uuid-1',
      }),
    );
    expect(harness.idempotencyStore.get(key).status).toBe(
      CheckoutIdempotencyStatus.COMPLETED,
    );
  });
});
