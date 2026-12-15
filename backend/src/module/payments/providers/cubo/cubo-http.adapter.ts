import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  CuboConfig,
  validateCuboApiUrl,
} from '../../../../config/cubo.config';
import { CuboProviderService } from '../../cubo-provider.service';
import { CUBO_HTTP_CLIENT } from './cubo-http-client.interface';
import type {
  CuboHttpClient,
  CuboHttpResponse,
} from './cubo-http-client.interface';
import {
  CuboCreateTransactionRequest,
  CuboErrorCategory,
  CuboPaymentProvider,
  CuboProviderError,
  CuboProviderErrorCode,
  CuboTransactionResponse,
} from './cubo-payment-provider.interface';

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class CuboHttpAdapter implements CuboPaymentProvider {
  private readonly logger = new Logger(CuboHttpAdapter.name);

  constructor(
    private readonly providerService: CuboProviderService,
    @Inject(CUBO_HTTP_CLIENT)
    private readonly httpClient: CuboHttpClient,
  ) {}

  async createTransaction(
    payload: CuboCreateTransactionRequest,
    idempotencyKey: string,
    correlationId: string = randomUUID(),
  ): Promise<CuboTransactionResponse> {
    if (!idempotencyKey || !UUID_V4_REGEX.test(idempotencyKey.trim())) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'x-idempotency-key debe ser un UUID v4 válido.',
      });
    }

    if (!Number.isInteger(payload?.amount) || payload.amount <= 0) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'El monto debe ser un entero positivo en centavos.',
      });
    }

    return this.execute(
      'POST',
      '/api/v2/transactions',
      correlationId,
      payload,
      idempotencyKey.trim(),
    );
  }

  async createOneUseLink(
    payload: Record<string, unknown>,
    idempotencyKey: string,
    correlationId: string = randomUUID(),
  ): Promise<unknown> {
    if (!idempotencyKey || !UUID_V4_REGEX.test(idempotencyKey.trim())) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'x-idempotency-key debe ser un UUID v4 válido.',
      });
    }

    if (
      !payload ||
      typeof payload.amount !== 'number' ||
      !Number.isInteger(payload.amount) ||
      payload.amount <= 0
    ) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'El monto debe ser un entero positivo en centavos.',
      });
    }

    return this.execute(
      'POST',
      '/api/v1/links/one-use',
      correlationId,
      payload,
      idempotencyKey.trim(),
    );
  }

  async getTransaction(
    transactionId: string,
    correlationId: string = randomUUID(),
  ): Promise<CuboTransactionResponse> {
    const cleanId = (transactionId || '').trim();
    if (!cleanId || /[/\\?#\s]/.test(cleanId)) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'transactionId inválido.',
      });
    }

    return this.execute(
      'GET',
      `/api/v2/transactions/${encodeURIComponent(cleanId)}`,
      correlationId,
    );
  }

  async getTransactionByToken(
    paymentIntentToken: string,
    correlationId: string = randomUUID(),
  ): Promise<unknown> {
    const cleanToken = (paymentIntentToken || '').trim();
    if (
      !cleanToken ||
      cleanToken.includes('..') ||
      /[/\\?#\r\n\s]/.test(cleanToken)
    ) {
      throw new CuboProviderError({
        code: 'CUBO_BAD_REQUEST',
        httpStatus: 400,
        category: 'certainFailure',
        correlationId,
        message: 'paymentIntentToken inválido.',
      });
    }

    return this.execute(
      'GET',
      `/api/v2/transactions/${encodeURIComponent(cleanToken)}`,
      correlationId,
    );
  }

  private async execute(
    method: 'GET' | 'POST',
    relativePath: string,
    correlationId: string,
    payload?: unknown,
    idempotencyKey?: string,
  ): Promise<CuboTransactionResponse> {
    const { cfg, targetUrl } = this.resolveAuthorizedTarget(
      relativePath,
      correlationId,
    );

    let serializedBody: string | undefined;
    if (method === 'POST') {
      try {
        serializedBody = JSON.stringify(payload);
      } catch {
        throw new CuboProviderError({
          code: 'CUBO_BAD_REQUEST',
          httpStatus: 400,
          category: 'certainFailure',
          correlationId,
          message: 'El payload de transacción no es serializable a JSON.',
        });
      }
      if (!serializedBody) {
        throw new CuboProviderError({
          code: 'CUBO_BAD_REQUEST',
          httpStatus: 400,
          category: 'certainFailure',
          correlationId,
          message: 'El payload de transacción no es serializable a JSON.',
        });
      }
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-API-KEY': cfg.apiKey,
    };
    if (idempotencyKey) {
      headers['x-idempotency-key'] = idempotencyKey;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
    const startedAt = Date.now();

    let response: CuboHttpResponse;
    try {
      // Sin reintentos automáticos en POST: timeout, red, 429 o 5xx son resultado incierto.
      response = await this.httpClient.request({
        url: targetUrl,
        method,
        headers,
        body: serializedBody,
        signal: controller.signal,
        redirect: 'error',
      });
    } catch (error: any) {
      const durationMs = Date.now() - startedAt;
      const mapped = this.classifyTransportException(error);
      this.logger.warn(
        `cubo_http_error method=${method} path=${relativePath} code=${mapped.code} durationMs=${durationMs} correlationId=${correlationId}`,
      );
      throw new CuboProviderError({
        code: mapped.code,
        httpStatus: null,
        category: 'uncertain',
        correlationId,
        message: mapped.message,
      });
    } finally {
      clearTimeout(timer);
    }

    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `cubo_http_response method=${method} path=${relativePath} status=${response.status} durationMs=${durationMs} correlationId=${correlationId}`,
    );

    if (response.status >= 300 && response.status < 400) {
      throw new CuboProviderError({
        code: 'CUBO_REDIRECT_BLOCKED',
        httpStatus: response.status,
        category: 'uncertain',
        correlationId,
        message: 'Redirección HTTP bloqueada por seguridad.',
      });
    }

    if (!response.ok) {
      throw this.classifyHttpStatus(response.status, correlationId);
    }

    return this.parseJsonResponse(response, correlationId);
  }

  private resolveAuthorizedTarget(
    relativePath: string,
    correlationId: string,
  ): { cfg: CuboConfig; targetUrl: string } {
    let cfg: CuboConfig;
    try {
      cfg = this.providerService.assertReadyForCardCharge();
      const nodeEnv = (process.env.NODE_ENV || 'development')
        .trim()
        .toLowerCase();
      const authorizedOrigin = validateCuboApiUrl(cfg.apiUrl, nodeEnv);
      const resolved = new URL(relativePath, authorizedOrigin);

      if (resolved.origin !== authorizedOrigin) {
        throw new Error('Origin mismatch');
      }

      return { cfg, targetUrl: resolved.toString() };
    } catch {
      throw new CuboProviderError({
        code: 'CUBO_CONFIG_ERROR',
        httpStatus: 503,
        category: 'certainFailure',
        correlationId,
        message: 'Configuración de pasarela Cubo no válida o no disponible.',
      });
    }
  }

  private classifyTransportException(error: any): {
    code: CuboProviderErrorCode;
    message: string;
  } {
    const name = String(error?.name || '');
    const msg = String(error?.message || '');

    if (name === 'AbortError' || /abort|timeout/i.test(msg)) {
      return {
        code: 'CUBO_TIMEOUT',
        message: 'Tiempo de espera agotado al comunicarse con Cubo Pago.',
      };
    }

    if (/redirect/i.test(msg)) {
      return {
        code: 'CUBO_REDIRECT_BLOCKED',
        message: 'Redirección HTTP bloqueada por seguridad.',
      };
    }

    return {
      code: 'CUBO_NETWORK_ERROR',
      message: 'Error de red al comunicarse con Cubo Pago.',
    };
  }

  private classifyHttpStatus(
    status: number,
    correlationId: string,
  ): CuboProviderError {
    let code: CuboProviderErrorCode = 'CUBO_UPSTREAM_ERROR';
    let category: CuboErrorCategory = 'uncertain';
    let message = 'Error del proveedor Cubo Pago.';

    if (status === 400) {
      code = 'CUBO_BAD_REQUEST';
      category = 'certainFailure';
      message = 'Solicitud rechazada por validación en Cubo Pago.';
    } else if (status === 401 || status === 403) {
      code = 'CUBO_AUTH_ERROR';
      category = 'certainFailure';
      message = 'Error de autenticación o autorización con Cubo Pago.';
    } else if (status === 404) {
      code = 'CUBO_NOT_FOUND';
      category = 'uncertain';
      message = 'Transacción aún no localizada en Cubo Pago.';
    } else if (status === 429) {
      code = 'CUBO_RATE_LIMITED';
      category = 'uncertain';
      message = 'Límite de tasa alcanzado en Cubo Pago.';
    } else if (status >= 400 && status < 500) {
      code = 'CUBO_BAD_REQUEST';
      category = 'certainFailure';
      message = 'Solicitud rechazada por Cubo Pago.';
    }

    return new CuboProviderError({
      code,
      httpStatus: status,
      category,
      correlationId,
      message,
    });
  }

  private async parseJsonResponse(
    response: CuboHttpResponse,
    correlationId: string,
  ): Promise<CuboTransactionResponse> {
    let rawText = '';
    try {
      rawText = await response.text();
    } catch {
      throw new CuboProviderError({
        code: 'CUBO_INVALID_RESPONSE',
        httpStatus: response.status,
        category: 'uncertain',
        correlationId,
        message: 'No fue posible leer la respuesta de Cubo Pago.',
      });
    }

    if (!rawText || !rawText.trim()) {
      throw new CuboProviderError({
        code: 'CUBO_INVALID_RESPONSE',
        httpStatus: response.status,
        category: 'uncertain',
        correlationId,
        message: 'Respuesta vacía recibida de Cubo Pago.',
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new CuboProviderError({
        code: 'CUBO_INVALID_RESPONSE',
        httpStatus: response.status,
        category: 'uncertain',
        correlationId,
        message: 'Respuesta JSON malformada de Cubo Pago.',
      });
    }

    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new CuboProviderError({
        code: 'CUBO_INVALID_RESPONSE',
        httpStatus: response.status,
        category: 'uncertain',
        correlationId,
        message: 'Estructura de respuesta JSON inválida de Cubo Pago.',
      });
    }

    return parsed as CuboTransactionResponse;
  }
}
