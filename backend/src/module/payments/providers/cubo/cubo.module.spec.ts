import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { cuboConfig, validateCuboEnvConfig } from '../../../../config/cubo.config';
import { Order } from '../../../orders/entities/order.entity';
import { CuboProviderService } from '../../cubo-provider.service';
import { PaymentAttempt, PaymentAttemptStatus } from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { PaymentReceipt } from '../../entities/payment-receipt.entity';
import { Payment } from '../../entities/payment.entity';
import {
  PAYMENT_COMPLETION_PORT,
  PaymentCompletionPort,
} from '../../interfaces/payment-completion.interface';
import { PaymentCompletionDispatcher, PaymentsModule } from '../../payments.module';
import { createCocoaOrderBundle } from './__testing__/cocoa-order.factory';
import {
  CUBO_LINK_RESPONSES,
  CUBO_QUERY_RESPONSES,
  CUBO_WEBHOOK_FIXTURES,
} from './__testing__/cubo-provider.fixtures';
import { CLOCK_PORT, MockClock } from './__testing__/mock-clock';
import { MockCuboHttpClient } from './__testing__/mock-cubo-http-client';
import { CUBO_HTTP_CLIENT } from './cubo-http-client.interface';
import { CuboModule } from './cubo.module';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import { CUBO_PAYMENT_PROVIDER } from './cubo-payment-provider.interface';
import { CuboTransactionNormalizer } from './cubo-transaction-normalizer';
import { CuboService } from './cubo.service';

describe('BE-CUBO-10: Integración Modular CuboModule / PaymentsModule y Base de Pruebas', () => {
  it('resuelve todas las dependencias de CuboModule y PaymentCompletionPort sin ciclos ni errores de inyección', async () => {
    const prevEnv = {
      ECOMMERCE_CUBO_ENABLED: process.env.ECOMMERCE_CUBO_ENABLED,
      CUBO_API_URL: process.env.CUBO_API_URL,
      CUBO_API_KEY: process.env.CUBO_API_KEY,
      CUBO_RETURN_URL: process.env.CUBO_RETURN_URL,
    };
    process.env.ECOMMERCE_CUBO_ENABLED = 'true';
    process.env.CUBO_API_URL = 'https://sandbox.cubopago.com';
    process.env.CUBO_API_KEY = 'cubo_sandbox_module_test_key';
    process.env.CUBO_RETURN_URL = 'https://cocoa.example.com/checkout/resultado';

    const mockHttpClient = new MockCuboHttpClient();
    const mockClock = new MockClock('2026-12-15T16:00:00.000Z');
    const mockTxManager = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const mockAttemptRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => ({ ...d })),
      save: jest.fn((d) => Promise.resolve(d)),
      manager: {
        transaction: jest.fn((cb) => cb(mockTxManager)),
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              cubo: {
                enabled: true,
                apiUrl: 'https://sandbox.cubopago.com',
                apiKey: 'cubo_sandbox_module_test_key',
                returnUrl: 'https://cocoa.example.com/checkout/resultado',
                timeoutMs: 8000,
              },
            }),
          ],
        }),
        CuboModule,
      ],
      providers: [
        PaymentCompletionDispatcher,
        {
          provide: PAYMENT_COMPLETION_PORT,
          useExisting: PaymentCompletionDispatcher,
        },
      ],
    })
      .overrideProvider(DataSource)
      .useValue({})
      .overrideProvider(getRepositoryToken(Order))
      .useValue({})
      .overrideProvider(getRepositoryToken(Payment))
      .useValue({})
      .overrideProvider(getRepositoryToken(PaymentAttempt))
      .useValue(mockAttemptRepo)
      .overrideProvider(getRepositoryToken(PaymentEvent))
      .useValue({})
      .overrideProvider(getRepositoryToken(PaymentReceipt))
      .useValue({})
      .overrideProvider(CUBO_HTTP_CLIENT)
      .useValue(mockHttpClient)
      .overrideProvider(CLOCK_PORT)
      .useValue(mockClock)
      .compile();

    const cuboService = moduleRef.get(CuboService);
    const provider = moduleRef.get(CUBO_PAYMENT_PROVIDER);
    const builder = moduleRef.get(CuboPaymentPayloadBuilder);
    const normalizer = moduleRef.get(CuboTransactionNormalizer);
    const providerSvc = moduleRef.get(CuboProviderService);
    const completionPort = moduleRef.get<PaymentCompletionPort>(
      PAYMENT_COMPLETION_PORT,
    );
    const dispatcher = moduleRef.get(PaymentCompletionDispatcher);

    expect(cuboService).toBeDefined();
    expect(provider).toBeDefined();
    expect(builder).toBeDefined();
    expect(normalizer).toBeDefined();
    expect(providerSvc).toBeDefined();
    expect(completionPort).toBeDefined();

    // Verifica flujo completo usando __testing__ factory + MockCuboHttpClient + MockClock + fixtures
    const bundle = createCocoaOrderBundle();
    mockHttpClient.enqueueJson(201, CUBO_LINK_RESPONSES.valid);

    const linkResult = await cuboService.generateOneUseLink({
      order: bundle.order,
      payment: bundle.payment,
      contact: bundle.contact,
      items: bundle.items,
    });

    expect(linkResult.status).toBe(PaymentAttemptStatus.ACTIVE);
    expect(mockHttpClient.requests).toHaveLength(1);
    expect(mockClock.now().toISOString()).toBe('2026-12-15T16:00:00.000Z');
    expect(CUBO_QUERY_RESPONSES.succeeded.status).toBe('SUCCEEDED');
    expect(CUBO_WEBHOOK_FIXTURES.succeeded.status).toBe('SUCCEEDED');

    const receivedEvents: any[] = [];
    dispatcher.registerHandler({
      onPaymentCompleted: async (evt) => {
        receivedEvents.push(evt);
      },
    });
    await completionPort.onPaymentCompleted({
      orderId: bundle.order.id,
      paymentId: bundle.payment.id,
      attemptId: linkResult.attemptId,
      status: 'APPROVED',
    });
    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0].status).toBe('APPROVED');

    await moduleRef.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('carga y valida cubo.config.ts por entorno (test, staging, production) con variables ficticias', () => {
    expect(() =>
      validateCuboEnvConfig({
        NODE_ENV: 'test',
        ECOMMERCE_CUBO_ENABLED: 'true',
        CUBO_API_URL: 'http://localhost:4010',
        CUBO_API_KEY: 'cubo_test_fake',
        CUBO_RETURN_URL: 'http://localhost:5173/checkout/resultado',
        CUBO_TIMEOUT_MS: '5000',
      }),
    ).not.toThrow();

    expect(() =>
      validateCuboEnvConfig({
        NODE_ENV: 'staging',
        ECOMMERCE_CUBO_ENABLED: 'true',
        CUBO_API_URL: 'https://sandbox.cubopago.com',
        CUBO_API_KEY: 'cubo_sandbox_fake',
        CUBO_RETURN_URL: 'https://staging.cocoa.example.com/checkout/resultado',
      }),
    ).not.toThrow();

    expect(() =>
      validateCuboEnvConfig({
        NODE_ENV: 'production',
        ECOMMERCE_CUBO_ENABLED: 'true',
        CUBO_API_URL: 'http://api.cubopago.com',
        CUBO_API_KEY: 'cubo_live_fake',
        CUBO_RETURN_URL: 'https://cocoa.example.com/checkout/resultado',
      }),
    ).toThrow();

    expect(cuboConfig).toBeDefined();
    expect(PaymentsModule).toBeDefined();
    expect(Order).toBeDefined();
  });
});
