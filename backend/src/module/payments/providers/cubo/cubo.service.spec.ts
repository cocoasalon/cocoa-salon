import { BadGatewayException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CuboProviderService } from '../../cubo-provider.service';
import { PaymentAttemptStatus } from '../../entities/payment-attempt.entity';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import {
  CuboPaymentProvider,
  CuboProviderError,
} from './cubo-payment-provider.interface';
import { CuboService } from './cubo.service';

describe('BE-CUBO-08: CuboService (One-Use Link Generation)', () => {
  let service: CuboService;
  let mockAttemptRepo: any;
  let mockTxManager: any;
  let mockDataSource: any;
  let mockCuboProvider: jest.Mocked<CuboPaymentProvider>;

  const baseInput = () => ({
    order: {
      id: '00000000-0000-4000-8000-000000000101',
      orderNumber: 'A7K29P4Q',
      totalAmount: '40.51',
    },
    payment: {
      id: '00000000-0000-4000-8000-000000000201',
      amount: '40.51',
      currency: 'USD',
    },
    contact: {
      fullName: 'Ana López',
      email: 'ana@example.com',
      phone: '71234567',
    },
    items: [{ name: 'Tratamiento', quantity: 1, unitPrice: '40.51' }],
    correlationId: 'corr-link-1',
  });

  beforeEach(() => {
    mockAttemptRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data) => ({ ...data })),
      save: jest.fn((data) => Promise.resolve(data)),
    };

    mockTxManager = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockDataSource = {
      transaction: jest.fn((cb) => cb(mockTxManager)),
    };

    const configService = new ConfigService({
      cubo: {
        enabled: true,
        apiUrl: 'https://sandbox.cubopago.com',
        apiKey: 'cubo_sandbox_secret_key',
        returnUrl: 'https://cocoa.example.com/checkout/resultado',
        timeoutMs: 8000,
      },
    });
    const providerService = new CuboProviderService(configService);
    const payloadBuilder = new CuboPaymentPayloadBuilder();

    mockCuboProvider = {
      createTransaction: jest.fn(),
      createOneUseLink: jest.fn().mockResolvedValue({
        paymentIntentToken: 'pi_cubo_one_use_001',
        amount: '40.51',
        currency: { iso: 'USD', symbol: '$', name: 'US Dollar' },
        cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_cubo_one_use_001',
      }),
      getTransaction: jest.fn(),
    };

    service = new CuboService(
      mockAttemptRepo,
      mockDataSource,
      providerService,
      payloadBuilder,
      mockCuboProvider,
    );
  });

  it('crea PaymentAttempt PENDING antes de red, llama createOneUseLink fuera de transacción, valida respuesta y actualiza a ACTIVE', async () => {
    const result = await service.generateOneUseLink(baseInput());

    // 1. Pre-red: save() ocurrió antes de createOneUseLink y SIN abrir transaction()
    expect(mockAttemptRepo.save).toHaveBeenCalledTimes(1);
    const savedArg = mockAttemptRepo.save.mock.calls[0][0];
    expect(savedArg.status).toBe(PaymentAttemptStatus.PENDING);
    expect(savedArg.expectedAmountCents).toBe(4051);
    expect(savedArg.currency).toBe('USD');

    // 2. Llamada externa fuera de transacción con x-idempotency-key = attemptId y redirectUri confiable
    expect(mockCuboProvider.createOneUseLink).toHaveBeenCalledTimes(1);
    const [reqPayload, idempKey, corrId] =
      mockCuboProvider.createOneUseLink.mock.calls[0];
    expect(idempKey).toBe(savedArg.id);
    expect(corrId).toBe('corr-link-1');
    expect(reqPayload.redirectUri).toBe(
      'https://cocoa.example.com/checkout/resultado',
    );
    expect(reqPayload.metadata).toEqual({
      orderId: '00000000-0000-4000-8000-000000000101',
      attemptId: savedArg.id,
    });

    // Verificar orden temporal: transaction() solo se abrió POST-RED
    const saveOrder = mockAttemptRepo.save.mock.invocationCallOrder[0];
    const netOrder =
      mockCuboProvider.createOneUseLink.mock.invocationCallOrder[0];
    const txOrder = mockDataSource.transaction.mock.invocationCallOrder[0];
    expect(saveOrder).toBeLessThan(netOrder);
    expect(netOrder).toBeLessThan(txOrder);

    expect(mockTxManager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: savedArg.id },
      {
        status: PaymentAttemptStatus.ACTIVE,
        paymentIntentToken: 'pi_cubo_one_use_001',
        redirectUrl: 'https://checkout.cubopago.com/link/pi_cubo_one_use_001',
      },
    );

    // 3. Retorno exclusivamente público sin secretos
    expect(result).toEqual({
      attemptId: savedArg.id,
      redirectUrl: 'https://checkout.cubopago.com/link/pi_cubo_one_use_001',
      amountCents: 4051,
      currency: 'USD',
      status: PaymentAttemptStatus.ACTIVE,
    });
    expect(JSON.stringify(result)).not.toContain('cubo_sandbox_secret_key');
  });

  it('bloquea inmediatamente con ConflictException si ya existe un intento UNCERTAIN sin llamar a Cubo', async () => {
    mockAttemptRepo.findOne.mockResolvedValueOnce({
      id: 'att-uncertain-1',
      status: PaymentAttemptStatus.UNCERTAIN,
    });

    await expect(service.generateOneUseLink(baseInput())).rejects.toThrow(
      ConflictException,
    );
    expect(mockAttemptRepo.save).not.toHaveBeenCalled();
    expect(mockCuboProvider.createOneUseLink).not.toHaveBeenCalled();
  });

  it('transiciona a REJECTED ante fallo definitivo (400/401) y a UNCERTAIN ante timeout/red/5xx', async () => {
    mockCuboProvider.createOneUseLink.mockRejectedValueOnce(
      new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId: 'corr-400',
        message: 'Bad request',
      }),
    );

    await expect(service.generateOneUseLink(baseInput())).rejects.toThrow(
      BadGatewayException,
    );
    expect(mockTxManager.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: expect.any(String) }),
      { status: PaymentAttemptStatus.REJECTED },
    );

    jest.clearAllMocks();
    mockAttemptRepo.findOne.mockResolvedValue(null);
    mockCuboProvider.createOneUseLink.mockRejectedValueOnce(
      new CuboProviderError({
        code: 'CUBO_TIMEOUT',
        httpStatus: null,
        category: 'uncertain',
        correlationId: 'corr-to',
        message: 'Timeout',
      }),
    );

    await expect(service.generateOneUseLink(baseInput())).rejects.toThrow(
      BadGatewayException,
    );
    expect(mockTxManager.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: expect.any(String) }),
      { status: PaymentAttemptStatus.UNCERTAIN },
    );
  });

  it.each([
    ['respuesta corrupta/parcial', { paymentIntentToken: '' }],
    [
      'cuboRedirectUri de dominio no autorizado',
      {
        paymentIntentToken: 'pi_1',
        amount: '40.51',
        currency: { iso: 'USD' },
        cuboRedirectUri: 'https://evil.example.com/pay',
      },
    ],
    [
      'discrepancia de amount en respuesta',
      {
        paymentIntentToken: 'pi_1',
        amount: '99.99',
        currency: { iso: 'USD' },
        cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_1',
      },
    ],
    [
      'discrepancia de currency.iso en respuesta',
      {
        paymentIntentToken: 'pi_1',
        amount: '40.51',
        currency: { iso: 'EUR' },
        cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_1',
      },
    ],
  ])(
    'marca intento como UNCERTAIN ante %s',
    async (_label, invalidExternalResponse) => {
      mockCuboProvider.createOneUseLink.mockResolvedValueOnce(
        invalidExternalResponse,
      );

      await expect(service.generateOneUseLink(baseInput())).rejects.toThrow(
        BadGatewayException,
      );
      expect(mockTxManager.update).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ id: expect.any(String) }),
        { status: PaymentAttemptStatus.UNCERTAIN },
      );
    },
  );
});

