import { registerAs } from '@nestjs/config';

export interface CuboConfig {
  enabled: boolean;
  apiUrl: string;
  apiKey: string;
  returnUrl: string;
  timeoutMs: number;
}

export const CUBO_DEFAULT_TIMEOUT_MS = 8000;
export const CUBO_MIN_TIMEOUT_MS = 1000;
export const CUBO_MAX_TIMEOUT_MS = 15000;

const OFFICIAL_CUBO_HOST_REGEX = /^([a-z0-9-]+\.)*cubopago\.com$/i;

export function maskSecret(value?: string | null): string {
  if (!value || !value.trim()) {
    return '[EMPTY]';
  }
  return '[REDACTED]';
}

export function sanitizeCuboHeaders(
  headers: Record<string, string | undefined>,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (
      lower === 'x-api-key' ||
      lower === 'authorization' ||
      lower === 'cubo_api_key'
    ) {
      sanitized[key] = maskSecret(val);
    } else if (val !== undefined) {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

export function sanitizeCuboErrorMessage(
  message: string,
  secret?: string | null,
): string {
  let clean = message;
  if (secret && secret.trim()) {
    clean = clean.split(secret.trim()).join('[REDACTED]');
  }
  return clean.replace(/(x-api-key\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]');
}

export function parseCuboEnabled(raw: unknown): boolean {
  if (raw === undefined || raw === null || raw === '') {
    return false;
  }
  if (typeof raw === 'boolean') {
    return raw;
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false' || normalized === '') return false;
  }
  throw new Error(
    'ECOMMERCE_CUBO_ENABLED debe ser un booleano explícito ("true" o "false").',
  );
}

export function validateCuboTimeoutMs(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return CUBO_DEFAULT_TIMEOUT_MS;
  }
  const parsed = Number(raw);
  if (
    !Number.isInteger(parsed) ||
    parsed < CUBO_MIN_TIMEOUT_MS ||
    parsed > CUBO_MAX_TIMEOUT_MS
  ) {
    throw new Error(
      `CUBO_TIMEOUT_MS debe ser un entero entre ${CUBO_MIN_TIMEOUT_MS} y ${CUBO_MAX_TIMEOUT_MS} ms.`,
    );
  }
  return parsed;
}

function assertSafeUrlStructure(
  rawUrl: string,
  fieldName: string,
): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('#')) {
    throw new Error(`${fieldName} no debe estar vacía ni contener fragmentos (#).`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${fieldName} no tiene un formato de URL válido.`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      `${fieldName} no puede contener credenciales embebidas en la URL.`,
    );
  }

  if (parsed.hash) {
    throw new Error(`${fieldName} no puede contener fragmentos (#).`);
  }

  return parsed;
}

export function validateCuboApiUrl(
  rawUrl: string,
  nodeEnv: string = process.env.NODE_ENV || 'development',
): string {
  const parsed = assertSafeUrlStructure(rawUrl, 'CUBO_API_URL');

  if (parsed.search) {
    throw new Error('CUBO_API_URL no debe incluir query strings.');
  }

  if (parsed.pathname && parsed.pathname !== '/') {
    throw new Error(
      'CUBO_API_URL debe especificar únicamente el origen base sin rutas adicionales.',
    );
  }

  const isTestLocalhost =
    nodeEnv === 'test' &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !isTestLocalhost) {
    throw new Error(
      'CUBO_API_URL debe usar esquema https: obligatorio (http://localhost permitido solo en NODE_ENV=test).',
    );
  }

  if (!isTestLocalhost && !OFFICIAL_CUBO_HOST_REGEX.test(parsed.hostname)) {
    throw new Error(
      'CUBO_API_URL debe apuntar exclusivamente a un host oficial de Cubo (*.cubopago.com).',
    );
  }

  return parsed.origin;
}

export function validateCuboReturnUrl(
  rawUrl: string,
  nodeEnv: string = process.env.NODE_ENV || 'development',
): string {
  const parsed = assertSafeUrlStructure(rawUrl, 'CUBO_RETURN_URL');

  const isTestLocalhost =
    nodeEnv === 'test' &&
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');

  if (parsed.protocol !== 'https:' && !isTestLocalhost) {
    throw new Error(
      'CUBO_RETURN_URL debe usar esquema https: obligatorio (http://localhost permitido solo en NODE_ENV=test).',
    );
  }

  return parsed.toString();
}

export function validateCuboEnvConfig(config: Record<string, unknown>): void {
  const nodeEnv = String(config.NODE_ENV || process.env.NODE_ENV || 'development')
    .trim()
    .toLowerCase();
  const enabled = parseCuboEnabled(config.ECOMMERCE_CUBO_ENABLED);

  validateCuboTimeoutMs(config.CUBO_TIMEOUT_MS);

  const rawApiUrl =
    typeof config.CUBO_API_URL === 'string' ? config.CUBO_API_URL.trim() : '';
  const rawApiKey =
    typeof config.CUBO_API_KEY === 'string' ? config.CUBO_API_KEY.trim() : '';
  const rawReturnUrl =
    typeof config.CUBO_RETURN_URL === 'string'
      ? config.CUBO_RETURN_URL.trim()
      : '';

  if (rawApiUrl) {
    validateCuboApiUrl(rawApiUrl, nodeEnv);
  }

  if (rawReturnUrl) {
    validateCuboReturnUrl(rawReturnUrl, nodeEnv);
  }

  if (enabled) {
    if (!rawApiUrl) {
      throw new Error(
        'CUBO_API_URL es obligatoria cuando ECOMMERCE_CUBO_ENABLED=true.',
      );
    }
    if (!rawApiKey) {
      throw new Error(
        'CUBO_API_KEY es obligatoria cuando ECOMMERCE_CUBO_ENABLED=true.',
      );
    }
    if (!rawReturnUrl) {
      throw new Error(
        'CUBO_RETURN_URL es obligatoria cuando ECOMMERCE_CUBO_ENABLED=true.',
      );
    }
  }
}

export const cuboConfig = registerAs('cubo', (): CuboConfig => {
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const enabled = parseCuboEnabled(process.env.ECOMMERCE_CUBO_ENABLED);
  const timeoutMs = validateCuboTimeoutMs(process.env.CUBO_TIMEOUT_MS);
  const rawApiUrl = (process.env.CUBO_API_URL || '').trim();
  const rawApiKey = (process.env.CUBO_API_KEY || '').trim();
  const rawReturnUrl = (process.env.CUBO_RETURN_URL || '').trim();

  return {
    enabled,
    apiUrl: rawApiUrl ? validateCuboApiUrl(rawApiUrl, nodeEnv) : '',
    apiKey: rawApiKey,
    returnUrl: rawReturnUrl ? validateCuboReturnUrl(rawReturnUrl, nodeEnv) : '',
    timeoutMs,
  };
});
