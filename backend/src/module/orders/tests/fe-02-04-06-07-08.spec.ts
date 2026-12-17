import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CustomersService } from '../../customers/customers.service';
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
import { Order } from '../entities/order.entity';
import { DeliveryMethod } from '../enums/delivery-method.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrdersService } from '../orders.service';
import { OrderStateTransitionService } from '../services/order-state-transition.service';

describe('FE-02, FE-04, FE-06, FE-07 y FE-08: Contratos Backend Frontend', () => {
  it('FE-02: Valida teléfono 8 dígitos SV, dirección <= 100, opcionales fiscales y limpieza ""/null -> NULL preservando nombre histórico', async () => {
    const createDto = plainToInstance(CreateSupplierDto, {
      name: 'Proveedor Histórico S.A.',
      phone: '7594-3334',
      address: 'Calle Principal #123, San Salvador',
      nit: '0614-123456-101-2',
      economicActivity: 'Cosméticos',
    });
    expect(await validate(createDto)).toHaveLength(0);
    expect(createDto.phone).toBe('+50375943334');

    const badAddressDto = plainToInstance(CreateSupplierDto, {
      name: 'Proveedor X',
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
      name: 'Nombre Antiguo Histórico Sin Renombrar',
      nrc: '12345-6',
      taxpayerType: 'OTRO',
      nit: '0614-123456-101-2',
      economicActivity: 'Venta',
    } as Supplier;
    const supplierRepo = {
      findOne: jest.fn().mockResolvedValue(existingSupplier),
      merge: jest.fn((entity: any, dto: any) => Object.assign(entity, dto)),
      save: jest.fn(async (entity: any) => entity),
    } as any;
    const svc = new SuppliersService(supplierRepo, {} as any);
    const updated = await svc.update('sup-1', updateDto);
    expect(updated.name).toBe('Nombre Antiguo Histórico Sin Renombrar');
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
    const customerRepo = {
      findOne: jest.fn().mockResolvedValue(customer),
      softDelete: jest.fn().mockResolvedValue({ affected: 1 }),
      save: jest.fn(async (c: any) => c),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: { getRepository: jest.fn(() => orderRepo) },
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
    expect(sessionRepo.delete).toHaveBeenCalledWith({ customerId: customer.id });
    expect(customerRepo.update).toHaveBeenCalledWith(
      { id: customer.id },
      expect.objectContaining({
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
});
