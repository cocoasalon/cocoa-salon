import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isHostAllowedByCuboAllowlist,
  validateCuboApiUrl,
  validateCuboReturnUrl,
} from '../../../../config/cubo.config';
import { CuboLogSanitizer } from './cubo-log-sanitizer';
import { CuboTelemetryService } from './cubo-telemetry.service';
import { CuboWebhookController } from './cubo-webhook.controller';

describe('BE-CUBO-25: Observabilidad, protección de datos y operación', () => {
  it('1. Sanitiza X-API-KEY, tokens largos, PII y PAN/CVV en logs, objetos y errores HTTP', () => {
    const rawHeaders = {
      'X-API-KEY': 'cubo_live_super_secret_key_999',
      Authorization: 'Bearer jwt_secret_token_123',
      'X-Guest-Access-Token': 'guest_tok_abcdef123456',
      'Content-Type': 'application/json',
    };
    const sanitizedHeaders = CuboLogSanitizer.sanitizeHeaders(rawHeaders);
    expect(sanitizedHeaders['X-API-KEY']).toBe('[REDACTED]');
    expect(sanitizedHeaders.Authorization).toBe('[REDACTED]');
    expect(sanitizedHeaders['X-Guest-Access-Token']).toBe('[REDACTED]');
    expect(sanitizedHeaders['Content-Type']).toBe('application/json');

    const rawPayload = {
      paymentIntentToken: 'tok_cubo_intent_abcdef9876',
      clientEmail: 'cliente.prueba@example.com',
      clientPhone: '+50370001234',
      cardNumber: '4111111111111111',
      cvv: '999',
      amountCents: 2500,
    };
    const sanitizedObj = CuboLogSanitizer.sanitizeObject(rawPayload);
    expect(sanitizedObj.paymentIntentToken).toBe('***9876');
    expect(sanitizedObj.clientEmail).toBe('[PII_REDACTED]');
    expect(sanitizedObj.clientPhone).toBe('[PII_REDACTED]');
    expect(sanitizedObj.cardNumber).toBe('[PCI_REDACTED]');
    expect(sanitizedObj.cvv).toBe('[PCI_REDACTED]');
    expect(sanitizedObj.amountCents).toBe(2500);

    const safeErr = CuboLogSanitizer.buildSafeHttpErrorPayload(
      'CUBO_BAD_GATEWAY',
      'Fallo en x-api-key=secret_123 para cliente@example.com tarjeta 4111111111111111',
      'corr-obs-1',
    );
    expect(safeErr.message).not.toContain('secret_123');
    expect(safeErr.message).not.toContain('cliente@example.com');
    expect(safeErr.message).not.toContain('4111111111111111');
    expect(safeErr.correlationId).toBe('corr-obs-1');
  });

  it('2. Registra métricas de latencia, verificación autoritativa, discrepancias, deduplicación y umbral stale', () => {
    const configService = {
      get: jest.fn((key: string) =>
        key === 'CUBO_STALE_PAYMENT_THRESHOLD_MINUTES' ? '15' : undefined,
      ),
    } as unknown as ConfigService;

    const telemetry = new CuboTelemetryService(configService);
    expect(telemetry.getStaleThresholdMinutes()).toBe(15);

    telemetry.recordLinkGeneration(120, 'corr-1', 'AVAILABLE');
    telemetry.recordAuthoritativeVerification(85, 'SUCCEEDED', 'corr-1');
    telemetry.recordAuthoritativeVerification(210, 'ERROR', 'corr-2');
    telemetry.recordUncertainAttempt('corr-2');
    telemetry.recordAmountMismatch('corr-3');
    telemetry.recordCurrencyMismatch('corr-4');
    telemetry.recordWebhookDeduplicated('corr-5');
    telemetry.recordAlreadyApplied('corr-6');
    telemetry.recordStalePaymentDetected('corr-7', 'ord-stale-1', 42);

    const snapshot = telemetry.getSnapshot();
    expect(snapshot.linkGenerationCount).toBe(1);
    expect(snapshot.linkGenerationLatenciesMs).toEqual([120]);
    expect(snapshot.authoritativeVerificationLatenciesMs).toEqual([85, 210]);
    expect(snapshot.authoritativeVerificationResults.SUCCEEDED).toBe(1);
    expect(snapshot.authoritativeVerificationResults.ERROR).toBe(1);
    expect(snapshot.uncertainAttemptsCount).toBe(1);
    expect(snapshot.amountMismatchCount).toBe(1);
    expect(snapshot.currencyMismatchCount).toBe(1);
    expect(snapshot.webhookDeduplicatedCount).toBe(1);
    expect(snapshot.alreadyAppliedCount).toBe(1);
    expect(snapshot.stalePaymentsDetectedCount).toBe(1);
    expect(snapshot.stalePaymentThresholdMinutes).toBe(15);
  });

  it('3. Rechaza hosts externos no autorizados o redirectUri maliciosos por allowlist', () => {
    expect(() =>
      validateCuboApiUrl('https://evil-attacker.com', 'production'),
    ).toThrow();
    expect(() =>
      validateCuboApiUrl('http://api.cubopago.com', 'production'),
    ).toThrow();
    expect(validateCuboApiUrl('https://api.cubopago.com', 'production')).toBe(
      'https://api.cubopago.com',
    );

    expect(() =>
      validateCuboReturnUrl(
        'https://phishing.example.net/steal',
        'production',
        ['cocoa-salon.com', 'checkout.cocoa-salon.com'],
      ),
    ).toThrow();
    expect(
      validateCuboReturnUrl(
        'https://cocoa-salon.com/checkout/return',
        'production',
        ['cocoa-salon.com'],
      ),
    ).toBe('https://cocoa-salon.com/checkout/return');

    expect(
      isHostAllowedByCuboAllowlist('pay.cubopago.com', [], 'production'),
    ).toBe(true);
    expect(
      isHostAllowedByCuboAllowlist('169.254.169.254', ['cocoa-salon.com'], 'production'),
    ).toBe(false);
  });

  it('4. Rate limit en POST /payments/cubo/webhook responde 429 Too Many Requests con cabecera Retry-After', async () => {
    const prevMax = process.env.CUBO_WEBHOOK_RATE_LIMIT_MAX;
    const prevWin = process.env.CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS;
    process.env.CUBO_WEBHOOK_RATE_LIMIT_MAX = '2';
    process.env.CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS = '60000';

    try {
      const mockWebhookService = {
        handleWebhook: jest.fn().mockResolvedValue({
          received: true,
          duplicate: false,
          eventKey: 'evt-1',
          associated: true,
        }),
      } as any;

      const controller = new CuboWebhookController(mockWebhookService);
      controller.resetRateLimit();

      const headersSet: Record<string, string> = {};
      const mockRes = {
        setHeader: jest.fn((k: string, v: string) => {
          headersSet[k] = v;
        }),
      };
      const mockReq = {
        ip: '203.0.113.10',
        headers: {},
      };
      const payload = {
        identifier: 'tok_obs_1',
        status: 'SUCCEEDED',
        referenceId: 'ref-1',
        amount: 1000,
        processedAt: new Date().toISOString(),
      } as any;

      await controller.receiveWebhook(payload, mockReq, mockRes);
      await controller.receiveWebhook(payload, mockReq, mockRes);

      let caught: unknown = null;
      try {
        await controller.receiveWebhook(payload, mockReq, mockRes);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(HttpException);
      expect((caught as HttpException).getStatus()).toBe(
        HttpStatus.TOO_MANY_REQUESTS,
      );
      expect(Number(headersSet['Retry-After'])).toBeGreaterThanOrEqual(1);
    } finally {
      if (prevMax === undefined) delete process.env.CUBO_WEBHOOK_RATE_LIMIT_MAX;
      else process.env.CUBO_WEBHOOK_RATE_LIMIT_MAX = prevMax;
      if (prevWin === undefined)
        delete process.env.CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS;
      else process.env.CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS = prevWin;
    }
  });
});
