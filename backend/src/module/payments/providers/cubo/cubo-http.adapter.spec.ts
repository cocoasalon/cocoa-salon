import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CuboProviderService } from '../../cubo-provider.service';
import { CuboHttpClient } from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { CuboProviderError } from './cubo-payment-provider.interface';

const VALID_IDEMPOTENCY_KEY = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';
const FAKE_API_KEY = 'cubo_sandbox_secret_never_leak';

function createAdapter(
  httpClient: CuboHttpClient,
  overrides: Record<string, unknown> = {},
) {
  const configService = new ConfigService({
    cubo: {
      enabled: true,
      apiUrl: 'https://sandbox.cubopago.com',
      apiKey: FAKE_API_KEY,
      returnUrl: 'https://cocoa.example.com/checkout/resultado',
      timeoutMs: 2500,
      ...overrides,
    },
  });
  const providerService = new CuboProviderService(configService);
  return new CuboHttpAdapter(providerService, httpClient);
}

describe('BE-CUBO-03: CuboHttpAdapter', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('envía POST /api/v2/transactions (201) con Content-Type, X-API-KEY, x-idempotency-key, redirect: error y JSON estricto', async () => {
    const requestMock = jest.fn().mockResolvedValue({
      status: 201,
      ok: true,
      text: async () =>
        JSON.stringify({
          id: 'tx_cubo_001',
          status: 'APPROVED',
          amount: 4051,
          currency: 'USD',
        }),
    });

    const adapter = createAdapter({ request: requestMock });
    const result = await adapter.createTransaction(
      {
        amount: 4051,
        currency: 'USD',
        cardIdentifier: 'card_tok_123',
        branchId: 'branch-1',
      },
      VALID_IDEMPOTENCY_KEY,
      'corr-1',
    );

    expect(result).toEqual({
      id: 'tx_cubo_001',
      status: 'APPROVED',
      amount: 4051,
      currency: 'USD',
    });

    expect(requestMock).toHaveBeenCalledTimes(1);
    const call = requestMock.mock.calls[0][0];
    expect(call.url).toBe('https://sandbox.cubopago.com/api/v2/transactions');
    expect(call.method).toBe('POST');
    expect(call.redirect).toBe('error');
    expect(call.headers).toEqual({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-KEY': FAKE_API_KEY,
      'x-idempotency-key': VALID_IDEMPOTENCY_KEY,
    });
    expect(JSON.parse(call.body)).toEqual({
      amount: 4051,
      currency: 'USD',
      cardIdentifier: 'card_tok_123',
      branchId: 'branch-1',
    });
  });

  it('consulta transacción con GET (200) hacia origen autorizado sin body', async () => {
    const requestMock = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({ id: 'tx_cubo_002', status: 'PENDING' }),
    });

    const adapter = createAdapter({ request: requestMock });
    const result = await adapter.getTransaction('tx_cubo_002', 'corr-get-1');

    expect(result).toEqual({ id: 'tx_cubo_002', status: 'PENDING' });
    expect(requestMock).toHaveBeenCalledTimes(1);
    const call = requestMock.mock.calls[0][0];
    expect(call.url).toBe(
      'https://sandbox.cubopago.com/api/v2/transactions/tx_cubo_002',
    );
    expect(call.method).toBe('GET');
    expect(call.redirect).toBe('error');
    expect(call.body).toBeUndefined();
    expect(call.headers['X-API-KEY']).toBe(FAKE_API_KEY);
    expect(call.headers['x-idempotency-key']).toBeUndefined();
  });

  it('no envía X-API-KEY ni llama al cliente HTTP si el origen configurado no es autorizado', async () => {
    const requestMock = jest.fn();
    const adapter = createAdapter(
      { request: requestMock },
      { apiUrl: 'https://evil.example.com' },
    );

    await expect(
      adapter.createTransaction({ amount: 1000 }, VALID_IDEMPOTENCY_KEY, 'corr-2'),
    ).rejects.toMatchObject({
      code: 'CUBO_CONFIG_ERROR',
      category: 'certainFailure',
      correlationId: 'corr-2',
    });

    expect(requestMock).not.toHaveBeenCalled();
  });

  it('bloquea redirecciones HTTP (3xx o TypeError redirect) sin reintentos', async () => {
    const requestMock = jest
      .fn()
      .mockRejectedValue(new TypeError('unexpected redirect'));

    const adapter = createAdapter({ request: requestMock });

    await expect(
      adapter.createTransaction({ amount: 1000 }, VALID_IDEMPOTENCY_KEY, 'corr-3'),
    ).rejects.toMatchObject({
      code: 'CUBO_REDIRECT_BLOCKED',
      category: 'uncertain',
      correlationId: 'corr-3',
    });
    expect(requestMock).toHaveBeenCalledTimes(1);

    const requestMock302 = jest.fn().mockResolvedValue({
      status: 302,
      ok: false,
      text: async () => '',
    });
    const adapter302 = createAdapter({ request: requestMock302 });
    await expect(
      adapter302.createTransaction({ amount: 1000 }, VALID_IDEMPOTENCY_KEY, 'corr-3b'),
    ).rejects.toMatchObject({
      code: 'CUBO_REDIRECT_BLOCKED',
      httpStatus: 302,
      category: 'uncertain',
    });
    expect(requestMock302).toHaveBeenCalledTimes(1);
  });

  it('aborta por timeout con AbortController y ejecuta cero reintentos en POST', async () => {
    jest.useFakeTimers();
    const requestMock = jest.fn(
      (req) =>
        new Promise<any>((_resolve, reject) => {
          req.signal.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );

    const adapter = createAdapter(
      { request: requestMock },
      { timeoutMs: 1200 },
    );

    const promise = adapter.createTransaction(
      { amount: 4000 },
      VALID_IDEMPOTENCY_KEY,
      'corr-timeout',
    );
    const assertion = expect(promise).rejects.toMatchObject({
      code: 'CUBO_TIMEOUT',
      httpStatus: null,
      category: 'uncertain',
      correlationId: 'corr-timeout',
    });

    await jest.advanceTimersByTimeAsync(1200);
    await assertion;
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    [400, 'CUBO_BAD_REQUEST', 'certainFailure'],
    [401, 'CUBO_AUTH_ERROR', 'certainFailure'],
    [403, 'CUBO_AUTH_ERROR', 'certainFailure'],
    [429, 'CUBO_RATE_LIMITED', 'uncertain'],
    [500, 'CUBO_UPSTREAM_ERROR', 'uncertain'],
    [503, 'CUBO_UPSTREAM_ERROR', 'uncertain'],
  ] as const)(
    'clasifica HTTP %i como %s (%s) sin reintentos ni fuga de secretos',
    async (status, expectedCode, expectedCategory) => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const sensitiveCard = '4111111111111111';
      const requestMock = jest.fn().mockResolvedValue({
        status,
        ok: false,
        text: async () =>
          JSON.stringify({
            secret: FAKE_API_KEY,
            pan: sensitiveCard,
            rawProviderTrace: 'internal-sql-trace',
          }),
      });

      const adapter = createAdapter({ request: requestMock });
      let caught: unknown;
      try {
        await adapter.createTransaction(
          { amount: 4001 },
          VALID_IDEMPOTENCY_KEY,
          `corr-${status}`,
        );
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(CuboProviderError);
      const err = caught as CuboProviderError;
      expect(err.code).toBe(expectedCode);
      expect(err.httpStatus).toBe(status);
      expect(err.category).toBe(expectedCategory);
      expect(err.correlationId).toBe(`corr-${status}`);
      expect(requestMock).toHaveBeenCalledTimes(1);

      const serializedErr = JSON.stringify({
        message: err.message,
        stack: err.stack,
        ...err,
      });
      expect(serializedErr).not.toContain(FAKE_API_KEY);
      expect(serializedErr).not.toContain(sensitiveCard);
      expect(serializedErr).not.toContain('internal-sql-trace');

      const allLogs = [...logSpy.mock.calls, ...warnSpy.mock.calls]
        .map((c) => String(c[0]))
        .join(' ');
      expect(allLogs).not.toContain(FAKE_API_KEY);
      expect(allLogs).not.toContain(sensitiveCard);
    },
  );

  it('clasifica error de red y JSON malformado/vacío sin filtrar secretos', async () => {
    const netMock = jest
      .fn()
      .mockRejectedValue(new Error(`ECONNREFUSED X-API-KEY=${FAKE_API_KEY}`));
    const netAdapter = createAdapter({ request: netMock });

    let netErr: any;
    try {
      await netAdapter.createTransaction(
        { amount: 1500 },
        VALID_IDEMPOTENCY_KEY,
        'corr-net',
      );
    } catch (e) {
      netErr = e;
    }
    expect(netErr).toBeInstanceOf(CuboProviderError);
    expect(netErr.code).toBe('CUBO_NETWORK_ERROR');
    expect(netErr.category).toBe('uncertain');
    expect(netErr.message).not.toContain(FAKE_API_KEY);
    expect(netMock).toHaveBeenCalledTimes(1);

    const badJsonMock = jest.fn().mockResolvedValue({
      status: 200,
      ok: true,
      text: async () => `<html>${FAKE_API_KEY}</html>`,
    });
    const badJsonAdapter = createAdapter({ request: badJsonMock });
    let jsonErr: any;
    try {
      await badJsonAdapter.createTransaction(
        { amount: 1500 },
        VALID_IDEMPOTENCY_KEY,
        'corr-json',
      );
    } catch (e) {
      jsonErr = e;
    }
    expect(jsonErr).toBeInstanceOf(CuboProviderError);
    expect(jsonErr.code).toBe('CUBO_INVALID_RESPONSE');
    expect(jsonErr.category).toBe('uncertain');
    expect(jsonErr.message).not.toContain(FAKE_API_KEY);
  });

  it('rechaza payload no serializable (referencia circular) antes de emitir red', async () => {
    const requestMock = jest.fn();
    const adapter = createAdapter({ request: requestMock });
    const circular: any = { amount: 1000 };
    circular.self = circular;

    await expect(
      adapter.createTransaction(circular, VALID_IDEMPOTENCY_KEY, 'corr-circ'),
    ).rejects.toMatchObject({
      code: 'CUBO_BAD_REQUEST',
      category: 'certainFailure',
    });
    expect(requestMock).not.toHaveBeenCalled();
  });
});
