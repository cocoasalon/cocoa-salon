const SENSITIVE_SECRET_KEYS = new Set([
  'x-api-key',
  'cubo_api_key',
  'cuboapikey',
  'apikey',
  'authorization',
  'secret',
  'password',
]);

const TOKEN_KEYS = new Set([
  'paymentintenttoken',
  'guestorderaccesstoken',
  'guestorderaccesstokenhash',
  'token',
  'identifier',
]);

const PCI_CARD_KEYS = new Set([
  'cardnumber',
  'pan',
  'cvv',
  'cvc',
  'expiry',
  'expirydate',
  'expirationdate',
  'cardtoken',
]);

const PII_KEYS = new Set([
  'email',
  'clientemail',
  'customeremail',
  'phone',
  'clientphone',
  'customerphone',
  'fullname',
  'clientname',
  'customername',
  'addressline',
  'dui',
]);

export class CuboLogSanitizer {
  static maskToken(token?: string | null): string {
    const trimmed = typeof token === 'string' ? token.trim() : '';
    if (!trimmed) return '[EMPTY]';
    if (trimmed.length <= 6) return '***';
    return `***${trimmed.slice(-4)}`;
  }

  static sanitizeHeaders(
    headers: Record<string, unknown> = {},
  ): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, val] of Object.entries(headers)) {
      const lower = key.toLowerCase();
      if (
        SENSITIVE_SECRET_KEYS.has(lower) ||
        lower === 'x-guest-access-token' ||
        lower === 'cookie' ||
        lower === 'set-cookie'
      ) {
        out[key] = '[REDACTED]';
      } else if (val !== undefined && val !== null) {
        out[key] = String(val);
      }
    }
    return out;
  }

  static sanitizeText(text: string, extraSecrets: string[] = []): string {
    if (!text) return '';
    let clean = String(text);
    for (const secret of extraSecrets) {
      if (secret && secret.trim()) {
        clean = clean.split(secret.trim()).join('[REDACTED]');
      }
    }
    clean = clean
      .replace(/(x-api-key\s*[:=]\s*)([^\s,;]+)/gi, '$1[REDACTED]')
      .replace(/(authorization\s*[:=]\s*Bearer\s+)([^\s,;]+)/gi, '$1[REDACTED]')
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[PII_REDACTED]')
      .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[PCI_REDACTED]');
    return clean;
  }

  static sanitizeObject<T = Record<string, any>>(
    input: T,
    depth = 0,
  ): Record<string, any> {
    if (!input || typeof input !== 'object' || depth > 5) {
      return {};
    }
    if (Array.isArray(input)) {
      return input.map((item) =>
        typeof item === 'object' && item !== null
          ? CuboLogSanitizer.sanitizeObject(item, depth + 1)
          : item,
      ) as any;
    }

    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(input)) {
      const lower = key.toLowerCase();
      if (SENSITIVE_SECRET_KEYS.has(lower)) {
        out[key] = '[REDACTED]';
      } else if (PCI_CARD_KEYS.has(lower)) {
        out[key] = '[PCI_REDACTED]';
      } else if (PII_KEYS.has(lower)) {
        out[key] = '[PII_REDACTED]';
      } else if (TOKEN_KEYS.has(lower)) {
        out[key] =
          typeof value === 'string'
            ? CuboLogSanitizer.maskToken(value)
            : '[REDACTED]';
      } else if (typeof value === 'string') {
        out[key] = CuboLogSanitizer.sanitizeText(value);
      } else if (typeof value === 'object' && value !== null) {
        out[key] = CuboLogSanitizer.sanitizeObject(value, depth + 1);
      } else {
        out[key] = value;
      }
    }
    return out;
  }

  static buildSafeHttpErrorPayload(
    code: string,
    message: string,
    correlationId?: string,
  ): {
    success: false;
    code: string;
    message: string;
    correlationId?: string;
  } {
    return {
      success: false,
      code,
      message: CuboLogSanitizer.sanitizeText(message),
      ...(correlationId ? { correlationId } : {}),
    };
  }
}