import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { validateCuboReturnUrl } from '../../../../config/cubo.config';
import { CuboHttpClient } from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { normalizeCuboTransaction } from './cubo-transaction-normalizer';
import { CuboWebhookDto } from './dto/cubo-webhook.dto';

describe('BE-CUBO-26: Pruebas unitarias de contratos y lógica financiera (HTTP mockeado)', () => {
  const MOCK_API_KEY = 'test_cubo_key_mock';

  function createIntegratedService(httpClient: jest.Mocked<CuboHttpClient>) {
    const attemptRepo: any = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((data: any) => ({ ...data })),
      save: jest.fn((data: any) => Promise.resolve(data)),
    };
    const txManager: any = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const dataSource: any = {
      transaction: jest.fn((cb: any) => cb(txManager)),
    };
    const configService = new ConfigService({
      cubo: {
        enabled: true,
        apiUrl: 'https://sandbox.cubopago.com',
        apiKey: MOCK_API_KEY,
        returnUrl: 'https://cocoa.example.com/checkout/resultado',
        timeoutMs: 5000,
      },
    });
    const providerService = new CuboProviderService(configService);
    const adapter = new CuboHttpAdapter(providerService, httpClient);
    const payloadBuilder = new CuboPaymentPayloadBuilder();
    const service = new CuboService(
      attemptRepo,
      dataSource,
      providerService,
      payloadBuilder,
      adapter,
    );
    return { service, attemptRepo, txManager, adapter };
  }

  it('1. Envía X-API-KEY y x-idempotency-key exactos, calcula centavos sin error IEEE-754 (2 productos, descuento y envío)', async () => {
    const httpClient: jest.Mocked<CuboHttpClient> = {
      request: jest.fn().mockResolvedValue({
        status: 201,
        ok: true,
        text: async () =>
          JSON.stringify({
            paymentIntentToken: 'tok_test_001',
            amount: '69.67',
            currency: { iso: 'USD', symbol: '$', name: 'US Dollar' },
            cuboRedirectUri: 'https://checkout.cubopago.com/link/tok_test_001',
          }),
      }),
    };

    const { service } = createIntegratedService(httpClient);

    // 19.99 * 3 = 59.97; 5.10 * 2 = 10.20; -4.00 descuento + 3.50 envío = 69.67
    const res = await service.generateOneUseLink({
      order: {
        id: '00000000-0000-4000-8000-000000000301',
        orderNumber: 'ORD26001',
        totalAmount: '69.67',
      },
      payment: {
        id: '00000000-0000-4000-8000-000000000401',
        amount: '69.67',
        currency: 'USD',
      },
      contact: {
        fullName: 'María Test',
        email: 'maria.test@example.com',
        phone: '70001234',
      },
      items: [
        { name: 'Shampoo Cocoa', quantity: 3, unitPrice: '19.99' },
        { name: 'Acondicionador', quantity: 2, unitPrice: '5.10' },
      ],
      globalDiscountTotal: '4.00',
      shippingTotal: '3.50',
      correlationId: 'corr-26-precision',
    });

    expect(httpClient.request).toHaveBeenCalledTimes(1);
    const reqArg = httpClient.request.mock.calls[0][0];
    expect(reqArg.headers['X-API-KEY']).toBe(MOCK_API_KEY);
    expect(reqArg.headers['x-idempotency-key']).toBe(res.attemptId);
    const sentBody = JSON.parse(reqArg.body!);
    expect(Number.isInteger(sentBody.amount)).toBe(true);
    expect(sentBody.amount).toBe(6967);
    expect(res.amountCents).toBe(6967);
    expect(JSON.stringify(res)).not.toContain(MOCK_API_KEY);
  });

  it('2. Rechaza montos inválidos (0, negativo, 3 decimales, discrepancia) y redirectUri fuera de allowlist', async () => {
    const httpClient: jest.Mocked<CuboHttpClient> = { request: jest.fn() };
    const { service } = createIntegratedService(httpClient);

    // Monto 0
    await expect(
      service.generateOneUseLink({
        order: { id: 'o1', orderNumber: 'O1', totalAmount: '0.00' },
        payment: { id: 'p1', amount: '0.00', currency: 'USD' },
        contact: { phone: '70001234' },
        items: [{ name: 'Item', quantity: 1, unitPrice: '0.00' }],
      }),
    ).rejects.toThrow(BadRequestException);

    // Monto negativo
    await expect(
      service.generateOneUseLink({
        order: { id: 'o2', orderNumber: 'O2', totalAmount: '-10.00' },
        payment: { id: 'p2', amount: '-10.00', currency: 'USD' },
        contact: { phone: '70001234' },
        items: [{ name: 'Item', quantity: 1, unitPrice: '-10.00' }],
      }),
    ).rejects.toThrow(BadRequestException);

    // 3 decimales no representables en centavos
    await expect(
      service.generateOneUseLink({
        order: { id: 'o3', orderNumber: 'O3', totalAmount: '10.999' },
        payment: { id: 'p3', amount: '10.999', currency: 'USD' },
        contact: { phone: '70001234' },
        items: [{ name: 'Item', quantity: 1, unitPrice: '10.999' }],
      }),
    ).rejects.toThrow(BadRequestException);

    // Discrepancia entre suma de ítems y payment.amount
    await expect(
      service.generateOneUseLink({
        order: { id: 'o4', orderNumber: 'O4', totalAmount: '25.00' },
        payment: { id: 'p4', amount: '25.00', currency: 'USD' },
        contact: { phone: '70001234' },
        items: [{ name: 'Item', quantity: 1, unitPrice: '20.00' }],
      }),
    ).rejects.toThrow(BadRequestException);

    expect(httpClient.request).not.toHaveBeenCalled();

    // redirectUri fuera de allowlist
    expect(() =>
      validateCuboReturnUrl(
        'https://evil.example.net/callback',
        'production',
        ['cocoa.example.com'],
      ),
    ).toThrow();
  });

  it('3. Timeout en POST invoca cliente HTTP exactamente 1 vez (cero reintentos) y 400/401/429/500 no filtran API key', async () => {
    // Timeout -> exactamente 1 llamada POST
    const timeoutErr: any = new Error(`Timeout con ${MOCK_API_KEY}`);
    timeoutErr.name = 'AbortError';
    const httpTimeout: jest.Mocked<CuboHttpClient> = {
      request: jest.fn().mockRejectedValue(timeoutErr),
    };
    const timeoutCtx = createIntegratedService(httpTimeout);

    let caughtTimeout: unknown;
    try {
      await timeoutCtx.service.generateOneUseLink({
        order: { id: 'o-to', orderNumber: 'OTO', totalAmount: '10.00' },
        payment: { id: 'p-to', amount: '10.00', currency: 'USD' },
        contact: { phone: '70001234' },
        items: [{ name: 'Item', quantity: 1, unitPrice: '10.00' }],
      });
    } catch (e) {
      caughtTimeout = e;
    }

    expect(caughtTimeout).toBeInstanceOf(BadGatewayException);
    expect(httpTimeout.request).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(caughtTimeout)).not.toContain(MOCK_API_KEY);
    expect(timeoutCtx.txManager.update).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { status: PaymentAttemptStatus.UNCERTAIN },
    );

    // 400, 401, 429, 500
    for (const status of [400, 401, 429, 500]) {
      const httpErr: jest.Mocked<CuboHttpClient> = {
        request: jest.fn().mockResolvedValue({
          status,
          ok: false,
          text: async () =>
            JSON.stringify({ error: `Fail ${status} ${MOCK_API_KEY}` }),
        }),
      };
      const ctx = createIntegratedService(httpErr);
      let caught: unknown;
      try {
        await ctx.service.generateOneUseLink({
          order: { id: `o-${status}`, orderNumber: `O${status}`, totalAmount: '10.00' },
          payment: { id: `p-${status}`, amount: '10.00', currency: 'USD' },
          contact: { phone: '70001234' },
          items: [{ name: 'Item', quantity: 1, unitPrice: '10.00' }],
        });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(BadGatewayException);
      expect(httpErr.request).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(caught)).not.toContain(MOCK_API_KEY);
    }
  });

  it('4. Valida CuboWebhookDto (status, amount, processedAt, metadata ausente, referenceId) y CuboTransactionNormalizer conservador', async () => {
    // Status desconocidos rechazados
    for (const badStatus of ['PENDING', 'CANCELED', 'AUTHORIZED']) {
      const dto = plainToInstance(CuboWebhookDto, {
        identifier: 'tok_test_001',
        status: badStatus,
        referenceId: 'ref_001',
        processedAt: '2026-12-15T18:00:00.000Z',
        amount: 5000,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    }

    // Amount decimal / 0 / negativo y fecha no ISO 8601 rechazados
    for (const badAmount of [12.5, 0, -100]) {
      const dto = plainToInstance(CuboWebhookDto, {
        identifier: 'tok_test_001',
        status: 'REJECTED',
        processedAt: 'not-an-iso-date',
        amount: badAmount,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThanOrEqual(2);
    }

    // SUCCEEDED sin referenceId rechazado
    const missingRefDto = plainToInstance(CuboWebhookDto, {
      identifier: 'tok_test_001',
      status: 'SUCCEEDED',
      processedAt: '2026-12-15T18:00:00.000Z',
      amount: 5000,
    });
    expect((await validate(missingRefDto)).length).toBeGreaterThan(0);

    // Metadata ausente aceptada cuando el resto es válido
    const validNoMetaDto = plainToInstance(CuboWebhookDto, {
      identifier: 'tok_test_001',
      status: 'SUCCEEDED',
      referenceId: 'ref_valid_001',
      processedAt: '2026-12-15T18:00:00.000Z',
      amount: 5000,
    });
    expect(await validate(validNoMetaDto)).toHaveLength(0);

    // Normalizador: SUCCEEDED / REJECTED / estado ambiguo conservador
    const approved = normalizeCuboTransaction(
      {
        status: 'SUCCEEDED',
        paymentIntentToken: 'tok_test_001',
        referenceId: 'ref_001',
        authorizationCode: 'AUTH_001',
        amount: 5000,
        currency: { iso: 'USD' },
        processedAt: '2026-12-15T18:00:00.000Z',
      },
      { paymentIntentToken: 'tok_test_001', expectedAmountCents: 5000 },
    );
    expect(approved.normalizedStatus).toBe('APPROVED');
    expect(approved.contractValidated).toBe(true);
    expect(approved.referenceId).toBe('ref_001');
    expect(approved.authorizationCode).toBe('AUTH_001');

    const rejected = normalizeCuboTransaction(
      {
        status: 'REJECTED',
        paymentIntentToken: 'tok_test_001',
        amount: 5000,
        currency: 'USD',
      },
      { paymentIntentToken: 'tok_test_001', expectedAmountCents: 5000 },
    );
    expect(rejected.normalizedStatus).toBe('REJECTED');

    const unknown = normalizeCuboTransaction(
      {
        status: 'ON_HOLD_UNKNOWN',
        paymentIntentToken: 'tok_test_001',
        amount: 5000,
        currency: 'USD',
      },
      { paymentIntentToken: 'tok_test_001', expectedAmountCents: 5000 },
    );
    expect(unknown.normalizedStatus).toBe('PENDING');
    expect(unknown.contractValidated).toBe(false);
  });
});
