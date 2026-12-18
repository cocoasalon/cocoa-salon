import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { Customer } from '../../customers/entities/customer.entity';
import { CustomerFavorite } from '../../customers/entities/customer-favorite.entity';
import { CustomerFavoritesService } from '../../customers/customer-favorites.service';
import { CustomersService } from '../../customers/customers.service';
import { EcommerceAuthSession } from '../../customers/entities/ecommerce-auth-session.entity';
import { AdminOrdersController } from '../admin-orders.controller';
import { CustomerOrdersService } from '../services/customer-orders.service';
import { InventoryService } from '../../inventory/inventory.service';
import { Product } from '../../products/entities/product.entity';
import { ProductStatus } from '../../products/enums/product-status.enum';
import { ProductsService } from '../../products/products.service';
import { Sale } from '../../sales/entities/sale.entity';
import { CreateSupplierDto } from '../../suppliers/dto/create-supplier.dto';
import { UpdateSupplierDto } from '../../suppliers/dto/update-supplier.dto';
import { Supplier } from '../../suppliers/entities/supplier.entity';
import { SuppliersService } from '../../suppliers/suppliers.service';
import { Payment } from '../../payments/entities/payment.entity';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import { Order } from '../entities/order.entity';
import { DeliveryMethod } from '../enums/delivery-method.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderStatusChangedEvent } from '../events/order-status-changed.event';
import { OrderStatusNotificationListener } from '../listeners/order-status-notification.listener';
import { OrdersService } from '../orders.service';
import { OrderCancellationCoordinatorService } from '../services/order-cancellation-coordinator.service';
import { OrderStateTransitionService } from '../services/order-state-transition.service';
import { evaluateCanCancel } from '../utils/order-cancellation-eligibility.util';

