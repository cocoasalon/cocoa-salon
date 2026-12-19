import { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';

export const DEFAULT_ALLOWED_CORS_ORIGINS = [
  'https://cocoa-salon-2.onrender.com', // ecommerce
  'https://cocoa-salon-1.onrender.com', // ERP
] as const;

export const ALLOWED_CORS_HEADERS = [
  'Content-Type',
  'Authorization',
  'Idempotency-Key',
  'X-Cart-Token',
  'X-Order-Access-Token',
  'X-Guest-Access-Token',
] as const;

export function buildAllowedCorsOrigins(configuredOriginsRaw?: string): string[] {
  const configuredOrigins = configuredOriginsRaw?.split(',') ?? [];
  return [
    ...new Set(
      [...DEFAULT_ALLOWED_CORS_ORIGINS, ...configuredOrigins]
        .map((origin) => origin.trim().replace(/\/+$/, ''))
        .filter((origin) => {
          try {
            const parsed = new URL(origin);
            return (
              (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
              parsed.origin === origin
            );
          } catch {
            return false;
          }
        }),
    ),
  ];
}

export function buildCorsOptions(configuredOriginsRaw?: string): CorsOptions {
  return {
    origin: buildAllowedCorsOrigins(configuredOriginsRaw),
    credentials: true,
    allowedHeaders: [...ALLOWED_CORS_HEADERS],
    exposedHeaders: ['X-Cart-Token'],
  };
}
