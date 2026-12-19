import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { OrdersService } from '../orders.service';
import { OrderPricingService } from '../services/order-pricing.service';
import { OrderInventoryCoordinatorService } from '../services/order-inventory-coordinator.service';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../enums/order-status.enum';
import { DeliveryMethod } from '../enums/delivery-method.enum';
import { DeliveryType } from '../enums/delivery-type.enum';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { OrderErrorCode } from '../enums/order-error-code.enum';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import { PaymentAttempt } from '../../payments/entities/payment-attempt.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../inventory/enums/reservation-status.enum';
import { Customer } from '../../customers/entities/customer.entity';
import { Branch } from '../../branches/entities/branch.entity';
import { Product } from '../../products/entities/product.entity';
import { ProductVariantConfig } from '../../products/entities/product-variant-config.entity';
import { ProductStatus } from '../../products/enums/product-status.enum';
import { CheckoutIdempotency } from '../entities/checkout-idempotency.entity';
import { InventoryMovement } from '../../inventory/entities/inventory-movement.entity';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { OrderDelivery } from '../entities/order-delivery.entity';

describe('BE-01: Pago en local (PAY_AT_STORE) exclusivo para retiro en tienda (STORE_PICKUP)', () => {
  const branchId = '22222222-2222-4222-8222-222222222222';
  const variantId = '11111111-1111-4111-8111-111111111111';

  const makePricingService = () => {
    const product = {
      id: 'prod-1',
      commercialName: 'Shampoo Cocoa',
      salePrice: '20.00',
      discount: 0,
      discountStartDate: null,
      discountEndDate: null,
      isActive: true,
      isPublished: true,
      status: ProductStatus.ACTIVE,
      deletedAt: null,
      inventory: { id: 'inv-1', status: 'AVAILABLE' },
    } as unknown as Product;

    const variant = {
      id: variantId,
      productId: 'prod-1',
      isActive: true,
      product,
      inventoryDetail: {
        id: 'det-1',
        inventoryId: 'inv-1',
        sku: 'SKU-001',
        stock: 10,
      },
    } as unknown as ProductVariantConfig;

    const branch = {
      id: branchId,
      name: 'Sucursal Escalón',
      isActive: true,
      allowsPickup: true,
    } as Branch;

    const mgr = {
      getRepository: jest.fn((cls: any) => ({
        findOne: jest
          .fn()
          .mockResolvedValue(cls === ProductVariantConfig ? variant : null),
        find: jest.fn().mockResolvedValue([]),
      })),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      })),
      find: jest.fn().mockResolvedValue([]),
    } as any;

    const pricing = new OrderPricingService(
      { findOne: jest.fn() } as any,
      { findOne: jest.fn().mockResolvedValue(branch) } as any,
      { findOne: jest.fn() } as any,
      {
        findOne: jest.fn().mockResolvedValue(variant),
      } as any,
    );

    return { pricing, mgr };
  };

  it('1. preview devuelve ["CUBO"] para domicilio y ["CUBO", "PAY_AT_STORE"] para STORE_PICKUP', async () => {
    const { pricing, mgr } = makePricingService();

    const homePreview = await pricing.checkoutPreview(
      {
        source: CheckoutSource.BUY_NOW,
        delivery: {
          deliveryType: DeliveryType.HOME_DELIVERY,
          departmentId: '06',
          districtId: '0614',
          city: 'San Salvador',
          addressLine: 'Colonia Escalón 123',
        },
        contact: {
          fullName: 'Ana Martínez',
          email: 'ana@cocoa.com',
          phone: '+50371234567',
        },
        items: [{ variantId, quantity: 1 }],
      } as any,
      undefined,
      undefined,
      mgr,
    );
    expect(homePreview.data.allowedPaymentMethods).toEqual([PaymentMethod.CUBO]);

    const pickupPreview = await pricing.checkoutPreview(
      {
        source: CheckoutSource.BUY_NOW,
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId,
        },
        contact: {
          fullName: 'Ana Martínez',
          email: 'ana@cocoa.com',
          phone: '+50371234567',
        },
        items: [{ variantId, quantity: 1 }],
      } as any,
      undefined,
      undefined,
      mgr,
    );
    expect(pickupPreview.data.allowedPaymentMethods).toEqual([
      PaymentMethod.CUBO,
      PaymentMethod.PAY_AT_STORE,
    ]);
  });

  it('2. checkout PAY_AT_STORE con STORE_PICKUP crea Order + Payment PENDING + Reserva 72h sin llamar a Cubo ni incrementar métricas', async () => {
    const savedEntities: any[] = [];
    const cuboServiceMock = {
      generateOneUseLink: jest.fn(),
    };
    const product = {
      id: 'prod-1',
      commercialName: 'Shampoo Cocoa',
      salePrice: '25.00',
      discount: 0,
      isActive: true,
      isPublished: true,
      status: ProductStatus.ACTIVE,
      deletedAt: null,
      inventoryId: 'inv-1',
      inventory: { id: 'inv-1', status: 'AVAILABLE' },
    };
    const variant = {
      id: variantId,
      productId: 'prod-1',
      isActive: true,
      product,
      inventoryDetail: {
        id: 'det-1',
        inventoryId: 'inv-1',
        sku: 'SKU-1',
        stock: 10,
        reserved: 0,
        unitCost: '10.00',
        branchId,
      },
    };
    const branch = {
      id: branchId,
      code: 'ESC',
      name: 'Sucursal Escalón',
      address: 'Paseo Escalón',
      phone: '+50322000000',
      isActive: true,
      allowsPickup: true,
    };
    const customer = {
      id: 'cust-1',
      isActive: true,
      totalOrders: 0,
      totalSpent: '0.00',
    };

    const makeQb = (rows: any[] = []) => ({
      setLock: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({
        identifiers: [{ id: 'idemp-1' }],
        raw: [{ id: 'idemp-1' }],
      }),
      getMany: jest.fn().mockResolvedValue(rows),
      getOne: jest.fn().mockResolvedValue(rows[0] || null),
    });

    const tx = {
      findOne: jest.fn(async (cls: any) => {
        if (cls === CheckoutIdempotency) return null;
        if (cls === Customer) return customer;
        if (cls === Branch) return branch;
        if (cls === ProductVariantConfig) return variant;
        if (cls === Order) return null;
        return null;
      }),
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn((cls: any) => {
        if (cls === ProductVariantConfig) return makeQb([variant]);
        if (cls === Inventory) {
          return makeQb([
            {
              id: 'inv-1',
              stock: 10,
              reserved: 0,
              status: 'AVAILABLE',
            },
          ]);
        }
        if (cls === InventoryDetail) {
          return makeQb([variant.inventoryDetail]);
        }
        return makeQb([]);
      }),
      create: jest.fn((cls: any, data: any) => ({ ...data, __cls: cls })),
      save: jest.fn(async (clsOrEntity: any, maybeEntity?: any) => {
        const cls = maybeEntity ? clsOrEntity : clsOrEntity?.__cls;
        const entity = maybeEntity ?? clsOrEntity;
        const res = { ...entity };
        if (cls === Order && !res.id) res.id = 'ord-pas-1';
        if (cls === Payment && !res.id) res.id = 'pay-pas-1';
        savedEntities.push({ cls, entity: res });
        return res;
      }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    } as any;

    const orderRepo = {
      findOne: jest.fn(),
      manager: {
        transaction: jest.fn(async (cb: any) => cb(tx)),
      },
    } as any;

    const idempRepoMock = {
      createQueryBuilder: jest.fn(() => ({
        delete: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 0 }),
      })),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d: any) => d),
      save: jest.fn(async (d: any) => d),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    } as any;

    const svc = new OrdersService(
      orderRepo,
      { findOne: jest.fn().mockResolvedValue(customer) } as any,
      {} as any,
      { findOne: jest.fn().mockResolvedValue(branch) } as any,
      {} as any,
      {} as any,
      idempRepoMock,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      cuboServiceMock as any,
    );

    const res = await svc.checkout(
      {
        source: CheckoutSource.BUY_NOW,
        paymentMethod: PaymentMethod.PAY_AT_STORE,
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId,
        },
        contact: {
          fullName: 'Ana Martínez',
          email: 'ana@cocoa.com',
          phone: '+50371234567',
        },
        items: [{ variantId, quantity: 2 }],
      } as any,
      'cust-1',
      '44444444-4444-4444-8444-444444444444',
    );

    expect(res.data.paymentMethod).toBe(PaymentMethod.PAY_AT_STORE);
    expect(res.data.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(res.data.attemptId).toBeNull();
    expect(res.data.linkStatus).toBeNull();
    expect(res.data.paymentUrl).toBeNull();
    expect(cuboServiceMock.generateOneUseLink).not.toHaveBeenCalled();

    const createdAttempts = savedEntities.filter(
      (e) => e.cls === PaymentAttempt,
    );
    expect(createdAttempts).toHaveLength(0);

    const createdRes = savedEntities.filter(
      (e) => e.cls === InventoryReservation,
    );
    expect(createdRes).toHaveLength(1);
    expect(createdRes[0].entity.status).toBe(ReservationStatus.ACTIVE);
    expect(createdRes[0].entity.branchId).toBe(branchId);

    // Métricas de cliente intactas antes de pagar
    expect(customer.totalOrders).toBe(0);
    expect(customer.totalSpent).toBe('0.00');
  });

  it('3. checkAndReleaseExpiredReservations libera reservas PAY_AT_STORE vencidas sin afectar pagos APPROVED', async () => {
    const coordinator = new OrderInventoryCoordinatorService();
    const releaseSpy = jest
      .spyOn(coordinator, 'releaseOrderReservations')
      .mockResolvedValue({ releasedCount: 1 });

    const expiredOrder = {
      id: 'ord-exp-1',
      status: OrderStatus.NEW,
      paymentDeadline: new Date(Date.now() - 10000),
    } as Order;
    const paidOrder = {
      id: 'ord-paid-1',
      status: OrderStatus.READY_FOR_PICKUP,
      paymentDeadline: new Date(Date.now() - 10000),
    } as Order;

    const tx = {
      createQueryBuilder: jest.fn((cls: any) => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([expiredOrder, paidOrder]),
        getOne: jest.fn().mockResolvedValue(
          cls === Payment
            ? null
            : null,
        ),
      })),
      findOne: jest.fn(async (_cls: any, opts: any) => {
        if (opts?.where?.orderId === 'ord-exp-1') {
          return {
            id: 'pay-exp',
            orderId: 'ord-exp-1',
            paymentMethod: PaymentMethod.PAY_AT_STORE,
            status: PaymentStatus.PENDING,
          };
        }
        return {
          id: 'pay-paid',
          orderId: 'ord-paid-1',
          paymentMethod: PaymentMethod.PAY_AT_STORE,
          status: PaymentStatus.APPROVED,
        };
      }),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((_c: any, d: any) => d),
      save: jest.fn(async (_c: any, d: any) => d),
    } as any;

    const res = await coordinator.checkAndReleaseExpiredReservations(tx);
    expect(res.cancelledOrdersCount).toBe(1);
    expect(releaseSpy).toHaveBeenCalledTimes(1);
    expect(releaseSpy).toHaveBeenCalledWith('ord-exp-1', tx);
    expect(expiredOrder.status).toBe(OrderStatus.CANCELLED);
    expect(paidOrder.status).toBe(OrderStatus.READY_FOR_PICKUP);
  });

  it('4. confirmStorePayment aprueba PAY_AT_STORE atómicamente, consume reserva una vez, es idempotente y bloquea otra sucursal y CUBO', async () => {
    const order: any = {
      id: 'ord-store-1',
      orderNumber: 'STR12345',
      customerId: 'cust-store-1',
      status: OrderStatus.NEW,
      deliveryMethod: DeliveryMethod.PICKUP,
      totalAmount: '45.00',
      customerMetricsCountedAt: null,
      delivery: { branchId },
      items: [],
    };
    const payment: any = {
      id: 'pay-store-1',
      orderId: 'ord-store-1',
      paymentMethod: PaymentMethod.PAY_AT_STORE,
      provider: null,
      status: PaymentStatus.PENDING,
      approvedAt: null,
    };
    const customer: any = {
      id: 'cust-store-1',
      totalOrders: 1,
      totalSpent: '10.00',
      lastOrderAt: null,
    };
    const activeReservation = {
      id: 'res-1',
      orderId: 'ord-store-1',
      status: ReservationStatus.ACTIVE,
      expiresAt: new Date(Date.now() + 3600 * 1000),
    };

    const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
    const outboxProcess = jest.fn().mockResolvedValue(undefined);

    const tx = {
      createQueryBuilder: jest.fn((cls: any) => ({
        setLock: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(cls === Order ? order : payment),
      })),
      findOne: jest.fn(async (cls: any) => {
        if (cls === Order) return order;
        if (cls === Payment) return payment;
        if (cls === Customer) return customer;
        return null;
      }),
      find: jest.fn().mockResolvedValue([activeReservation]),
      create: jest.fn((_c: any, d: any) => d),
      save: jest.fn(async (_c: any, d: any) => d),
    } as any;

    const svc = new OrdersService(
      {
        manager: { transaction: jest.fn(async (cb: any) => cb(tx)) },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      undefined,
      { enqueue: outboxEnqueue, processPendingEvents: outboxProcess } as any,
    );

    const consumeSpy = jest
      .spyOn(svc, 'consumeOrderReservations')
      .mockResolvedValue({ consumedCount: 1 } as any);

    // Sucursal distinta -> 403
    await expect(
      svc.confirmStorePayment('STR12345', {
        id: 'cajero-other',
        roles: ['CAJERO'],
        branchId: '99999999-9999-4999-8999-999999999999',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Confirmación válida en sucursal -> APPROVED + consume + métricas + outbox
    const ok = await svc.confirmStorePayment(
      'STR12345',
      { id: 'cajero-1', roles: ['CAJERO'], branchId },
      { paymentReference: 'REC-001' },
    );
    expect(ok.alreadyApproved).toBe(false);
    expect(payment.status).toBe(PaymentStatus.APPROVED);
    expect(payment.approvedAt).toBeInstanceOf(Date);
    expect(order.status).toBe(OrderStatus.READY_FOR_PICKUP);
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(customer.totalOrders).toBe(2);
    expect(customer.totalSpent).toBe('55.00');
    expect(outboxEnqueue).toHaveBeenCalledTimes(1);

    // Idempotencia ante segunda llamada -> no vuelve a consumir ni sumar métricas
    const second = await svc.confirmStorePayment('STR12345', {
      id: 'cajero-1',
      roles: ['CAJERO'],
      branchId,
    });
    expect(second.alreadyApproved).toBe(true);
    expect(consumeSpy).toHaveBeenCalledTimes(1);
    expect(customer.totalOrders).toBe(2);

    // Bloquea CUBO para aprobación manual
    payment.paymentMethod = PaymentMethod.CUBO;
    payment.provider = PaymentProvider.CUBO;
    payment.status = PaymentStatus.PENDING;
    await expect(
      svc.confirmStorePayment('STR12345', { id: 'admin-1', roles: ['ADMIN'] }),
    ).rejects.toThrow(ForbiddenException);

    // Bloquea entrega sin pago APPROVED en completeStorePickupOrder
    payment.paymentMethod = PaymentMethod.PAY_AT_STORE;
    payment.provider = null;
    payment.status = PaymentStatus.PENDING;
    order.status = OrderStatus.READY_FOR_PICKUP;
    await expect(
      svc.completeStorePickupOrder('STR12345', {
        actor: { id: 'cajero-1', roles: ['CAJERO'], branchId },
      }),
    ).rejects.toThrow(BadRequestException);

    // Bloquea confirmación si reservas expiraron -> 409
    tx.find.mockResolvedValueOnce([]);
    await expect(
      svc.confirmStorePayment('STR12345', {
        id: 'cajero-1',
        roles: ['CAJERO'],
        branchId,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
