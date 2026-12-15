// Aislamiento estricto: forzar entorno y base de datos de pruebas ANTES de cargar AppModule
process.env.NODE_ENV = 'test';
process.env.DB_NAME = 'cocoa_cubo_test';
process.env.DB_DATABASE = 'cocoa_cubo_test';
process.env.ECOMMERCE_CUBO_ENABLED = 'true';
process.env.CUBO_API_URL = 'https://sandbox.cubopago.com';
process.env.CUBO_API_KEY = 'cubo_test_key_000';
process.env.CUBO_RETURN_URL = 'https://cocoa.example.com/checkout/resultado';
process.env.CUBO_RECONCILIATION_ENABLED = 'true';

import {
  BadRequestException,
  HttpStatus,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import * as crypto from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { Branch } from '../src/module/branches/entities/branch.entity';
import { CartItem } from '../src/module/cart/entities/cart-item.entity';
import { Cart } from '../src/module/cart/entities/cart.entity';
import { CartStatus } from '../src/module/cart/enums/cart-status.enum';
import { Category } from '../src/module/categories/entities/category.entity';
import { CustomerLegalAcceptance } from '../src/module/legal/entities/customer-legal-acceptance.entity';
import { LegalDocType } from '../src/module/legal/dto/legal-acceptance.dto';
import { ContentLegalDocument } from '../src/module/content-manager/entities/content-legal-document.entity';
import {
  LegalDocumentStatus,
  LegalDocumentType,
} from '../src/module/content-manager/enums/legal-document.enum';
import { Customer } from '../src/module/customers/entities/customer.entity';
import { InventoryDetail } from '../src/module/inventory/entities/inventory-detail.entity';
import { InventoryReservation } from '../src/module/inventory/entities/inventory-reservation.entity';
import { Inventory } from '../src/module/inventory/entities/inventory.entity';
import { ReservationStatus } from '../src/module/inventory/enums/reservation-status.enum';
import { OrderOutbox } from '../src/module/orders/entities/order-outbox.entity';
import { Order } from '../src/module/orders/entities/order.entity';
import { CheckoutSource } from '../src/module/orders/enums/checkout-source.enum';
import { DeliveryType } from '../src/module/orders/enums/delivery-type.enum';
import { OrderStatus } from '../src/module/orders/enums/order-status.enum';
import { OrderOutboxService } from '../src/module/orders/services/order-outbox.service';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../src/module/payments/entities/payment-attempt.entity';
import { PaymentEvent } from '../src/module/payments/entities/payment-event.entity';
import { Payment } from '../src/module/payments/entities/payment.entity';
import { PaymentMethod } from '../src/module/payments/enums/payment-method.enum';
import { PaymentStatus } from '../src/module/payments/enums/payment-status.enum';
import {
  CUBO_HTTP_CLIENT,
  CuboHttpClient,
  CuboHttpRequest,
} from '../src/module/payments/providers/cubo/cubo-http-client.interface';
import { CuboPaymentConfirmationService } from '../src/module/payments/providers/cubo/cubo-payment-confirmation.service';
import { CuboReconciliationService } from '../src/module/payments/providers/cubo/cubo-reconciliation.service';
import { ProductVariantConfig } from '../src/module/products/entities/product-variant-config.entity';
import { Product } from '../src/module/products/entities/product.entity';
import { ProductStatus } from '../src/module/products/enums/product-status.enum';

describe('BE-CUBO-27: Integración Checkout, Webhooks, Conciliación y Concurrencia (BD Aislada)', () => {
  jest.setTimeout(60000);

  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let reconciliationService: CuboReconciliationService;
  let confirmationService: CuboPaymentConfirmationService;
  let outboxService: OrderOutboxService;

  let branch: Branch;
  let category: Category;
  let inventory: Inventory;
  let inventoryDetail: InventoryDetail;
  let product: Product;
  let variant: ProductVariantConfig;
  let customerA: Customer;
  let customerB: Customer;
  let customerAToken: string;
  let customerBToken: string;
  let cartA: Cart;

  const createdOrderIds: string[] = [];
  const tokenBehavior = new Map<
    string,
    | { type: 'SUCCEEDED'; amountCents: number; referenceId: string }
    | { type: 'REJECTED'; amountCents: number }
    | { type: 'TIMEOUT' }
  >();
  let linkCounter = 0;

  const mockHttpClient: CuboHttpClient = {
    request: async (req: CuboHttpRequest) => {
      if (req.method === 'POST' && req.url.includes('/api/v1/links/one-use')) {
        linkCounter += 1;
        const body = JSON.parse(req.body || '{}');
        const token = `tok_int_test_${String(linkCounter).padStart(3, '0')}`;
        const amountStr = (Number(body.amount || 0) / 100).toFixed(2);
        return {
          status: 201,
          ok: true,
          text: async () =>
            JSON.stringify({
              paymentIntentToken: token,
              amount: amountStr,
              currency: { iso: 'USD', symbol: '$', name: 'US Dollar' },
              cuboRedirectUri: `https://checkout.cubopago.com/link/${token}`,
            }),
        };
      }

      if (req.method === 'GET' && req.url.includes('/api/v2/transactions/')) {
        const token = decodeURIComponent(req.url.split('/').pop() || '');
        const behavior = tokenBehavior.get(token);
        if (behavior?.type === 'TIMEOUT') {
          const err: any = new Error('Simulated Cubo timeout');
          err.name = 'AbortError';
          throw err;
        }
        if (behavior?.type === 'REJECTED') {
          return {
            status: 200,
            ok: true,
            text: async () =>
              JSON.stringify({
                status: 'REJECTED',
                paymentIntentToken: token,
                amount: behavior.amountCents,
                currency: 'USD',
                processedAt: new Date().toISOString(),
              }),
          };
        }
        const amountCents = behavior?.amountCents ?? 2500;
        const referenceId =
          behavior?.type === 'SUCCEEDED'
            ? behavior.referenceId
            : `ref_${token}`;
        return {
          status: 200,
          ok: true,
          text: async () =>
            JSON.stringify({
              status: 'SUCCEEDED',
              paymentIntentToken: token,
              referenceId,
              authorizationCode: `AUTH_${token}`,
              amount: amountCents,
              currency: { iso: 'USD' },
              processedAt: new Date().toISOString(),
            }),
        };
      }

      return { status: 404, ok: false, text: async () => '{}' };
    },
  };

  async function cleanCuboTestTables() {
    await dataSource.query('DELETE FROM payment_receipts');
    await dataSource.query('DELETE FROM payment_events');
    await dataSource.query('DELETE FROM payment_attempts');
    await dataSource.query('DELETE FROM payments');
    await dataSource.query('DELETE FROM order_outbox');
    await dataSource.query('DELETE FROM order_status_history');
    await dataSource.query('DELETE FROM inventory_reservations');
    await dataSource.query('DELETE FROM order_legal_acceptances');
    await dataSource.query('DELETE FROM customer_legal_acceptances');
    await dataSource.query('DELETE FROM order_deliveries');
    await dataSource.query('DELETE FROM order_items');
    await dataSource.query('DELETE FROM orders');
    await dataSource.query('DELETE FROM content_legal_document');
    await dataSource.query('DELETE FROM checkout_idempotencies');
    await dataSource.query('DELETE FROM cart_items');
    await dataSource.query('DELETE FROM carts');
    await dataSource.query('DELETE FROM product_variant_configs');
    await dataSource.query('DELETE FROM products');
    await dataSource.query('DELETE FROM inventory_movements');
    await dataSource.query('DELETE FROM inventory_details');
    await dataSource.query('DELETE FROM inventories');
    await dataSource.query('DELETE FROM branches');
    await dataSource.query('DELETE FROM categories');
    await dataSource.query('DELETE FROM customers');
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(CUBO_HTTP_CLIENT)
      .useValue(mockHttpClient)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        errorHttpStatusCode: HttpStatus.BAD_REQUEST,
        exceptionFactory: (errors) =>
          new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Los datos enviados no son válidos',
            details: errors.map((e) => ({
              field: e.property,
              errors: e.constraints ? Object.values(e.constraints) : [],
            })),
          }),
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    dataSource = moduleFixture.get(DataSource);
    jwtService = moduleFixture.get(JwtService);
    reconciliationService = moduleFixture.get(CuboReconciliationService);
    confirmationService = moduleFixture.get(CuboPaymentConfirmationService);
    outboxService = moduleFixture.get(OrderOutboxService);

    await cleanCuboTestTables();

    const suffix = Date.now();
    branch = await dataSource.getRepository(Branch).save(
      dataSource.getRepository(Branch).create({
        code: `BR-TEST-${suffix}`,
        name: 'Sucursal Central Test',
        address: 'San Salvador',
        isActive: true,
        allowsPickup: true,
      }),
    );

    category = await dataSource.getRepository(Category).save(
      dataSource.getRepository(Category).create({
        nombre: `Cat Test ${suffix}`,
        descripcion: 'Categoria de pruebas Cubo',
      }),
    );

    inventory = await dataSource.getRepository(Inventory).save(
      dataSource.getRepository(Inventory).create({
        productName: 'Serum Cocoa Test',
        brand: 'COCOA',
        categoryId: category.id,
        branchId: branch.id,
        stock: 20,
        reserved: 0,
        cost: '10.00',
        price: '25.00',
      } as any),
    );

    inventoryDetail = await dataSource.getRepository(InventoryDetail).save(
      dataSource.getRepository(InventoryDetail).create({
        inventoryId: inventory.id,
        sku: `SKU-TEST-${suffix}`,
        size: '100ml',
        color: '#FFFFFF',
        stock: 20,
      } as any),
    );

    product = await dataSource.getRepository(Product).save(
      dataSource.getRepository(Product).create({
        commercialName: 'Serum Cocoa Test',
        salePrice: 25,
        isActive: true,
        isPublished: true,
        status: ProductStatus.ACTIVE,
        inventoryId: inventory.id,
      } as any),
    );

    await dataSource.getRepository(ContentLegalDocument).save([
      dataSource.getRepository(ContentLegalDocument).create({
        type: LegalDocumentType.TERMS,
        status: LegalDocumentStatus.PUBLISHED,
        draftContent: { versionId: 'terms-v1-test', title: 'Términos Test', sections: [] },
        publishedContent: { versionId: 'terms-v1-test', title: 'Términos Test', sections: [] },
        publishedAt: new Date(),
      }),
      dataSource.getRepository(ContentLegalDocument).create({
        type: LegalDocumentType.PRIVACY,
        status: LegalDocumentStatus.PUBLISHED,
        draftContent: { versionId: 'privacy-v1-test', title: 'Privacidad Test', sections: [] },
        publishedContent: { versionId: 'privacy-v1-test', title: 'Privacidad Test', sections: [] },
        publishedAt: new Date(),
      }),
    ]);

    variant = await dataSource.getRepository(ProductVariantConfig).save(
      dataSource.getRepository(ProductVariantConfig).create({
        productId: product.id,
        inventoryDetailId: inventoryDetail.id,
        minStock: 1,
      }),
    );

    customerA = await dataSource.getRepository(Customer).save(
      dataSource.getRepository(Customer).create({
        email: `cust-a-${suffix}@example.com`,
        fullName: 'Cliente A Test',
        dui: `0${String(suffix).slice(-8)}-1`,
        phone: '+50370001111',
        passwordHash: 'hashed_pw',
        isActive: true,
        totalOrders: 0,
        totalSpent: '0.00',
      } as any),
    );

    customerB = await dataSource.getRepository(Customer).save(
      dataSource.getRepository(Customer).create({
        email: `cust-b-${suffix}@example.com`,
        fullName: 'Cliente B Test',
        dui: `0${String(suffix).slice(-8)}-2`,
        phone: '+50370002222',
        passwordHash: 'hashed_pw',
        isActive: true,
        totalOrders: 0,
        totalSpent: '0.00',
      } as any),
    );

    await dataSource.getRepository(CustomerLegalAcceptance).save([
      dataSource.getRepository(CustomerLegalAcceptance).create({
        customerId: customerA.id,
        documentType: LegalDocType.TERMS,
        versionId: 'terms-v1-test',
      }),
      dataSource.getRepository(CustomerLegalAcceptance).create({
        customerId: customerA.id,
        documentType: LegalDocType.PRIVACY,
        versionId: 'privacy-v1-test',
      }),
    ]);

    customerAToken = jwtService.sign({
      sub: customerA.id,
      email: customerA.email,
      type: 'access',
      ver: 0,
    });
    customerBToken = jwtService.sign({
      sub: customerB.id,
      email: customerB.email,
      type: 'access',
      ver: 0,
    });

    cartA = await dataSource.getRepository(Cart).save(
      dataSource.getRepository(Cart).create({
        customerId: customerA.id,
        status: CartStatus.ACTIVE,
      }),
    );

    await dataSource.getRepository(CartItem).save(
      dataSource.getRepository(CartItem).create({
        cartId: cartA.id,
        productId: product.id,
        variantId: variant.id,
        quantity: 2,
      } as any),
    );
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await cleanCuboTestTables();
    }
    await app?.close();
  });

  it('1. Preview acepta CUBO exclusivamente y rechaza CARD/PAY_AT_STORE', async () => {
    const validRes = await request(app.getHttpServer())
      .post('/api/v1/ecommerce/checkout/preview')
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Cliente A Test',
          email: customerA.email,
          phone: '+50370001111',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
      });

    expect([200, 201]).toContain(validRes.status);
    expect(validRes.body.data.total).toBe('25.00');

    const rejectedRes = await request(app.getHttpServer())
      .post('/api/v1/ecommerce/checkout/preview')
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Cliente A Test',
          email: customerA.email,
          phone: '+50370001111',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CARD,
      });

    expect(rejectedRes.status).toBe(400);
  });

  it('2. Flujo completo CART + webhook SUCCEEDED + reenvío idempotente + anti-IDOR', async () => {
    const idempKey = crypto.randomUUID();
    const checkoutRes = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idempKey)
      .send({
        source: CheckoutSource.CART,
        contact: {
          fullName: 'Cliente A Test',
          email: customerA.email,
          phone: '+50370001111',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
        legalAcceptances: [
          { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
          { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
        ],
      });

    if (checkoutRes.status !== 201) {
      throw new Error(`CART checkout failed (${checkoutRes.status}): ${JSON.stringify(checkoutRes.body)}`);
    }
    expect(checkoutRes.status).toBe(201);
    const orderData = checkoutRes.body.data;
    const orderId = orderData.orderId;
    createdOrderIds.push(orderId);

    expect(orderData.paymentMethod).toBe(PaymentMethod.CUBO);
    expect(orderData.paymentStatus).toBe(PaymentStatus.PENDING);
    expect(orderData.linkStatus).toBe('AVAILABLE');

    // Verificar estado pre-pago en BD: reserva ACTIVE, stock físico intacto (20), carrito intacto
    const invBefore = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });
    expect(Number(invBefore.stock)).toBe(20);
    expect(Number(invBefore.reserved)).toBe(2);

    const attempt = await dataSource.getRepository(PaymentAttempt).findOneOrFail({
      where: { id: orderData.attemptId },
    });
    expect(attempt.status).toBe(PaymentAttemptStatus.ACTIVE);
    const token = attempt.paymentIntentToken!;
    tokenBehavior.set(token, {
      type: 'SUCCEEDED',
      amountCents: 5000,
      referenceId: `ref_e2e_${token}`,
    });

    // Anti-IDOR: otro cliente autenticado recibe 403
    const idorOther = await request(app.getHttpServer())
      .get(`/api/v1/payments/cubo/status/${orderId}`)
      .set('Authorization', `Bearer ${customerBToken}`);
    expect(idorOther.status).toBe(403);

    // Anti-IDOR: invitado sin token recibe 403
    const idorGuest = await request(app.getHttpServer()).get(
      `/api/v1/payments/cubo/status/${orderId}`,
    );
    expect(idorGuest.status).toBe(403);

    // Webhook SUCCEEDED
    const webhookPayload = {
      identifier: token,
      status: 'SUCCEEDED',
      referenceId: `ref_e2e_${token}`,
      authorizationCode: `AUTH_${token}`,
      amount: 5000,
      processedAt: new Date().toISOString(),
    };
    const wh1 = await request(app.getHttpServer())
      .post('/api/v1/payments/cubo/webhook')
      .send(webhookPayload);
    expect(wh1.status).toBe(200);
    expect(wh1.body.data.duplicate).toBe(false);
    expect(wh1.body.data.verification.outcome).toBe('VERIFIED_APPROVED');

    // Verificar BD tras confirmación
    const paymentAfter = await dataSource
      .getRepository(Payment)
      .findOneByOrFail({ orderId });
    expect(paymentAfter.status).toBe(PaymentStatus.APPROVED);

    const orderAfter = await dataSource
      .getRepository(Order)
      .findOneByOrFail({ id: orderId });
    expect(orderAfter.status).toBe(OrderStatus.PENDING);
    expect(orderAfter.customerMetricsCountedAt).toBeTruthy();

    const invAfter = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });
    expect(Number(invAfter.stock)).toBe(18);
    expect(Number(invAfter.reserved)).toBe(0);

    const custAfter = await dataSource
      .getRepository(Customer)
      .findOneByOrFail({ id: customerA.id });
    expect(custAfter.totalOrders).toBe(1);
    expect(custAfter.totalSpent).toBe('50.00');

    const cartItemsAfter = await dataSource
      .getRepository(CartItem)
      .find({ where: { cartId: cartA.id } });
    expect(cartItemsAfter).toHaveLength(0);

    const outboxApproved = await dataSource.getRepository(OrderOutbox).findOne({
      where: { aggregateId: orderId, eventType: 'order.payment_approved' },
    });
    expect(outboxApproved).toBeTruthy();

    // Reenvío idempotente -> sin doble descuento ni doble incremento
    const wh2 = await request(app.getHttpServer())
      .post('/api/v1/payments/cubo/webhook')
      .send(webhookPayload);
    expect(wh2.status).toBe(200);
    expect(wh2.body.data.duplicate).toBe(true);

    const invAfterDup = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });
    expect(Number(invAfterDup.stock)).toBe(18);
  });

  it('3. BUY_NOW: webhook REJECTED y webhook falso (monto manipulado) bloqueado en UNCERTAIN', async () => {
    // A. Orden para REJECTED
    const resRej = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Invitado Rej',
          email: 'inv-rej@example.com',
          phone: '+50370003333',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
        legalAcceptances: [
          { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
          { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
        ],
      });
    if (resRej.status !== 201) {
      throw new Error(`BUY_NOW checkout failed (${resRej.status}): ${JSON.stringify(resRej.body)}`);
    }
    expect(resRej.status).toBe(201);
    const attRej = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: resRej.body.data.attemptId });
    tokenBehavior.set(attRej.paymentIntentToken!, {
      type: 'REJECTED',
      amountCents: 2500,
    });

    const whRej = await request(app.getHttpServer())
      .post('/api/v1/payments/cubo/webhook')
      .send({
        identifier: attRej.paymentIntentToken!,
        status: 'REJECTED',
        amount: 2500,
        processedAt: new Date().toISOString(),
      });
    expect(whRej.status).toBe(200);
    expect(whRej.body.data.verification.outcome).toBe('VERIFIED_REJECTED');
    const attRejAfter = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: attRej.id });
    expect(attRejAfter.status).toBe(PaymentAttemptStatus.REJECTED);

    // B. Orden para webhook falso con monto alterado
    const resFake = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Invitado Fake',
          email: 'inv-fake@example.com',
          phone: '+50370004444',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
        legalAcceptances: [
          { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
          { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
        ],
      });
    expect(resFake.status).toBe(201);
    const attFake = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: resFake.body.data.attemptId });

    const whFake = await request(app.getHttpServer())
      .post('/api/v1/payments/cubo/webhook')
      .send({
        identifier: attFake.paymentIntentToken!,
        status: 'SUCCEEDED',
        referenceId: 'ref_fake_999',
        amount: 100, // Monto manipulado vs 2500 esperado
        processedAt: new Date().toISOString(),
      });
    expect(whFake.status).toBe(200);
    expect(whFake.body.data.verification.outcome).toBe('DISCREPANCY_REVIEW');
    const attFakeAfter = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: attFake.id });
    expect(attFakeAfter.status).toBe(PaymentAttemptStatus.UNCERTAIN);
  });

  it('4. Timeout en verificación + recuperación con CuboReconciliationService y rollback ante fallo BD', async () => {
    // A. Timeout en webhook + reconciliación exitosa
    const resRec = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Invitado Rec',
          email: 'inv-rec@example.com',
          phone: '+50370005555',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
        legalAcceptances: [
          { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
          { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
        ],
      });
    expect(resRec.status).toBe(201);
    const recOrderId = resRec.body.data.orderId;
    const attRec = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: resRec.body.data.attemptId });
    const tokRec = attRec.paymentIntentToken!;

    tokenBehavior.set(tokRec, { type: 'TIMEOUT' });
    const whTimeout = await request(app.getHttpServer())
      .post('/api/v1/payments/cubo/webhook')
      .send({
        identifier: tokRec,
        status: 'SUCCEEDED',
        referenceId: `ref_rec_${tokRec}`,
        amount: 2500,
        processedAt: new Date().toISOString(),
      });
    expect(whTimeout.status).toBe(200);
    expect(whTimeout.body.data.verification.outcome).toBe(
      'PENDING_RECONCILIATION',
    );

    // Cubo se recupera y responde SUCCEEDED -> conciliación aplica todo
    tokenBehavior.set(tokRec, {
      type: 'SUCCEEDED',
      amountCents: 2500,
      referenceId: `ref_rec_${tokRec}`,
    });
    const batch = await reconciliationService.runReconciliationBatch();
    expect(batch.confirmedCount).toBeGreaterThanOrEqual(1);

    const payRecAfter = await dataSource
      .getRepository(Payment)
      .findOneByOrFail({ orderId: recOrderId });
    expect(payRecAfter.status).toBe(PaymentStatus.APPROVED);

    // B. Fallo de BD (outbox) durante confirmación -> rollback íntegro
    const resRb = await request(app.getHttpServer())
      .post('/api/v1/orders/checkout')
      .set('Idempotency-Key', crypto.randomUUID())
      .send({
        source: CheckoutSource.BUY_NOW,
        items: [{ variantId: variant.id, quantity: 1 }],
        contact: {
          fullName: 'Invitado Rollback',
          email: 'inv-rb@example.com',
          phone: '+50370006666',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: branch.id,
        },
        paymentMethod: PaymentMethod.CUBO,
        legalAcceptances: [
          { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
          { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
        ],
      });
    const rbOrderId = resRb.body.data.orderId;
    const attRb = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ id: resRb.body.data.attemptId });
    const invBeforeRb = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });

    const enqueueSpy = jest
      .spyOn(outboxService, 'enqueue')
      .mockRejectedValueOnce(new Error('Simulated DB Outbox Failure'));

    await expect(
      confirmationService.confirmAuthorizedPayment({
        normalized: {
          normalizedStatus: 'APPROVED',
          providerStatus: 'SUCCEEDED',
          paymentIntentToken: attRb.paymentIntentToken!,
          referenceId: `ref_rb_${attRb.id}`,
          authorizationCode: 'AUTH_RB',
          amountCents: 2500,
          currency: 'USD',
          processedAt: new Date(),
          contractValidated: true,
        },
      }),
    ).rejects.toThrow('Simulated DB Outbox Failure');

    enqueueSpy.mockRestore();

    const payRbAfter = await dataSource
      .getRepository(Payment)
      .findOneByOrFail({ orderId: rbOrderId });
    expect(payRbAfter.status).toBe(PaymentStatus.PENDING);

    const invAfterRb = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });
    expect(Number(invAfterRb.stock)).toBe(Number(invBeforeRb.stock));
  });

  it('5. Concurrencia simultánea (Promise.all): checkout idempotente y webhook SUCCEEDED paralelo', async () => {
    const sharedKey = crypto.randomUUID();
    const checkoutPayload = {
      source: CheckoutSource.BUY_NOW,
      items: [{ variantId: variant.id, quantity: 1 }],
      contact: {
        fullName: 'Invitado Concurrencia',
        email: 'inv-conc@example.com',
        phone: '+50370007777',
      },
      delivery: {
        deliveryType: DeliveryType.STORE_PICKUP,
        branchId: branch.id,
      },
      paymentMethod: PaymentMethod.CUBO,
      legalAcceptances: [
        { type: 'TERMS', versionId: 'terms-v1-test', accepted: true },
        { type: 'PRIVACY', versionId: 'privacy-v1-test', accepted: true },
      ],
    };

    const checkoutResponses = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/orders/checkout')
        .set('Idempotency-Key', sharedKey)
        .send(checkoutPayload),
      request(app.getHttpServer())
        .post('/api/v1/orders/checkout')
        .set('Idempotency-Key', sharedKey)
        .send(checkoutPayload),
    ]);

    const okResponses = checkoutResponses.filter((r) => r.status === 201 || r.status === 200);
    expect(okResponses.length).toBeGreaterThanOrEqual(1);
    const concOrderId = okResponses[0].body.data.orderId;
    const concAtt = await dataSource
      .getRepository(PaymentAttempt)
      .findOneByOrFail({ paymentId: (await dataSource.getRepository(Payment).findOneByOrFail({ orderId: concOrderId })).id });

    const invBeforeConc = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });

    tokenBehavior.set(concAtt.paymentIntentToken!, {
      type: 'SUCCEEDED',
      amountCents: 2500,
      referenceId: `ref_conc_${concAtt.id}`,
    });

    const whPayload = {
      identifier: concAtt.paymentIntentToken!,
      status: 'SUCCEEDED',
      referenceId: `ref_conc_${concAtt.id}`,
      amount: 2500,
      processedAt: new Date().toISOString(),
    };

    await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments/cubo/webhook')
        .send(whPayload),
      request(app.getHttpServer())
        .post('/api/v1/payments/cubo/webhook')
        .send(whPayload),
    ]);

    const invAfterConc = await dataSource
      .getRepository(Inventory)
      .findOneByOrFail({ id: inventory.id });
    expect(Number(invAfterConc.stock)).toBe(Number(invBeforeConc.stock) - 1);

    const activeResAfter = await dataSource
      .getRepository(InventoryReservation)
      .find({ where: { orderId: concOrderId } });
    expect(activeResAfter.every((r) => r.status === ReservationStatus.CONSUMED)).toBe(true);
  });
});
