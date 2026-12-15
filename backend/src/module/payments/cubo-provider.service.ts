import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CUBO_DEFAULT_TIMEOUT_MS,
  CuboConfig,
  maskSecret,
  parseCuboEnabled,
  sanitizeCuboErrorMessage,
  sanitizeCuboHeaders,
  validateCuboApiUrl,
  validateCuboReturnUrl,
  validateCuboTimeoutMs,
} from '../../config/cubo.config';

/**
 * Proveedor de configuración y cabeceras para Cubo Pago API (solo E-commerce).
 * Comportamiento fail-closed: nunca hace fallback a aprobación simulada (simulateSuccess).
 */
@Injectable()
export class CuboProviderService {
  private readonly logger = new Logger(CuboProviderService.name);

  constructor(private readonly configService: ConfigService) {}

  getConfigSnapshot(): CuboConfig {
    const namespaced = this.configService.get<CuboConfig>('cubo');
    if (namespaced) {
      return namespaced;
    }

    const nodeEnv = String(
      this.configService.get<string>('NODE_ENV', 'development'),
    )
      .trim()
      .toLowerCase();
    const rawApiUrl = (
      this.configService.get<string>('CUBO_API_URL', '') || ''
    ).trim();
    const rawApiKey = (
      this.configService.get<string>('CUBO_API_KEY', '') || ''
    ).trim();
    const rawReturnUrl = (
      this.configService.get<string>('CUBO_RETURN_URL', '') || ''
    ).trim();

    return {
      enabled: parseCuboEnabled(
        this.configService.get('ECOMMERCE_CUBO_ENABLED', false),
      ),
      apiUrl: rawApiUrl ? validateCuboApiUrl(rawApiUrl, nodeEnv) : '',
      apiKey: rawApiKey,
      returnUrl: rawReturnUrl ? validateCuboReturnUrl(rawReturnUrl, nodeEnv) : '',
      timeoutMs: validateCuboTimeoutMs(
        this.configService.get('CUBO_TIMEOUT_MS', CUBO_DEFAULT_TIMEOUT_MS),
      ),
    };
  }

  /**
   * Valida en modo fail-closed que Cubo esté habilitado y completamente configurado.
   * Prohibido hacer fallback automático a simulateSuccess.
   */
  assertReadyForCardCharge(): CuboConfig {
    let cfg: CuboConfig;
    try {
      cfg = this.getConfigSnapshot();
    } catch (error: any) {
      this.logger.error(
        `cubo_provider_config_invalid detail=${sanitizeCuboErrorMessage(error?.message || 'invalid_config')}`,
      );
      throw new ServiceUnavailableException({
        code: 'CUBO_PROVIDER_UNAVAILABLE',
        message:
          'La pasarela de pagos con tarjeta no se encuentra disponible temporalmente.',
      });
    }

    if (!cfg.enabled || !cfg.apiUrl || !cfg.apiKey || !cfg.returnUrl) {
      const safeHeaders = sanitizeCuboHeaders({
        'X-API-KEY': cfg.apiKey,
      });
      this.logger.warn(
        `cubo_provider_not_ready enabled=${cfg.enabled} hasUrl=${Boolean(cfg.apiUrl)} hasReturnUrl=${Boolean(cfg.returnUrl)} authHeader=${safeHeaders['X-API-KEY']}`,
      );
      throw new ServiceUnavailableException({
        code: 'CUBO_PROVIDER_UNAVAILABLE',
        message:
          'La pasarela de pagos con tarjeta no se encuentra disponible temporalmente.',
      });
    }

    return cfg;
  }

  buildAuthHeaders(): Record<string, string> {
    const cfg = this.assertReadyForCardCharge();
    return {
      'Content-Type': 'application/json',
      'X-API-KEY': cfg.apiKey,
    };
  }

  getSanitizedDiagnostics() {
    const cfg = this.getConfigSnapshot();
    return {
      enabled: cfg.enabled,
      apiUrl: cfg.apiUrl,
      returnUrl: cfg.returnUrl,
      timeoutMs: cfg.timeoutMs,
      apiKey: maskSecret(cfg.apiKey),
    };
  }

  sanitizeLogMessage(message: string): string {
    const cfg = this.getConfigSnapshot();
    return sanitizeCuboErrorMessage(message, cfg.apiKey);
  }
}