describe('FE-02, FE-04, FE-06, FE-07 y FE-08: Contratos Backend Frontend', () => {
  it('FE-02: Valida campos obligatorios, letras/tildes/ñ, correo <= 150, teléfono 8 dígitos SV, dirección <= 100 y limpieza fiscal preservando históricos', async () => {
    const createDto = plainToInstance(CreateSupplierDto, {
      name: 'Distribuidora Peña Núñez',
      contactName: 'María José Quiñónez',
      phone: '7594-3334',
      email: 'Contacto@Pena.SV',
      address: 'Calle Principal #123, San Salvador',
      nit: '0614-123456-101-2',
      economicActivity: 'Cosméticos',
    });
    expect(await validate(createDto)).toHaveLength(0);
    expect(createDto.phone).toBe('+50375943334');
    expect(createDto.email).toBe('contacto@pena.sv');

    // Rechaza campos obligatorios omitidos o vacíos/espacios
    const missingRequired = plainToInstance(CreateSupplierDto, {
      name: 'Proveedor Válido',
      contactName: '   ',
      phone: '',
      email: '  ',
      address: '',
    });
    const missingErrors = await validate(missingRequired);
    expect(missingErrors.map((e) => e.property)).toEqual(
      expect.arrayContaining(['contactName', 'phone', 'email', 'address']),
    );

    // Rechaza correo > 150 chars
    const longEmailDto = plainToInstance(CreateSupplierDto, {
      name: 'Proveedor X',
      contactName: 'Ana Pérez',
      phone: '75943334',
      email: `${'a'.repeat(142)}@test.com`,
      address: 'San Salvador',
    });
    expect((await validate(longEmailDto)).length).toBeGreaterThan(0);

    const badAddressDto = plainToInstance(CreateSupplierDto, {
      name: 'Proveedor X',
      contactName: 'Ana Pérez',
      phone: '75943334',
      email: 'ana@test.com',
      address: 'A'.repeat(101),
    });
    expect((await validate(badAddressDto)).length).toBeGreaterThan(0);

    const updateDto = plainToInstance(UpdateSupplierDto, {
      nrc: '',
      taxpayerType: null,
      nit: '  ',
      economicActivity: '',
    });
    expect(await validate(updateDto)).toHaveLength(0);
    expect(updateDto.nrc).toBeNull();
    expect(updateDto.taxpayerType).toBeNull();
    expect(updateDto.nit).toBeNull();
    expect(updateDto.economicActivity).toBeNull();

    const existingSupplier = {
      id: 'sup-1',
      name: 'Nombre Antiguo Histórico S.A. de C.V.',
      nrc: '12345-6',
      taxpayerType: 'OTRO',
      nit: '0614-123456-101-2',
      economicActivity: 'Venta',
    } as Supplier;
    const supplierRepo = {
      findOne: jest.fn().mockResolvedValue(existingSupplier),
      merge: jest.fn((entity: any, dto: any) => {
        for (const [k, v] of Object.entries(dto)) {
          if (v !== undefined) entity[k] = v;
        }
        return entity;
      }),
      save: jest.fn(async (entity: any) => entity),
    } as any;
    const svc = new SuppliersService(supplierRepo, {} as any);
    const updated = await svc.update('sup-1', updateDto);
    expect(updated.name).toBe('Nombre Antiguo Histórico S.A. de C.V.');
    expect(updated.nrc).toBeNull();
    expect(updated.taxpayerType).toBeNull();
    expect(updated.nit).toBeNull();
    expect(updated.economicActivity).toBeNull();
  });

  it('FE-04: canPublish=false con publicación inactiva y 409 INVENTORY_ALREADY_PUBLISHED ante colisión 23505', async () => {
    const inventoryRepo = {
      findAllPaginated: jest.fn().mockResolvedValue([
        [
          { id: 'inv-published-inactive', productName: 'Prod A', brand: 'B', status: 'AVAILABLE', details: [] },
          { id: 'inv-free', productName: 'Prod B', brand: 'B', status: 'AVAILABLE', details: [] },
        ],
        2,
      ]),
      findOneWithDetails: jest.fn().mockResolvedValue({
        id: 'inv-published-inactive',
        productName: 'Prod A',
        brand: 'B',
        status: 'AVAILABLE',
        details: [],
      }),
    } as any;
    const productRepo = {
      find: jest.fn().mockResolvedValue([
        { id: 'prod-inactive', inventoryId: 'inv-published-inactive', isPublished: false, status: ProductStatus.INACTIVE },
      ]),
      findOne: jest.fn().mockResolvedValue({ id: 'prod-inactive', inventoryId: 'inv-published-inactive' }),
    } as any;

    const invSvc = new InventoryService(inventoryRepo, {} as any, {} as any, productRepo, {} as any);
    const list = await invSvc.findAll({});
    expect((list.data[0] as any).canPublish).toBe(false);
    expect((list.data[1] as any).canPublish).toBe(true);

    const detail = await invSvc.findOne('inv-published-inactive');
    expect((detail as any).canPublish).toBe(false);

    // Concurrencia 23505 en ProductsService.create -> 409 INVENTORY_ALREADY_PUBLISHED
    const queryRunner = {
      connect: jest.fn(),
      startTransaction: jest.fn(),
      rollbackTransaction: jest.fn(),
      release: jest.fn(),
      isTransactionActive: true,
      manager: {
        findOne: jest.fn().mockResolvedValue({ id: 'inv-free', status: 'AVAILABLE' }),
        update: jest.fn(),
        find: jest.fn().mockResolvedValue([]),
        createQueryBuilder: jest.fn(() => ({
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getOne: jest.fn().mockResolvedValue(null),
        })),
        create: jest.fn((_e: any, d: any) => d),
        save: jest.fn().mockRejectedValue({ code: '23505' }),
      },
    };
    const productsSvc = new ProductsService(
      {} as any,
      { createQueryRunner: jest.fn(() => queryRunner) } as any,
      {} as any,
    );
    await expect(
      productsSvc.create({
        inventoryId: 'inv-free',
        commercialName: 'Nuevo',
        salePrice: 10,
      } as any),
    ).rejects.toThrow(ConflictException);
  });

  it('FE-06: Baja propia exige contraseña, revoca sesiones, conserva órdenes en curso y anonimiza PII para re-registro limpio', async () => {
    const customer = {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'cliente@cocoa.com',
      dui: '01234567-8',
      fullName: 'Cliente Real',
      phone: '+50370001234',
      passwordHash: 'hashed',
      isActive: true,
      deletedAt: null,
      credentialVersion: 0,
    };
    const pendingOrders = [
      { id: 'ord-pend-1', orderNumber: 'ORD-P1', status: OrderStatus.PENDING, totalAmount: '25.00', createdAt: new Date() },
    ];
    const orderRepo = { find: jest.fn().mockResolvedValue(pendingOrders) };
    const tx = {
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const customerRepo = {
      findOne: jest.fn().mockResolvedValue(customer),
      manager: {
        getRepository: jest.fn(() => orderRepo),
        transaction: jest.fn(async (cb: any) => cb(tx)),
      },
    } as any;
    const sessionRepo = { delete: jest.fn().mockResolvedValue({ affected: 1 }) } as any;
    const hashService = { comparePassword: jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true) } as any;

    const svc = new CustomersService(
      customerRepo,
      {} as any,
      sessionRepo,
      {} as any,
      {} as any,
      {} as any,
      hashService,
    );

    await expect(
      svc.deleteOwnAccount(customer.id, { password: 'wrong' }),
    ).rejects.toThrow(UnauthorizedException);

    const res = await svc.deleteOwnAccount(customer.id, { password: 'correct' });
    expect(res.success).toBe(true);
    expect(res.pendingOrdersCount).toBe(1);
    expect(res.reRegistrationAllowed).toBe(true);
    expect(tx.softDelete).toHaveBeenCalledWith(Customer, customer.id);
    expect(tx.delete).toHaveBeenCalledWith(EcommerceAuthSession, {
      customerId: customer.id,
    });
    expect(tx.update).toHaveBeenCalledWith(
      Customer,
      { id: customer.id },
      expect.objectContaining({
        isActive: false,
        email: `deleted+${customer.id}@anonymized.local`,
        credentialVersion: 1,
      }),
    );
  });

  it('FE-07: Valida notes obligatorio, RBAC de cliente vs admin/sucursal en cancelación e idempotencia', async () => {
    const transitionSvc = new OrderStateTransitionService();
    const order = {
      id: 'ord-cancel-1',
      orderNumber: 'ORD-C1',
      customerId: 'cust-1',
      status: OrderStatus.ON_ROUTE,
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      delivery: { branchId: 'branch-1' },
    } as unknown as Order;

    // Sin notes -> BadRequestException
    await expect(
      transitionSvc.processOrderStateTransition(
        order,
        { status: OrderStatus.CANCELLED, notes: '   ' },
        { id: 'admin-1', roles: [{ name: 'ADMIN' }] },
        {} as any,
      ),
    ).rejects.toThrow(BadRequestException);

    // Cliente intentando cancelar pedido ON_ROUTE -> ForbiddenException
    await expect(
      transitionSvc.processOrderStateTransition(
        order,
        { status: OrderStatus.CANCELLED, notes: 'Ya no lo quiero' },
        { id: 'cust-1', type: 'CUSTOMER' },
        {} as any,
      ),
    ).rejects.toThrow(ForbiddenException);

    // Sucursal ajena en rol CAJERO -> ForbiddenException
    const pickupOrder = {
      ...order,
      status: OrderStatus.READY_FOR_PICKUP,
      deliveryMethod: DeliveryMethod.PICKUP,
      delivery: { branchId: 'branch-1' },
    } as unknown as Order;
    await expect(
      transitionSvc.processOrderStateTransition(
        pickupOrder,
        { status: OrderStatus.CANCELLED, notes: 'Cliente no retiró' },
        { id: 'cajero-2', roles: [{ name: 'CAJERO' }], branchId: 'branch-999' },
        {} as any,
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('FE-08: Consulta unificada Ecommerce + POS aplica filtros antes de paginar y normaliza POS COMPLETED -> Entregado / No aplica', async () => {
    const orders = [
      {
        id: 'same-uuid-1',
        orderNumber: 'ORD-E1',
        customerName: 'Ana Ecom',
        customerEmail: 'ana@ecom.com',
        createdAt: new Date('2026-12-15T12:00:00Z'),
        totalAmount: '30.00',
        deliveryMethod: DeliveryMethod.HOME_DELIVERY,
        delivery: { deliveryType: 'HOME_DELIVERY' },
        status: OrderStatus.PENDING,
        channel: 'ECOMMERCE',
      },
    ];
    const sales = [
      {
        id: 'same-uuid-1',
        saleNumber: 'SALE-P1',
        totalAmount: 45.5,
        status: 'COMPLETED',
        paymentMethod: 'CASH',
        createdAt: new Date('2026-12-15T13:00:00Z'),
      },
      {
        id: 'pos-void-2',
        saleNumber: 'SALE-P2',
        totalAmount: 15.0,
        status: 'CANCELLED',
        paymentMethod: 'CARD',
        createdAt: new Date('2026-12-15T11:00:00Z'),
      },
    ];

    const orderRepo = {
      find: jest.fn().mockResolvedValue(orders),
      manager: {
        getRepository: jest.fn((entity: unknown) => {
          if (entity === Payment) {
            return {
              find: jest.fn().mockResolvedValue([
                { orderId: 'same-uuid-1', paymentMethod: 'CUBO', status: 'APPROVED' },
              ]),
            };
          }
          if (entity === Sale) {
            return { find: jest.fn().mockResolvedValue(sales) };
          }
          return {};
        }),
      },
    } as any;

    const svc = new OrdersService(
      orderRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const all = await svc.findAllUnifiedSales({ page: 1, limit: 10 });
    expect(all.data.items).toHaveLength(3);
    // Sin colisión de claves entre canales aunque compartan UUID
    expect(new Set(all.data.items.map((i) => i.uniqueKey)).size).toBe(3);

    const posCompleted = all.data.items.find((i) => i.reference === 'SALE-P1');
    expect(posCompleted?.status).toBe('Entregado');
    expect(posCompleted?.deliveryType).toBe('No aplica');

    const posCancelled = all.data.items.find((i) => i.reference === 'SALE-P2');
    expect(posCancelled?.status).toBe('CANCELLED');

    // Filtro por canal + status antes de paginar
    const posOnlyDelivered = await svc.findAllUnifiedSales({
      channel: 'POS',
      status: 'Entregado',
      page: 1,
      limit: 10,
    });
    expect(posOnlyDelivered.data.items).toHaveLength(1);
    expect(posOnlyDelivered.data.summary.totalCount).toBe(1);
    expect(posOnlyDelivered.data.summary.totalAmount).toBe('45.50');
  });

  it('Seguridad P0: findOneForAdmin y findOneUnifiedSale excluyen passwordHash, credentialVersion y guestOrderAccessTokenHash', async () => {
    const order = {
      id: 'ord-sec-1',
      orderNumber: 'SEC12345',
      customerId: 'cust-sec-1',
      customerName: 'Cliente Real',
      customerEmail: 'real@cocoa.com',
      status: OrderStatus.PENDING,
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      totalAmount: '50.00',
      guestOrderAccessTokenHash: 'secret-guest-hash',
      customer: {
        id: 'cust-sec-1',
        fullName: 'Cliente Real',
        email: 'real@cocoa.com',
        phone: '+50370001111',
        dui: '01234567-8',
        passwordHash: '$2b$10$SECRET_HASH_MUST_NEVER_LEAK',
        credentialVersion: 7,
        isActive: true,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      },
      items: [],
      statusHistory: [],
    };
    const paymentRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const attemptRepo = { find: jest.fn().mockResolvedValue([]) };
    const orderRepo = {
      findOne: jest.fn().mockResolvedValue(order),
      manager: {
        getRepository: jest.fn((entity: any) =>
          entity === Payment ? paymentRepo : attemptRepo,
        ),
      },
    } as any;

    const svc = new OrdersService(
      orderRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const adminDetail = await svc.findOneForAdmin('SEC12345');
    const serializedAdmin = JSON.stringify(adminDetail);
    expect(serializedAdmin).not.toContain('passwordHash');
    expect(serializedAdmin).not.toContain('SECRET_HASH_MUST_NEVER_LEAK');
    expect(serializedAdmin).not.toContain('credentialVersion');
    expect(serializedAdmin).not.toContain('guestOrderAccessTokenHash');
    expect((adminDetail.data.customer as any)?.email).toBe('real@cocoa.com');

    const unifiedDetail = await svc.findOneUnifiedSale('ECOMMERCE', 'SEC12345');
    const serializedUnified = JSON.stringify(unifiedDetail);
    expect(serializedUnified).not.toContain('passwordHash');
    expect(serializedUnified).not.toContain('credentialVersion');
  });

  it('FE-06: deleteOwnAccount propaga rollback transaccional si falla anonimización y listener envía correo tras baja usando snapshot', async () => {
    const txFail = {
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      update: jest.fn().mockRejectedValue(new Error('DB_ANONYMIZATION_FAILED')),
    };
    const customerRepoFail = {
      findOne: jest.fn().mockResolvedValue({
        id: 'cust-rb-1',
        passwordHash: 'hash',
        isActive: true,
        deletedAt: null,
        credentialVersion: 0,
      }),
      manager: {
        getRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue([]) })),
        transaction: jest.fn(async (cb: any) => cb(txFail)),
      },
    } as any;
    const svcFail = new CustomersService(
      customerRepoFail,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { comparePassword: jest.fn().mockResolvedValue(true) } as any,
    );
    await expect(
      svcFail.deleteOwnAccount('cust-rb-1', { password: 'ok' }),
    ).rejects.toThrow('DB_ANONYMIZATION_FAILED');

    // Listener de cambio de estado envía correo usando customerEmail del snapshot del pedido aunque el cliente ya esté dado de baja
    const fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, status: 200 } as any);
    try {
      const listener = new OrderStatusNotificationListener(
        {
          onOrderStatusChanged$: { subscribe: jest.fn() },
        } as any,
        {
          createOrderStatusNotification: jest.fn().mockResolvedValue(undefined),
        } as any,
        undefined,
        undefined,
        {
          findOne: jest.fn().mockResolvedValue({
            id: 'ord-del-1',
            orderNumber: 'ORDDEL01',
            customerEmail: 'snapshot.cliente@cocoa.com',
            customerName: 'Cliente Dado de Baja',
          }),
        } as any,
        {
          get: jest.fn((key: string, def?: string) => {
            const map: Record<string, string> = {
              ORDER_STATUS_MAIL_MODE: 'mailgun',
              MAIL_FROM: 'no-reply@cocoa.com',
              MAILGUN_API_KEY: 'key-test',
              MAILGUN_DOMAIN: 'mg.cocoa.com',
              MAILGUN_REGION: 'US',
            };
            return map[key] ?? def;
          }),
        } as any,
      );

      await listener.handleOrderStatusChanged(
        new OrderStatusChangedEvent({
          orderId: 'ord-del-1',
          orderNumber: 'ORDDEL01',
          customerId: 'cust-rb-1',
          previousStatus: OrderStatus.PENDING,
          newStatus: OrderStatus.ON_ROUTE,
          correlationId: 'corr-mail-1',
        }),
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.mailgun.net/v3/mg.cocoa.com/messages',
        expect.objectContaining({ method: 'POST', redirect: 'error' }),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('FE-07: Valida permisos/sucursal antes de idempotencia, bloquea elevación orders:update, exige motivo en cancel-pickup y no simula REFUNDED', async () => {
    const transitionSvc = new OrderStateTransitionService();

    // 1. No eleva a ADMIN por tener permiso orders:update ni por string ID
    expect(
      transitionSvc.resolveActorRole({
        id: 'user-1',
        roles: ['CAJERO'],
        permissions: ['orders:update'],
      }),
    ).toBe('CAJERO');
    expect(transitionSvc.resolveActorRole('plain-id-only')).toBe('OTHER');

    // 2. Valida sucursal/permiso ANTES del retorno idempotente por estado repetido
    const alreadyDelivered = {
      id: 'ord-idem-1',
      orderNumber: 'IDEM0001',
      customerId: 'cust-1',
      status: OrderStatus.DELIVERED,
      deliveryMethod: DeliveryMethod.STORE_PICKUP,
      delivery: { branchId: 'branch-A' },
    } as unknown as Order;
    await expect(
      transitionSvc.processOrderStateTransition(
        alreadyDelivered,
        { status: OrderStatus.DELIVERED },
        { id: 'cajero-B', roles: ['CAJERO'], branchId: 'branch-B' },
        {} as any,
      ),
    ).rejects.toThrow(ForbiddenException);

    // 3. cancelStorePickupOrder con actor exige notes y valida sucursal antes de idempotencia
    const ordersSvc = new OrdersService(
      {
        manager: {
          transaction: jest.fn(async (cb: any) =>
            cb({
              findOne: jest.fn().mockResolvedValue({
                id: 'ord-pick-1',
                orderNumber: 'PICK0001',
                status: OrderStatus.CANCELLED,
                delivery: { branchId: 'branch-A' },
              }),
            }),
          ),
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    await expect(
      ordersSvc.cancelStorePickupOrder('PICK0001', {
        actor: { id: 'admin-1', roles: ['ADMIN'] },
        notes: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      ordersSvc.cancelStorePickupOrder('PICK0001', {
        actor: { id: 'cajero-B', roles: ['CAJERO'], branchId: 'branch-B' },
        notes: 'Cliente canceló',
      }),
    ).rejects.toThrow(ForbiddenException);

    // 4. evaluateCanCancel bloquea intento CUBO activo/incierto
    expect(
      evaluateCanCancel({
        order: { status: OrderStatus.PENDING, customerId: 'cust-1' },
        actor: { id: 'cust-1', type: 'CUSTOMER' },
        payment: { paymentMethod: PaymentMethod.CUBO },
        hasActiveOrUncertainCuboAttempt: true,
      }),
    ).toBe(false);

    // 5. OrderCancellationCoordinatorService jamás simula REFUNDED ni gw_rf_* en APPROVED no Cubo
    const coordinator = new OrderCancellationCoordinatorService();
    const approvedCardPayment = {
      id: 'pay-card-1',
      orderId: 'ord-card-1',
      paymentMethod: PaymentMethod.CARD,
      status: PaymentStatus.APPROVED,
    } as Payment;
    const savedPayments: Payment[] = [];
    const coordTx = {
      findOne: jest.fn().mockResolvedValue(approvedCardPayment),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((_e: any, data: any) => data),
      save: jest.fn(async (entityOrCls: any, data?: any) => {
        const target = data || entityOrCls;
        if (entityOrCls === Payment) savedPayments.push(target);
        return target;
      }),
    } as any;
    const cancelRes = await coordinator.cancelOrder(
      {
        id: 'ord-card-1',
        orderNumber: 'CARD0001',
        status: OrderStatus.PENDING,
        deliveryMethod: DeliveryMethod.HOME_DELIVERY,
        items: [],
      } as unknown as Order,
      coordTx,
      { id: 'admin-1', roles: ['ADMIN'] },
      'Cancelación administrativa',
    );
    expect(cancelRes.financialStatus).toBe(PaymentStatus.REFUND_PENDING);
    expect(savedPayments[0].status).toBe(PaymentStatus.REFUND_PENDING);
    expect(savedPayments[0].refundReference).toBeNull();
  });

  it('FE-08: Normaliza PICKUP -> STORE_PICKUP antes de filtrar/contar y resuelve cliente real POS en listado, búsqueda y detalle', async () => {
    const legacyPickupOrder = {
      id: 'ord-legacy-pickup',
      orderNumber: 'ORD-PK-1',
      customerId: 'cust-1',
      customerName: 'Ana Gómez',
      customerEmail: 'ana@cocoa.com',
      deliveryMethod: DeliveryMethod.PICKUP,
      delivery: null,
      status: OrderStatus.PENDING,
      totalAmount: '30.00',
      createdAt: new Date('2026-12-10T10:00:00Z'),
    } as unknown as Order;

    const posWithCustomer = {
      id: 'sale-cust-1',
      saleNumber: 'SALE-C1',
      customerId: 'cust-pos-1',
      paymentMethod: 'CASH',
      status: 'COMPLETED',
      subtotalAmount: 20,
      discountAmount: 0,
      totalAmount: 20,
      createdAt: new Date('2026-12-11T10:00:00Z'),
      details: [],
      payments: [],
    } as unknown as Sale;

    const posCounter = {
      id: 'sale-null-1',
      saleNumber: 'SALE-N1',
      customerId: null,
      paymentMethod: 'CASH',
      status: 'COMPLETED',
      subtotalAmount: 15,
      discountAmount: 0,
      totalAmount: 15,
      createdAt: new Date('2026-12-11T09:00:00Z'),
    } as unknown as Sale;

    const realPosCustomer = {
      id: 'cust-pos-1',
      fullName: 'Lucía Fernández',
      email: 'lucia.pos@cocoa.com',
      phone: '+50371112222',
      dui: '01234567-8',
      isActive: true,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    };

    const orderRepo = {
      find: jest.fn().mockResolvedValue([legacyPickupOrder]),
      manager: {
        getRepository: jest.fn((entity: any) => {
          if (entity === Sale) {
            return {
              find: jest.fn().mockResolvedValue([posWithCustomer, posCounter]),
              findOne: jest.fn().mockResolvedValue(posWithCustomer),
            };
          }
          if (entity === Customer) {
            return {
              find: jest.fn().mockResolvedValue([realPosCustomer]),
              findOne: jest.fn().mockResolvedValue(realPosCustomer),
            };
          }
          return { find: jest.fn().mockResolvedValue([]) };
        }),
      },
    } as any;

    const svc = new OrdersService(
      orderRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const pickupFiltered = await svc.findAllUnifiedSales({
      deliveryType: 'STORE_PICKUP',
      page: 1,
      limit: 10,
    });
    expect(pickupFiltered.data.items).toHaveLength(1);
    expect(pickupFiltered.data.items[0].deliveryType).toBe('STORE_PICKUP');
    expect(pickupFiltered.data.meta.total).toBe(1);

    const searchPosByRealCustomer = await svc.findAllUnifiedSales({
      channel: 'POS',
      search: 'Lucía Fernández',
      page: 1,
      limit: 10,
    });
    expect(searchPosByRealCustomer.data.items).toHaveLength(1);
    expect(searchPosByRealCustomer.data.items[0].customerName).toBe(
      'Lucía Fernández',
    );
    expect(searchPosByRealCustomer.data.items[0].customerEmail).toBe(
      'lucia.pos@cocoa.com',
    );

    const posDetail = await svc.findOneUnifiedSale('POS', 'sale-cust-1');
    expect(posDetail.data.customerName).toBe('Lucía Fernández');
    expect((posDetail.data as any).customer?.email).toBe('lucia.pos@cocoa.com');

    const posAll = await svc.findAllUnifiedSales({
      channel: 'POS',
      page: 1,
      limit: 10,
    });
    const counterSale = posAll.data.items.find((i) => i.reference === 'SALE-N1');
    expect(counterSale?.customerName).toBe('Cliente Mostrador POS');
  });

  it('FE-02 PATCH estricto: rechaza null/vacíos en campos obligatorios pero permite omitirlos o limpiar fiscales con null', async () => {
    for (const field of ['name', 'contactName', 'phone', 'email', 'address']) {
      for (const badVal of [null, '', '   ']) {
        const dto = plainToInstance(UpdateSupplierDto, { [field]: badVal });
        const errs = await validate(dto);
        expect(errs.length).toBeGreaterThan(0);
      }
    }

    const partialValid = plainToInstance(UpdateSupplierDto, { nrc: null });
    expect(await validate(partialValid)).toHaveLength(0);
    expect(partialValid.nrc).toBeNull();

    const supplierRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'sup-def-1',
        name: 'Histórico S.A.',
        contactName: 'Contacto',
        phone: '+50370000000',
        email: 'hist@cocoa.com',
        address: 'San Salvador',
      }),
      merge: jest.fn((e: any, d: any) => Object.assign(e, d)),
      save: jest.fn(async (e: any) => e),
    } as any;
    const svc = new SuppliersService(supplierRepo, {} as any);

    await expect(
      svc.update('sup-def-1', { contactName: null } as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.update('sup-def-1', { address: '   ' } as any),
    ).rejects.toThrow(BadRequestException);
  });

  it('FE-06 Transacción favoritos: handleCustomerDeletion recibe EntityManager tx y hace rollback si falla anonimización', async () => {
    const txFavDelete = jest.fn().mockResolvedValue({ affected: 3 });
    const tx = {
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      getRepository: jest.fn((cls: any) => {
        if (cls === CustomerFavorite) return { delete: txFavDelete };
        return {};
      }),
      update: jest.fn().mockRejectedValue(new Error('ANONYMIZE_ROLLBACK')),
    } as any;

    const favSvc = new CustomerFavoritesService(
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const customerRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: 'cust-fav-tx',
        passwordHash: 'hash',
        isActive: true,
        deletedAt: null,
        credentialVersion: 0,
      }),
      manager: {
        getRepository: jest.fn(() => ({ find: jest.fn().mockResolvedValue([]) })),
        transaction: jest.fn(async (cb: any) => cb(tx)),
      },
    } as any;

    const svc = new CustomersService(
      customerRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { comparePassword: jest.fn().mockResolvedValue(true) } as any,
      undefined,
      favSvc,
    );

    await expect(
      svc.deleteOwnAccount('cust-fav-tx', { password: 'ok' }),
    ).rejects.toThrow('ANONYMIZE_ROLLBACK');

    expect(tx.getRepository).toHaveBeenCalledWith(CustomerFavorite);
    expect(txFavDelete).toHaveBeenCalledWith({ customerId: 'cust-fav-tx' });
  });

  it('FE-07 canCancel coherente con intentos Cubo ACTIVE/UNCERTAIN y propagación de req.user desde detalle unificado', async () => {
    const futureDate = new Date(Date.now() + 60 * 60 * 1000);
    const activeCuboOrder = {
      id: 'ord-cubo-act',
      orderNumber: 'CUBOACT1',
      customerId: 'cust-c1',
      status: OrderStatus.PENDING,
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      totalAmount: '40.00',
      createdAt: new Date(),
      items: [],
      statusHistory: [],
      payment: { id: 'pay-act-1', paymentMethod: PaymentMethod.CUBO },
    } as unknown as Order;

    const freeCuboOrder = {
      ...activeCuboOrder,
      id: 'ord-cubo-free',
      orderNumber: 'CUBOFRE1',
      payment: { id: 'pay-free-1', paymentMethod: PaymentMethod.CUBO },
    } as unknown as Order;

    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      getManyAndCount: jest
        .fn()
        .mockResolvedValue([[activeCuboOrder, freeCuboOrder], 2]),
    };

    const attemptRepo = {
      find: jest.fn(async (opts: any) => {
        const pid = opts?.where?.paymentId;
        if (pid === 'pay-act-1' || pid?._value?.includes('pay-act-1')) {
          return [
            {
              paymentId: 'pay-act-1',
              status: PaymentAttemptStatus.ACTIVE,
              expiresAt: futureDate,
            },
          ];
        }
        return [];
      }),
    };

    const custOrdersSvc = new CustomerOrdersService(
      {
        createQueryBuilder: jest.fn(() => qb),
        findOne: jest.fn().mockResolvedValue(activeCuboOrder),
        manager: {
          getRepository: jest.fn((cls: any) =>
            cls === PaymentAttempt ? attemptRepo : {},
          ),
        },
      } as any,
      { exists: jest.fn().mockResolvedValue(true) } as any,
    );

    const listRes = await custOrdersSvc.findAllByCustomer('cust-c1', {
      page: 1,
      limit: 10,
    } as any);
    expect(listRes.orders[0].canCancel).toBe(false);
    expect(listRes.orders[1].canCancel).toBe(true);

    const detailRes = await custOrdersSvc.findOneByOrderNumber(
      'CUBOACT1',
      { id: 'cust-c1', type: 'CUSTOMER' },
    );
    expect(detailRes.canCancel).toBe(false);

    // findOneForAdmin y detalle unificado con req.user propagado
    const ordersSvc = new OrdersService(
      {
        findOne: jest.fn().mockResolvedValue(activeCuboOrder),
        manager: {
          getRepository: jest.fn((cls: any) => {
            if (cls === Payment) {
              return {
                findOne: jest.fn().mockResolvedValue(activeCuboOrder.payment),
              };
            }
            if (cls === PaymentAttempt) {
              return attemptRepo;
            }
            return {};
          }),
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const adminCuboDetail = await ordersSvc.findOneForAdmin('CUBOACT1', {
      id: 'admin-1',
      roles: ['ADMIN'],
    });
    expect(adminCuboDetail.data.canCancel).toBe(false);

    const mockOrdersSvc = {
      findOneUnifiedSale: jest.fn().mockResolvedValue({ success: true }),
    } as any;
    const adminCtrl = new AdminOrdersController(mockOrdersSvc);
    const reqUser = { id: 'cajero-1', roles: ['CAJERO'], branchId: 'b-1' };
    await adminCtrl.findOneUnifiedSale('ECOMMERCE', 'CUBOACT1', {
      user: reqUser,
    });
    expect(mockOrdersSvc.findOneUnifiedSale).toHaveBeenCalledWith(
      'ECOMMERCE',
      'CUBOACT1',
      reqUser,
    );
  });
});
