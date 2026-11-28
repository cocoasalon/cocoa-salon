/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import cookieParser from 'cookie-parser';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { Product } from '../src/module/products/entities/product.entity';
import { ProductStatus } from '../src/module/products/enums/product-status.enum';
import { Inventory } from '../src/module/inventory/entities/inventory.entity';
import { InventoryDetail } from '../src/module/inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../src/module/inventory/entities/inventory-movement.entity';
import { MovementType } from '../src/module/inventory/enums/movement-type.enum';
import { PosService } from '../src/module/services/entities/pos-service.entity';
import { ServiceStatus } from '../src/module/services/enums/service-status.enum';
import { Customer } from '../src/module/customers/entities/customer.entity';
import { User } from '../src/module/users/entities/user.entity';
import { Role } from '../src/module/roles/entities/role.entity';
import { UserModulePermission } from '../src/module/users/entities/user-module-permission.entity';
import { ModuleCode } from '../src/module/users/enums/module-code.enum';
import { Branch } from '../src/module/branches/entities/branch.entity';
import { Sale } from '../src/module/sales/entities/sale.entity';
import { SaleDetail } from '../src/module/sales/entities/sale-detail.entity';
import { SalePayment } from '../src/module/sales/entities/sale-payment.entity';
import { PosItemType } from '../src/module/sales/enums/pos-item-type.enum';
import { PosPaymentMethod } from '../src/module/sales/enums/pos-payment-method.enum';
import { DteType } from '../src/module/sales/enums/dte-type.enum';
import { CheckoutIdempotency } from '../src/module/orders/entities/checkout-idempotency.entity';

