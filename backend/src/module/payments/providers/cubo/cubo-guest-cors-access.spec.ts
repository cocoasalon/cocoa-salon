import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { buildCorsOptions } from '../../../../config/cors.config';
import { hashGuestToken } from '../../../../common/utils/security.util';
import { OptionalCustomerJwtAuthGuard } from '../../../customers/guards/optional-customer-jwt-auth.guard';
import { Order } from '../../../orders/entities/order.entity';
import { OrderStatus } from '../../../orders/enums/order-status.enum';
import { Payment } from '../../entities/payment.entity';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';
import { CuboPaymentsController } from './cubo-payments.controller';
import { CuboRetryService } from './cubo-retry.service';
import { CuboStatusService } from './cubo-status.service';
import { CuboService } from './cubo.service';
import { CuboLogSanitizer } from './cubo-log-sanitizer';

describe('BE-02: CORS X-Guest-Access-Token y control anti-IDOR para invitados Cubo', () => {
  const guestOrderId = '11111111-1111-4111-8111-111111111111';
  const otherGuestOrderId = '22222222-2222-4222-8222-222222222222';
  const registeredOrderId = '33333333-3333-4333-8333-333333333333';

  const guestTokenA = 'guest-secret-token-order-a';
  const guestTokenB = 'guest-secret-token-order-b';

  const ordersMap: Record<string, Partial<Order>> = {
    [guestOrderId]: {
      id: guestOrderId,
      orderNumber: 'GST11111',
      customerId: null,
      guestOrderAccessTokenHash: hashGuestToken(guestTokenA),
      totalAmount: '50.00',
      status: OrderStatus.NEW,
      customerName: 'Invitado A',
      customerEmail: 'invitadoa@cocoa.com',
      customerPhone: '+50370000001',
    },
    [otherGuestOrderId]: {
      id: otherGuestOrderId,
      orderNumber: 'GST22222',
      customerId: null,
      guestOrderAccessTokenHash: hashGuestToken(guestTokenB),
      totalAmount: '75.00',
      status: OrderStatus.NEW,
      customerName: 'Invitado B',
      customerEmail: 'invitadob@cocoa.com',
      customerPhone: '+50370000002',
    },
    [registeredOrderId]: {
      id: registeredOrderId,
      orderNumber: 'REG33333',
      customerId: '99999999-9999-4999-8999-999999999999',
      guestOrderAccessTokenHash: null,
      totalAmount: '90.00',
      status: OrderStatus.NEW,
    },
  };

  let app: INestApplication;
  let retryMockService: { generateOneUseLink: jest.Mock };

  beforeAll(async () => {
    retryMockService = {
      generateOneUseLink: jest.fn().mockResolvedValue({
        attemptId: '44444444-4444-4444-8444-444444444444',
        redirectUrl: 'https://checkout.cubopago.com/pay/tok_retry_ok',
        paymentIntentToken: 'tok_retry_ok',
        expiresAt: null,
      }),
    };

    const paymentMock: Partial<Payment> = {
      id: '55555555-5555-4555-8555-555555555555',
      orderId: guestOrderId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.PENDING,
      amount: '50.00',
      currency: 'USD',
    };

    const attemptMock: Partial<PaymentAttempt> = {
      id: '66666666-6666-4666-8666-666666666666',
      paymentId: paymentMock.id,
      status: PaymentAttemptStatus.REJECTED,
      redirectUrl: 'https://checkout.cubopago.com/pay/tok_old',
    };

    const txMock = {
      createQueryBuilder: jest.fn((entity: any) => {
        let targetId = guestOrderId;
        const qb: any = {
          setLock: jest.fn(() => qb),
          where: jest.fn((_sql: string, params: any) => {
            targetId = params?.id || params?.orderId || guestOrderId;
            return qb;
          }),
          andWhere: jest.fn(() => qb),
          orderBy: jest.fn(() => qb),
          getMany: jest.fn(async () => {
            if (entity === PaymentAttempt) return [attemptMock];
            return [
              {
                id: 'res-1',
                orderId: guestOrderId,
                status: 'ACTIVE',
                quantity: 1,
                expiresAt: new Date(Date.now() + 60 * 60 * 1000),
              },
            ];
          }),
          getOne: jest.fn(async () => {
            if (entity === Order) return ordersMap[targetId] || null;
            if (entity === Payment) return paymentMock;
            if (entity === PaymentAttempt) return attemptMock;
            return null;
          }),
        };
        return qb;
      }),
      find: jest.fn(async (entity: any) => {
        if (entity === PaymentAttempt) return [attemptMock];
        return [
          {
            id: 'item-1',
            quantity: 1,
            unitPrice: '50.00',
            product: { commercialName: 'Producto' },
          },
        ];
      }),
      create: jest.fn((_e: any, data: any) => ({
        id: '77777777-7777-4777-8777-777777777777',
        ...data,
      })),
      save: jest.fn(async (_e: any, data: any) => data),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [CuboPaymentsController],
      providers: [
        CuboStatusService,
        CuboRetryService,
        {
          provide: getRepositoryToken(Order),
          useValue: {
            findOne: jest.fn(async ({ where }: any) => ordersMap[where.id] || null),
          },
        },
        {
          provide: getRepositoryToken(Payment),
          useValue: {
            findOne: jest.fn().mockResolvedValue(paymentMock),
          },
        },
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: {
            findOne: jest.fn().mockResolvedValue(attemptMock),
          },
        },
        {
          provide: DataSource,
          useValue: {
            transaction: jest.fn(async (cb: any) => cb(txMock)),
          },
        },
        {
          provide: CuboService,
          useValue: retryMockService,
        },
      ],
    })
      .overrideGuard(OptionalCustomerJwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.enableCors(buildCorsOptions());
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('1. Preflight CORS (OPTIONS) con X-Guest-Access-Token', () => {
    it.each([
      `/api/v1/payments/cubo/status/${guestOrderId}`,
      `/api/v1/payments/cubo/retry/${guestOrderId}`,
    ])(
      'permite preflight OPTIONS con X-Guest-Access-Token en %s desde origen autorizado',
      async (path) => {
        const res = await request(app.getHttpServer())
          .options(path)
          .set('Origin', 'https://cocoa-salon-2.onrender.com')
          .set('Access-Control-Request-Method', path.includes('retry') ? 'POST' : 'GET')
          .set('Access-Control-Request-Headers', 'x-guest-access-token,authorization');

        expect([200, 204]).toContain(res.status);
        expect(res.headers['access-control-allow-origin']).toBe(
          'https://cocoa-salon-2.onrender.com',
        );
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(
          String(res.headers['access-control-allow-headers'] || '').toLowerCase(),
        ).toContain('x-guest-access-token');
      },
    );

    it('mantiene bloqueado origen no autorizado en CORS', async () => {
      const res = await request(app.getHttpServer())
        .options(`/api/v1/payments/cubo/status/${guestOrderId}`)
        .set('Origin', 'https://evil-attacker.example.com')
        .set('Access-Control-Request-Method', 'GET')
        .set('Access-Control-Request-Headers', 'x-guest-access-token');

      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('2. Acceso invitado válido en status y retry', () => {
    it('GET /payments/cubo/status/:orderId permite acceso invitado con X-Guest-Access-Token válido sin JWT', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/payments/cubo/status/${guestOrderId}`)
        .set('X-Guest-Access-Token', guestTokenA);

      expect(res.status).toBe(200);
      expect(res.body.orderId).toBe(guestOrderId);
      expect(res.body.orderNumber).toBe('GST11111');
      expect(res.body.paymentMethod).toBe('CUBO');
    });

    it('POST /payments/cubo/retry/:orderId permite reintento invitado con x-guest-access-token válido sin JWT', async () => {
      const res = await request(app.getHttpServer())
        .post(`/api/v1/payments/cubo/retry/${guestOrderId}`)
        .set('x-guest-access-token', guestTokenA);

      expect(res.status).toBe(201);
      expect(res.body.orderId).toBe(guestOrderId);
      expect(res.body.paymentUrl).toContain('https://checkout.cubopago.com/');
    });
  });

  describe('3. Controles anti-IDOR y sanitización de token en logs', () => {
    it('rechaza petición sin JWT ni X-Guest-Access-Token (403)', async () => {
      const statusRes = await request(app.getHttpServer()).get(
        `/api/v1/payments/cubo/status/${guestOrderId}`,
      );
      expect(statusRes.status).toBe(403);
      expect(statusRes.body.code).toBe('PAYMENT_STATUS_FORBIDDEN');

      const retryRes = await request(app.getHttpServer()).post(
        `/api/v1/payments/cubo/retry/${guestOrderId}`,
      );
      expect(retryRes.status).toBe(403);
      expect(retryRes.body.code).toBe('PAYMENT_STATUS_FORBIDDEN');
    });

    it('rechaza token inválido/manipulado sin exponer metadatos del pedido ni el token', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/payments/cubo/status/${guestOrderId}`)
        .set('X-Guest-Access-Token', 'tampered-token-xyz');

      expect(res.status).toBe(403);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('GST11111');
      expect(serialized).not.toContain('tampered-token-xyz');
    });

    it('bloquea IDOR: token válido de orden A usado sobre orden B (status y retry)', async () => {
      const statusRes = await request(app.getHttpServer())
        .get(`/api/v1/payments/cubo/status/${otherGuestOrderId}`)
        .set('X-Guest-Access-Token', guestTokenA);

      expect(statusRes.status).toBe(403);
      expect(JSON.stringify(statusRes.body)).not.toContain('GST22222');

      const retryRes = await request(app.getHttpServer())
        .post(`/api/v1/payments/cubo/retry/${otherGuestOrderId}`)
        .set('X-Guest-Access-Token', guestTokenA);

      expect(retryRes.status).toBe(403);
      expect(JSON.stringify(retryRes.body)).not.toContain('GST22222');
    });

    it('bloquea token de invitado sobre orden de usuario registrado', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/payments/cubo/status/${registeredOrderId}`)
        .set('X-Guest-Access-Token', guestTokenA);

      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain('REG33333');
    });

    it('sanitizador de logs redacta X-Guest-Access-Token', () => {
      const sanitized = CuboLogSanitizer.sanitizeHeaders({
        'X-Guest-Access-Token': guestTokenA,
      });
      expect(JSON.stringify(sanitized)).not.toContain(guestTokenA);
      expect(sanitized['X-Guest-Access-Token']).toBe('[REDACTED]');
    });
  });
});
