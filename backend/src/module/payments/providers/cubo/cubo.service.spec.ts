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