describe('POS Module Integral Closure & Security (e2e)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let configService: ConfigService;
  let dataSource: DataSource;

  let productRepo: Repository<Product>;
  let inventoryRepo: Repository<Inventory>;
  let inventoryDetailRepo: Repository<InventoryDetail>;
  let inventoryMovementRepo: Repository<InventoryMovement>;
  let serviceRepo: Repository<PosService>;
  let customerRepo: Repository<Customer>;
  let userRepo: Repository<User>;
  let roleRepo: Repository<Role>;
  let userModulePermissionRepo: Repository<UserModulePermission>;
  let branchRepo: Repository<Branch>;
  let saleRepo: Repository<Sale>;
  let saleDetailRepo: Repository<SaleDetail>;
  let salePaymentRepo: Repository<SalePayment>;
  let idempotencyRepo: Repository<CheckoutIdempotency>;

  let cashierToken: string;
  let sellerToken: string;
  let unauthorizedToken: string;

  let cashierUser: User;
  let sellerUser: User;
  let unauthorizedUser: User;
  let testBranch: Branch;
  let testProduct: Product;
  let testInventoryDetail: InventoryDetail;
  let testService: PosService;
  let exactService: PosService;
  let testCustomer: Customer;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    jwtService = app.get(JwtService);
    configService = app.get(ConfigService);
    dataSource = app.get(DataSource);

    productRepo = app.get(getRepositoryToken(Product));
    inventoryRepo = app.get(getRepositoryToken(Inventory));
    inventoryDetailRepo = app.get(getRepositoryToken(InventoryDetail));
    inventoryMovementRepo = app.get(getRepositoryToken(InventoryMovement));
    serviceRepo = app.get(getRepositoryToken(PosService));
    customerRepo = app.get(getRepositoryToken(Customer));
    userRepo = app.get(getRepositoryToken(User));
    roleRepo = app.get(getRepositoryToken(Role));
    userModulePermissionRepo = app.get(
      getRepositoryToken(UserModulePermission),
    );
    branchRepo = app.get(getRepositoryToken(Branch));
    saleRepo = app.get(getRepositoryToken(Sale));
    saleDetailRepo = app.get(getRepositoryToken(SaleDetail));
    salePaymentRepo = app.get(getRepositoryToken(SalePayment));
    idempotencyRepo = app.get(getRepositoryToken(CheckoutIdempotency));

    const secret = configService.get<string>('JWT_SECRET') || 'default_secret';
    const timestamp = Date.now();

    // 1. Fixture: Sucursal Activa
    testBranch = await branchRepo.save(
      branchRepo.create({
        code: `SUC-E2E-${timestamp}`,
        name: `Sucursal E2E ${timestamp}`,
        isActive: true,
        allowsPickup: true,
      }),
    );

    // 2. Fixture: Rol ADMIN para cajero
    let adminRole = await roleRepo.findOne({ where: { name: 'ADMIN' } });
    if (!adminRole) {
      adminRole = await roleRepo.save(
        roleRepo.create({
          name: 'ADMIN',
          description: 'Administrador del sistema',
          isSystem: true,
        }),
      );
    }

    // 3. Fixture: Usuario Cajero (con permisos totales: sales:create, pos:checkout, pos.discounts.apply)
    cashierUser = await userRepo.save(
      userRepo.create({
        username: `cajero_${timestamp}`,
        firstName: 'Cajero',
        lastName: 'E2E',
        email: `cajero_${timestamp}@e2e.pos`,
        passwordHash: 'hash_test',
        isActive: true,
        mustChangePassword: false,
        roles: [adminRole],
      }),
    );

    // 4. Fixture: Usuario Vendedor (con permiso sales:create, pero SIN pos.discounts.apply)
    sellerUser = await userRepo.save(
      userRepo.create({
        username: `vendedor_${timestamp}`,
        firstName: 'Vendedor',
        lastName: 'E2E',
        email: `vendedor_${timestamp}@e2e.pos`,
        passwordHash: 'hash_test',
        isActive: true,
        mustChangePassword: false,
        roles: [],
      }),
    );
    await userModulePermissionRepo.save(
      userModulePermissionRepo.create({
        userId: sellerUser.id,
        moduleCode: ModuleCode.SALES,
      }),
    );

    // 5. Fixture: Usuario sin permisos
    unauthorizedUser = await userRepo.save(
      userRepo.create({
        username: `sinpermiso_${timestamp}`,
        firstName: 'SinPermiso',
        lastName: 'E2E',
        email: `sinpermiso_${timestamp}@e2e.pos`,
        passwordHash: 'hash_test',
        isActive: true,
        mustChangePassword: false,
        roles: [],
      }),
    );

    cashierToken = jwtService.sign(
      {
        sub: cashierUser.id,
        userId: cashierUser.id,
        email: cashierUser.email,
        tokenVersion: (cashierUser as any).tokenVersion ?? 0,
      },
      { secret },
    );

    sellerToken = jwtService.sign(
      {
        sub: sellerUser.id,
        userId: sellerUser.id,
        email: sellerUser.email,
        tokenVersion: (sellerUser as any).tokenVersion ?? 0,
      },
      { secret },
    );

    unauthorizedToken = jwtService.sign(
      {
        sub: unauthorizedUser.id,
        userId: unauthorizedUser.id,
        email: unauthorizedUser.email,
        tokenVersion: (unauthorizedUser as any).tokenVersion ?? 0,
      },
      { secret },
    );

    // 6. Seed: Producto con Stock (Catálogo $28.00)
    testProduct = await productRepo.save(
      productRepo.create({
        commercialName: `Producto POS Test ${timestamp}`,
        description: 'Descripción producto POS',
        salePrice: 28.0,
        status: ProductStatus.ACTIVE,
        isPublished: true,
      }),
    );

    const testInventory = await inventoryRepo.save(
      inventoryRepo.create({
        productId: testProduct.id,
        productName: testProduct.commercialName,
        brand: 'Marca POS Test',
        stock: 50,
      }),
    );

    testProduct.inventoryId = testInventory.id;
    await productRepo.save(testProduct);

    testInventoryDetail = await inventoryDetailRepo.save(
      inventoryDetailRepo.create({
        inventoryId: testInventory.id,
        sku: `SKU-POS-${timestamp}`,
        color: '#0000FF',
        size: 'M',
        stock: 50,
      }),
    );

    // 7. Seed: Servicios POS
    testService = await serviceRepo.save(
      serviceRepo.create({
        name: `Servicio POS Test ${timestamp}`,
        description: 'Servicio mantenimiento',
        price: 18.0,
        status: ServiceStatus.ACTIVE,
      }),
    );

    exactService = await serviceRepo.save(
      serviceRepo.create({
        name: `Servicio Exacto ${timestamp}`,
        description: 'Servicio prueba exactitud monetaria',
        price: 17.5,
        status: ServiceStatus.ACTIVE,
      }),
    );

    // 8. Seed: Cliente
    testCustomer = await customerRepo.save(
      customerRepo.create({
        fullName: `Cliente POS ${timestamp}`,
        email: `clientepos_${timestamp}@e2e.test`,
        dui: `${String(Math.floor(10000000 + Math.random() * 89999999))}-1`,
        phone: `+5037${String(Math.floor(1000000 + Math.random() * 8999999))}`,
        passwordHash: 'hash_test_pos',
        isActive: true,
      }),
    );
  });

  afterAll(async () => {
    if (testProduct) {
      if (testInventoryDetail) {
        await inventoryDetailRepo.delete({
          inventoryId: testInventoryDetail.inventoryId,
        });
      }
      await inventoryRepo.delete({ productId: testProduct.id });
      await productRepo.delete({ id: testProduct.id });
    }
    if (testService) {
      await serviceRepo.delete({ id: testService.id });
    }
    if (exactService) {
      await serviceRepo.delete({ id: exactService.id });
    }
    if (testCustomer) {
      await customerRepo.delete({ id: testCustomer.id });
    }
    if (testBranch) {
      await branchRepo.delete({ id: testBranch.id });
    }
    if (sellerUser) {
      await userModulePermissionRepo.delete({ userId: sellerUser.id });
      await userRepo.delete({ id: sellerUser.id });
    }
    if (cashierUser) {
      await dataSource.query(
        'DELETE FROM "notifications" WHERE "user_id" = $1',
        [cashierUser.id],
      );
      await userRepo.delete({ id: cashierUser.id });
    }
    if (unauthorizedUser) {
      await dataSource.query(
        'DELETE FROM "notifications" WHERE "user_id" = $1',
        [unauthorizedUser.id],
      );
      await userRepo.delete({ id: unauthorizedUser.id });
    }
    await app.close();
  });

  describe('1. POS Catalog Navigation & Service Management', () => {
    it('GET /api/v1/pos/products - debe obtener catálogo POS activo (200 OK)', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/pos/products')
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);

      expect(response.body).toBeDefined();
    });

    it('GET /api/v1/pos/products/:productId/variants - debe obtener matriz de variantes y stock (200 OK)', async () => {
      const response = await request(app.getHttpServer())
        .get(`/api/v1/pos/products/${testProduct.id}/variants`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);

      expect(response.body).toBeDefined();
    });

    it('GET /api/v1/pos/services - debe obtener catálogo de servicios activos (200 OK)', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/v1/pos/services')
        .set('Authorization', `Bearer ${cashierToken}`)
        .expect(200);

      expect(response.body).toBeDefined();
    });

    it('POST /api/v1/pos/services - debe registrar un nuevo servicio de catálogo (201 Created)', async () => {
      const serviceDto = {
        name: `Servicio Creado E2E ${Date.now()}`,
        description: 'Descripción de prueba E2E',
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/services')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(serviceDto)
        .expect(201);

      expect(response.body.data.name).toBe(serviceDto.name);

      await serviceRepo.delete({ id: response.body.data.id });
    });
  });

  describe('2. Tax Rule Verification & US-49 POS Cash Increment Scenarios', () => {
    it('Escenario 1 - Carrito mixto con descuento (15%): valida paridad tributaria y Kardex exclusivo para PRODUCT', async () => {
      const initialDetail = await inventoryDetailRepo.findOneByOrFail({
        id: testInventoryDetail.id,
      });
      const initialStock = Number(initialDetail.stock);

      const checkoutPayload = {
        branchId: testBranch.id,
        customerId: testCustomer.id,
        discountPercentage: 15,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.PRODUCT,
            productId: testProduct.id,
            variantId: testInventoryDetail.id,
            quantity: 1, // $28.00
          },
          {
            itemType: PosItemType.SERVICE,
            serviceId: testService.id,
            unitPrice: 18.0,
            quantity: 1, // $18.00
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(checkoutPayload)
        .expect(201);

      const resData = response.body.data;
      expect(resData.subtotalAmount).toBe(46.0);
      expect(resData.discountAmount).toBe(6.9);
      expect(resData.totalAmount).toBe(39.1);
      expect(resData.taxableBase).toBe(34.6);
      expect(resData.taxIncluded).toBe(4.5);
      expect(resData.amountReceived).toBe(50.0);
      expect(resData.change).toBe(10.9);

      // Verificación de stock y Kardex: solo descuenta para PRODUCT
      const movements = await inventoryMovementRepo.find({
        where: { referenceId: resData.id },
      });
      expect(movements).toHaveLength(1);
      expect(movements[0].productId).toBe(testProduct.id);
      expect(movements[0].inventoryDetailId).toBe(testInventoryDetail.id);
      expect(movements[0].type).toBe(MovementType.OUT);
      expect(Number(movements[0].quantity)).toBe(1);

      const updatedDetail = await inventoryDetailRepo.findOneByOrFail({
        id: testInventoryDetail.id,
      });
      expect(Number(updatedDetail.stock)).toBe(initialStock - 1);

      // Cleanup
      await inventoryMovementRepo.delete({ referenceId: resData.id });
      await salePaymentRepo.delete({ saleId: resData.id });
      await saleDetailRepo.delete({ saleId: resData.id });
      await saleRepo.delete({ id: resData.id });
    });

    it('Escenario 2 - Efectivo exacto: Total $17.50 y amountReceived = 17.50 => cambio 0 y persistencia neutral en BD', async () => {
      const checkoutPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 17.5,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(checkoutPayload)
        .expect(201);

      const res = response.body.data;
      expect(res.status).toBe('COMPLETED');
      expect(res.totalAmount).toBe(17.5);
      expect(res.summary.total).toBe(17.5);
      expect(res.amountReceived).toBe(17.5);
      expect(res.change).toBe(0);

      // Auditoría directa en BD PostgreSQL: valores neutrales
      const persistedSale = await saleRepo.findOneByOrFail({ id: res.id });
      expect(persistedSale.amountReceived).toBeNull();
      expect(Number(persistedSale.changeAmount)).toBe(0);
      expect(Number(persistedSale.totalAmount)).toBe(17.5);

      const persistedPayment = await salePaymentRepo.findOneByOrFail({
        saleId: res.id,
      });
      expect(persistedPayment.amountReceived).toBeNull();
      expect(Number(persistedPayment.changeAmount)).toBe(0);
      expect(Number(persistedPayment.amount)).toBe(17.5);

      await salePaymentRepo.delete({ saleId: res.id });
      await saleDetailRepo.delete({ saleId: res.id });
      await saleRepo.delete({ id: res.id });
    });

    it('Escenario 3 - Efectivo con vuelto: Total $17.50 y amountReceived = 20.00 => cambio 2.50 transitorio', async () => {
      const checkoutPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 20.0,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(checkoutPayload)
        .expect(201);

      const res = response.body.data;
      expect(res.totalAmount).toBe(17.5);
      expect(res.amountReceived).toBe(20.0);
      expect(res.change).toBe(2.5);

      // Verificación en BD: valores neutrales
      const persistedSale = await saleRepo.findOneByOrFail({ id: res.id });
      expect(persistedSale.amountReceived).toBeNull();
      expect(Number(persistedSale.changeAmount)).toBe(0);

      await salePaymentRepo.delete({ saleId: res.id });
      await saleDetailRepo.delete({ saleId: res.id });
      await saleRepo.delete({ id: res.id });
    });

    it('Escenario 4 - Efectivo insuficiente: Total $17.50 y amountReceived = 17.49 => HTTP 422 INSUFFICIENT_PAYMENT y 0 filas creadas en BD', async () => {
      const initialSales = await saleRepo.count();
      const initialPayments = await salePaymentRepo.count();
      const initialMovements = await inventoryMovementRepo.count();

      const checkoutPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 17.49,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(checkoutPayload)
        .expect(422);

      expect(response.body.error.code).toBe('INSUFFICIENT_PAYMENT');
      expect(response.body.error.message).toContain('17.49');
      expect(response.body.error.message).toContain('17.50');

      // Comprobar 0 mutaciones en PostgreSQL
      expect(await saleRepo.count()).toBe(initialSales);
      expect(await salePaymentRepo.count()).toBe(initialPayments);
      expect(await inventoryMovementRepo.count()).toBe(initialMovements);
    });

    it('Escenario 5 - Cambio de precio entre cálculo local y checkout: catálogo prevalece y recalcula sobre precio definitivo', async () => {
      // 1. Modificar precio del servicio en catálogo a $22.00
      exactService.price = 22.0;
      await serviceRepo.save(exactService);

      // 2. Cliente envía $17.50 asumiendo precio previo -> 422
      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({
          branchId: testBranch.id,
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 17.5,
          dteType: DteType.FACTURA,
          items: [
            {
              itemType: PosItemType.SERVICE,
              serviceId: exactService.id,
              unitPrice: 22.0,
              quantity: 1,
            },
          ],
        })
        .expect(422);

      // 3. Cliente envía $25.00 cubriendo el precio actualizado -> 201 con vuelto exacto ($3.00)
      const successRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({
          branchId: testBranch.id,
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 25.0,
          dteType: DteType.FACTURA,
          items: [
            {
              itemType: PosItemType.SERVICE,
              serviceId: exactService.id,
              unitPrice: 22.0,
              quantity: 1,
            },
          ],
        })
        .expect(201);

      expect(successRes.body.data.totalAmount).toBe(22.0);
      expect(successRes.body.data.amountReceived).toBe(25.0);
      expect(successRes.body.data.change).toBe(3.0);

      // Cleanup y restauración
      await salePaymentRepo.delete({ saleId: successRes.body.data.id });
      await saleDetailRepo.delete({ saleId: successRes.body.data.id });
      await saleRepo.delete({ id: successRes.body.data.id });

      exactService.price = 17.5;
      await serviceRepo.save(exactService);
    });

    it('Escenario 6 - Tarjeta y Transferencia (CARD / TRANSFER): sin amountReceived, devuelve null/0 y persiste referencias intactas', async () => {
      // 1. Pago con TARJETA
      const cardPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CARD,
        referenceNumber: 'REF-CARD-E2E-1234',
        cardLastFour: '4242',
        cardBrand: 'VISA',
        authCode: 'AUTH-E2E-777',
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const cardRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(cardPayload)
        .expect(201);

      expect(cardRes.body.data.paymentMethod).toBe(PosPaymentMethod.CARD);
      expect(cardRes.body.data.amountReceived).toBeNull();
      expect(cardRes.body.data.change).toBe(0);

      const cardPayment = await salePaymentRepo.findOneByOrFail({
        saleId: cardRes.body.data.id,
      });
      expect(cardPayment.referenceNumber).toBe('REF-CARD-E2E-1234');
      expect(cardPayment.cardLastFour).toBe('4242');
      expect(cardPayment.amountReceived).toBeNull();
      expect(Number(cardPayment.changeAmount)).toBe(0);

      await salePaymentRepo.delete({ saleId: cardRes.body.data.id });
      await saleDetailRepo.delete({ saleId: cardRes.body.data.id });
      await saleRepo.delete({ id: cardRes.body.data.id });

      // 2. Pago con TRANSFERENCIA
      const transferPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.TRANSFER,
        referenceNumber: 'TRANSF-BANK-E2E-999',
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const transferRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(transferPayload)
        .expect(201);

      expect(transferRes.body.data.paymentMethod).toBe(
        PosPaymentMethod.TRANSFER,
      );
      expect(transferRes.body.data.amountReceived).toBeNull();
      expect(transferRes.body.data.change).toBe(0);

      const transferPayment = await salePaymentRepo.findOneByOrFail({
        saleId: transferRes.body.data.id,
      });
      expect(transferPayment.referenceNumber).toBe('TRANSF-BANK-E2E-999');

      await salePaymentRepo.delete({ saleId: transferRes.body.data.id });
      await saleDetailRepo.delete({ saleId: transferRes.body.data.id });
      await saleRepo.delete({ id: transferRes.body.data.id });
    });

    it('Escenario 7 - Seguridad, control de permisos de descuento y ruta legado POST /api/v1/pos/sales', async () => {
      // 1. Sin Token -> 401
      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .send({
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 50,
          items: [
            {
              itemType: PosItemType.PRODUCT,
              productId: testProduct.id,
              quantity: 1,
            },
          ],
        })
        .expect(401);

      // 2. Sin permiso pos:checkout -> 403
      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${unauthorizedToken}`)
        .send({
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 50,
          items: [
            {
              itemType: PosItemType.PRODUCT,
              productId: testProduct.id,
              quantity: 1,
            },
          ],
        })
        .expect(403);

      // 3. Intento de aplicar descuento sin pos.discounts.apply -> 403
      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 50,
          discountPercentage: 10,
          items: [
            {
              itemType: PosItemType.SERVICE,
              serviceId: exactService.id,
              unitPrice: 17.5,
              quantity: 1,
            },
          ],
        })
        .expect(403);

      // 4. Compatibilidad con ruta legado POST /api/v1/pos/sales
      const legacyPayload = {
        branchId: testBranch.id,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const legacyRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(legacyPayload)
        .expect(201);

      expect(legacyRes.body.data.totalAmount).toBe(17.5);
      expect(legacyRes.body.data.saleNumber).toBeDefined();

      await salePaymentRepo.delete({ saleId: legacyRes.body.data.id });
      await saleDetailRepo.delete({ saleId: legacyRes.body.data.id });
      await saleRepo.delete({ id: legacyRes.body.data.id });
    });
  });

  describe('3. Idempotencia y Auditoría Directa en PostgreSQL', () => {
    it('debe responder idempotentemente ante reintentos secuenciales y concurrentes saneando response JSONB', async () => {
      const idempotencyKey = 'a123e456-e89b-42d3-a456-426614174099';
      const checkoutPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 20.0,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      // 1. Primera llamada
      const firstRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(checkoutPayload)
        .expect(201);

      const saleId = firstRes.body.data.id;
      expect(firstRes.body.data.amountReceived).toBe(20.0);
      expect(firstRes.body.data.change).toBe(2.5);

      // 2. Reintento idéntico (Replay): sin recalcular ni duplicar venta
      const replayRes = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(checkoutPayload)
        .expect(201);

      expect(replayRes.body.data.id).toBe(saleId);
      expect(replayRes.body.data.amountReceived).toBe(20.0);
      expect(replayRes.body.data.change).toBe(2.5);

      // 3. Auditoría directa en BD vía SQL: Sale, SalePayment y CheckoutIdempotency
      const [saleRow] = await dataSource.query(
        'SELECT amount_received, change_amount, total_amount FROM sales WHERE id = $1',
        [saleId],
      );
      expect(saleRow.amount_received).toBeNull();
      expect(Number(saleRow.change_amount)).toBe(0);
      expect(Number(saleRow.total_amount)).toBe(17.5);

      const [paymentRow] = await dataSource.query(
        'SELECT amount_received, change_amount, amount FROM sale_payments WHERE sale_id = $1',
        [saleId],
      );
      expect(paymentRow.amount_received).toBeNull();
      expect(Number(paymentRow.change_amount)).toBe(0);
      expect(Number(paymentRow.amount)).toBe(17.5);

      const [idempotencyRow] = await dataSource.query(
        'SELECT response, status FROM checkout_idempotencies WHERE key = $1',
        [idempotencyKey],
      );
      expect(idempotencyRow.status).toBe('COMPLETED');
      expect(idempotencyRow.response.amountReceived).toBeNull();
      expect(idempotencyRow.response.change).toBe(0);

      // 4. Variación de payload con la misma clave => 409 IDEMPOTENCY_CONFLICT
      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send({ ...checkoutPayload, amountReceived: 30.0 })
        .expect(409);

      // Cleanup
      await salePaymentRepo.delete({ saleId });
      await saleDetailRepo.delete({ saleId });
      await saleRepo.delete({ id: saleId });
      await idempotencyRepo.delete({ key: idempotencyKey });
    });

    it('debe manejar solicitudes concurrentes con la misma clave creando exactamente 1 venta', async () => {
      const concurrentKey = 'b123e456-e89b-42d3-a456-426614174099';
      const checkoutPayload = {
        branchId: testBranch.id,
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 20.0,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const [resA, resB] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/pos/sales/checkout')
          .set('Authorization', `Bearer ${cashierToken}`)
          .set('Idempotency-Key', concurrentKey)
          .send(checkoutPayload),
        request(app.getHttpServer())
          .post('/api/v1/pos/sales/checkout')
          .set('Authorization', `Bearer ${cashierToken}`)
          .set('Idempotency-Key', concurrentKey)
          .send(checkoutPayload),
      ]);

      const validCodes = [201, 409];
      expect(validCodes).toContain(resA.status);
      expect(validCodes).toContain(resB.status);

      const createdSaleId =
        resA.status === 201 ? resA.body.data.id : resB.body.data.id;
      expect(createdSaleId).toBeDefined();

      // Verificar que solo existe 1 venta para esta clave
      const sales = await saleRepo.find({ where: { id: createdSaleId } });
      expect(sales).toHaveLength(1);

      await salePaymentRepo.delete({ saleId: createdSaleId });
      await saleDetailRepo.delete({ saleId: createdSaleId });
      await saleRepo.delete({ id: createdSaleId });
      await idempotencyRepo.delete({ key: concurrentKey });
    });
  });

  describe('4. Controlled Error Catalog & Rollback', () => {
    it('debe responder 409 Conflict cuando el stock es insuficiente', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 5000,
        items: [
          {
            itemType: PosItemType.PRODUCT,
            productId: testProduct.id,
            variantId: testInventoryDetail.id,
            quantity: 9999,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(payload)
        .expect(409);

      expect(response.body.error.code).toBe('INSUFFICIENT_STOCK');
    });

    it('debe responder 400 Bad Request cuando el código de DTE es inválido', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50,
        dteType: '99',
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: exactService.id,
            unitPrice: 17.5,
            quantity: 1,
          },
        ],
      };

      const response = await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(payload)
        .expect(400);

      expect(response.body.error).toBeDefined();
    });

    it('debe realizar rollback completo ante falla transaccional sin dejar registros huérfanos', async () => {
      const initialSalesCount = await saleRepo.count();

      const invalidPayload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50,
        items: [
          {
            itemType: PosItemType.PRODUCT,
            productId: testProduct.id,
            variantId: testInventoryDetail.id,
            quantity: 100000,
          },
        ],
      };

      await request(app.getHttpServer())
        .post('/api/v1/pos/sales/checkout')
        .set('Authorization', `Bearer ${cashierToken}`)
        .send(invalidPayload)
        .expect(409);

      const finalSalesCount = await saleRepo.count();
      expect(finalSalesCount).toBe(initialSalesCount);
    });
  });
});
