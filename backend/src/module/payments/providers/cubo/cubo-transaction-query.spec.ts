import {
  BadGatewayException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CuboProviderService } from '../../cubo-provider.service';
import { PaymentAttemptStatus } from '../../entities/payment-attempt.entity';
import { PaymentStatus } from '../../enums/payment-status.enum';
import { CuboHttpClient } from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import {
  CuboPaymentProvider,
  CuboProviderError,
} from './cubo-payment-provider.interface';
import { normalizeCuboTransaction } from './cubo-transaction-normalizer';
import { CuboService } from './cubo.service';

describe('BE-CUBO-09: Consulta y Normalización de Transacciones Cubo', () => {
  const FAKE_KEY = 'cubo_sandbox_query_secret';

  const makeConfigService = () =>
    new ConfigService({
      cubo: {
        enabled: true,
        apiUrl: 'https://sandbox.cubopago.com',
        apiKey: FAKE_KEY,
        returnUrl: 'https://cocoa.example.com/checkout/resultado',
        timeoutMs: 5000,
      },
    });

  describe('CuboHttpAdapter.getTransactionByToken', () => {
    it('codifica el token con encodeURIComponent, adjunta X-API-KEY y bloquea path traversal', async () => {
      const requestMock = jest.fn().mockResolvedValue({
        status: 200,
        ok: true,
        text: async () =>
          JSON.stringify({ id: 'ref_1', status: 'SUCCEEDED', amount: '40.51' }),
      });

      const adapter = new CuboHttpAdapter(
        new CuboProviderService(makeConfigService()),
        { request: requestMock } as CuboHttpClient,
      );

      await adapter.getTransactionByToken('tok+with=special', 'corr-q1');

      expect(requestMock).toHaveBeenCalledTimes(1);
      const req = requestMock.mock.calls[0][0];
      expect(req.method).toBe('GET');
      expect(req.url).toBe(
        'https://sandbox.cubopago.com/api/v2/transactions/tok%2Bwith%3Dspecial',
      );
      expect(req.headers['X-API-KEY']).toBe(FAKE_KEY);
      expect(req.redirect).toBe('error');

      await expect(
        adapter.getTransactionByToken('../admin', 'corr-bad'),
      ).rejects.toMatchObject({ code: 'CUBO_BAD_REQUEST' });
      expect(requestMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('normalizeCuboTransaction', () => {
    const expected = {
      paymentIntentToken: 'pi_cubo_001',
      expectedAmountCents: 4051,
      expectedCurrency: 'USD',
    };

    it('mapea SUCCEEDED con evidencia íntegra (referenceId, processedAt, monto y moneda exactos) a APPROVED', () => {
      const normalized = normalizeCuboTransaction(
        {
          status: 'SUCCEEDED',
          paymentIntentToken: 'pi_cubo_001',
          referenceId: 'cubo_ref_999',
          authorizationCode: 'AUTH99',
          amount: '40.51',
          currency: { iso: 'USD' },
          processedAt: '2026-12-15T16:40:00.000Z',
        },
        expected,
      );

      expect(normalized).toEqual({
        normalizedStatus: 'APPROVED',
        providerStatus: 'SUCCEEDED',
        paymentIntentToken: 'pi_cubo_001',
        referenceId: 'cubo_ref_999',
        authorizationCode: 'AUTH99',
        amountCents: 4051,
        currency: 'USD',
        processedAt: new Date('2026-12-15T16:40:00.000Z'),
        contractValidated: true,
      });
    });

    it.each([
      ['monto distinto', { amount: '99.99' }, 'AMOUNT_MISMATCH'],
      ['moneda distinta de USD', { currency: { iso: 'EUR' } }, 'CURRENCY_MISMATCH'],
      ['referenceId ausente', { referenceId: '', id: '' }, 'MISSING_REFERENCE_ID'],
      ['token no coincidente', { paymentIntentToken: 'pi_other' }, 'TOKEN_MISMATCH'],
    ])(
      'bloquea confirmación automática ante %s',
      (_label, patch, expectedReason) => {
        const normalized = normalizeCuboTransaction(
          {
            status: 'SUCCEEDED',
            paymentIntentToken: 'pi_cubo_001',
            referenceId: 'cubo_ref_999',
            amount: '40.51',
            currency: { iso: 'USD' },
            ...patch,
          },
          expected,
        );

        expect(normalized.normalizedStatus).toBe('PENDING');
        expect(normalized.contractValidated).toBe(false);
        expect(normalized.mismatchReason).toBe(expectedReason);
      },
    );

    it('mapea REJECTED a REJECTED y estados intermedios/desconocidos a PENDING', () => {
      expect(
        normalizeCuboTransaction(
          { status: 'REJECTED', paymentIntentToken: 'pi_cubo_001' },
          expected,
        ).normalizedStatus,
      ).toBe('REJECTED');

      for (const st of ['PENDING', 'PROCESSING', 'CREATED', 'CUSTOM_MYSTERY']) {
        expect(
          normalizeCuboTransaction(
            { status: st, paymentIntentToken: 'pi_cubo_001' },
            expected,
          ).normalizedStatus,
        ).toBe('PENDING');
      }
    });

    it('lanza CUBO_INVALID_RESPONSE ante JSON sin status o no-objeto', () => {
      expect(() => normalizeCuboTransaction(null, expected)).toThrow(
        CuboProviderError,
      );
      expect(() => normalizeCuboTransaction({}, expected)).toThrow(
        CuboProviderError,
      );
    });
  });

  describe('CuboService.queryTransactionByToken', () => {
    let service: CuboService;
    let mockAttemptRepo: any;
    let mockTxManager: any;
    let mockProvider: jest.Mocked<CuboPaymentProvider>;

    const persistedAttempt = {
      id: 'att-1',
      paymentId: 'pay-1',
      paymentIntentToken: 'pi_cocoa_001',
      expectedAmountCents: 4051,
      currency: 'USD',
      status: PaymentAttemptStatus.ACTIVE,
      payment: {
        id: 'pay-1',
        orderId: 'ord-1',
        status: PaymentStatus.PENDING,
        order: { id: 'ord-1' },
      },
    };

    beforeEach(() => {
      mockAttemptRepo = {
        findOne: jest.fn().mockResolvedValue(persistedAttempt),
      };
      mockTxManager = {
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      mockProvider = {
        createTransaction: jest.fn(),
        createOneUseLink: jest.fn(),
        getTransaction: jest.fn(),
        getTransactionByToken: jest.fn(),
      };

      service = new CuboService(
        mockAttemptRepo,
        { transaction: jest.fn((cb) => cb(mockTxManager)) } as any,
        new CuboProviderService(makeConfigService()),
        new CuboPaymentPayloadBuilder(),
        mockProvider,
      );
    });

    it('bloquea tokens no asociados a una orden de COCOA sin consultar a Cubo', async () => {
      mockAttemptRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.queryTransactionByToken('pi_ajeno_999'),
      ).rejects.toThrow(NotFoundException);
      expect(mockProvider.getTransactionByToken).not.toHaveBeenCalled();
    });

    it('trata HTTP 404 como consulta no concluyente sin marcar REJECTED', async () => {
      mockProvider.getTransactionByToken!.mockRejectedValueOnce(
        new CuboProviderError({
          code: 'CUBO_NOT_FOUND',
          httpStatus: 404,
          category: 'uncertain',
          correlationId: 'corr-404',
          message: 'Not found',
        }),
      );

      const res = await service.queryTransactionByToken('pi_cocoa_001');
      expect(res.normalizedStatus).toBe('PENDING');
      expect(res.inconclusive).toBe(true);
      expect(mockTxManager.update).not.toHaveBeenCalled();
    });

    it('distingue errores de auth (401/403 -> BadGatewayException) vs transitorios (429/5xx/timeout -> ServiceUnavailableException)', async () => {
      mockProvider.getTransactionByToken!.mockRejectedValueOnce(
        new CuboProviderError({
          code: 'CUBO_AUTH_ERROR',
          httpStatus: 401,
          category: 'certainFailure',
          correlationId: 'corr-401',
          message: 'Unauthorized',
        }),
      );
      await expect(
        service.queryTransactionByToken('pi_cocoa_001'),
      ).rejects.toThrow(BadGatewayException);

      for (const code of [
        'CUBO_RATE_LIMITED',
        'CUBO_UPSTREAM_ERROR',
        'CUBO_TIMEOUT',
      ] as const) {
        mockProvider.getTransactionByToken!.mockRejectedValueOnce(
          new CuboProviderError({
            code,
            httpStatus: code === 'CUBO_TIMEOUT' ? null : 503,
            category: 'uncertain',
            correlationId: `corr-${code}`,
            message: 'Transient',
          }),
        );
        await expect(
          service.queryTransactionByToken('pi_cocoa_001'),
        ).rejects.toThrow(ServiceUnavailableException);
      }
      expect(mockTxManager.update).not.toHaveBeenCalled();
    });

    it('persiste evidencia verificada (referenceId, authorizationCode, confirmedAt) cuando SUCCEEDED es íntegro', async () => {
      mockProvider.getTransactionByToken!.mockResolvedValueOnce({
        status: 'SUCCEEDED',
        paymentIntentToken: 'pi_cocoa_001',
        referenceId: 'cubo_ref_verified',
        authorizationCode: 'AUTH777',
        amount: '40.51',
        currency: { iso: 'USD' },
        processedAt: '2026-12-15T16:45:00.000Z',
      });

      const res = await service.queryTransactionByToken('pi_cocoa_001');
      expect(res.normalizedStatus).toBe('APPROVED');
      expect(res.contractValidated).toBe(true);
      expect(mockTxManager.update).toHaveBeenCalledWith(
        expect.anything(),
        { id: 'att-1' },
        {
          status: PaymentAttemptStatus.SUCCEEDED,
          referenceId: 'cubo_ref_verified',
          authorizationCode: 'AUTH777',
          confirmedAt: new Date('2026-12-15T16:45:00.000Z'),
        },
      );
    });
  });
});
