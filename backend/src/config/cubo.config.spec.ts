import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { validate } from '../env.validation';
import {
  cuboConfig,
  maskSecret,
  sanitizeCuboErrorMessage,
  sanitizeCuboHeaders,
} from './cubo.config';
import { CuboProviderService } from '../module/payments/cubo-provider.service';

const baseValidEnv = {
  PORT: 3000,
  DB_HOST: 'localhost',
  DB_PORT: 5432,
  DB_USERNAME: 'postgres',
  DB_PASSWORD: 'test-db-password',
  DB_NAME: 'cocoa_test',
  JWT_SECRET: 'test-jwt-secret-not-real',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_SECRET: 'test-refresh-secret-not-real',
  JWT_REFRESH_EXPIRES_IN: '7d',
};

describe('BE-CUBO-02: CuboConfig & Env Validation', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Validación de arranque por entorno (test, staging, production)', () => {
    it('acepta configuración válida ficticia en test (incluyendo http://localhost controlado)', () => {
      const result = validate({
        ...baseValidEnv,
        NODE_ENV: 'test',
        ECOMMERCE_CUBO_ENABLED: 'true',
        CUBO_API_URL: 'http://localhost:4010',
        CUBO_API_KEY: 'cubo_test_fake_key_123',
        CUBO_RETURN_URL: 'http://localhost:5173/checkout/resultado',
        CUBO_TIMEOUT_MS: '8000',
      });

      expect(result).toBeDefined();
    });

    it('acepta configuración válida ficticia en staging y production con hosts oficiales *.cubopago.com', () => {
      for (const [nodeEnv, apiUrl, key] of [
        ['staging', 'https://sandbox.cubopago.com', 'cubo_sandbox_fake_123'],
        ['production', 'https://api.cubopago.com', 'cubo_live_fake_123'],
      ] as const) {
        const result = validate({
          ...baseValidEnv,
          NODE_ENV: nodeEnv,
          ECOMMERCE_CUBO_ENABLED: 'true',
          CUBO_API_URL: apiUrl,
          CUBO_API_KEY: key,
          CUBO_RETURN_URL: 'https://cocoa.example.com/checkout/resultado',
          CUBO_TIMEOUT_MS: '8000',
        });
        expect(result).toBeDefined();
      }
    });

    it('permite arranque con ECOMMERCE_CUBO_ENABLED=false sin credenciales de Cubo', () => {
      const result = validate({
        ...baseValidEnv,
        NODE_ENV: 'production',
        ECOMMERCE_CUBO_ENABLED: 'false',
      });
      expect(result).toBeDefined();
    });
  });

  describe('Rechazo estricto de URLs, hosts, timeouts y credenciales faltantes', () => {
    it.each([
      ['staging', 'http://api.cubopago.com'],
      ['production', 'http://api.cubopago.com'],
      ['production', 'https://user:pass@api.cubopago.com'],
      ['production', 'https://api.cubopago.com#frag'],
      ['production', 'https://evil.example.com'],
      ['production', 'https://api.cubopago.com/v1/transactions'],
      ['production', 'https://api.cubopago.com?foo=bar'],
    ])(
      'rechaza CUBO_API_URL insegura en %s: %s',
      (nodeEnv, invalidUrl) => {
        expect(() =>
          validate({
            ...baseValidEnv,
            NODE_ENV: nodeEnv,
            ECOMMERCE_CUBO_ENABLED: 'true',
            CUBO_API_URL: invalidUrl,
            CUBO_API_KEY: 'cubo_fake_key_123',
            CUBO_RETURN_URL: 'https://cocoa.example.com/checkout/resultado',
          }),
        ).toThrow();
      },
    );

    it.each(['0', '-500', '999', '15001', '8000.5', 'abc'])(
      'rechaza CUBO_TIMEOUT_MS fuera de rango o no entero: %s',
      (badTimeout) => {
        expect(() =>
          validate({
            ...baseValidEnv,
            NODE_ENV: 'production',
            ECOMMERCE_CUBO_ENABLED: 'false',
            CUBO_TIMEOUT_MS: badTimeout,
          }),
        ).toThrow();
      },
    );

    it.each([
      { CUBO_API_KEY: '' },
      { CUBO_RETURN_URL: '' },
      { CUBO_API_URL: '' },
    ])(
      'rechaza ECOMMERCE_CUBO_ENABLED=true cuando falta variable obligatoria (%j)',
      (missingField) => {
        expect(() =>
          validate({
            ...baseValidEnv,
            NODE_ENV: 'production',
            ECOMMERCE_CUBO_ENABLED: 'true',
            CUBO_API_URL: 'https://api.cubopago.com',
            CUBO_API_KEY: 'cubo_live_fake_123',
            CUBO_RETURN_URL: 'https://cocoa.example.com/checkout/resultado',
            ...missingField,
          }),
        ).toThrow();
      },
    );
  });

  describe('Enmascaramiento, Fail-Closed y No-Fallback en CuboProviderService', () => {
    it('enmascara X-API-KEY y CUBO_API_KEY en headers y mensajes de error', () => {
      const secret = 'cubo_live_super_secret_987654';
      expect(maskSecret(secret)).toBe('[REDACTED]');
      expect(maskSecret('')).toBe('[EMPTY]');

      const sanitizedHeaders = sanitizeCuboHeaders({
        'X-API-KEY': secret,
        'Content-Type': 'application/json',
      });
      expect(sanitizedHeaders['X-API-KEY']).toBe('[REDACTED]');
      expect(JSON.stringify(sanitizedHeaders)).not.toContain(secret);

      const sanitizedMsg = sanitizeCuboErrorMessage(
        `Error conectando con X-API-KEY=${secret}`,
        secret,
      );
      expect(sanitizedMsg).not.toContain(secret);
      expect(sanitizedMsg).toContain('[REDACTED]');
    });

    it('falla en modo fail-closed (503) cuando Cubo está deshabilitado o incompleto sin fallback a simulateSuccess', () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const fakeSecret = 'cubo_partial_secret_abc';
      const configService = new ConfigService({
        cubo: {
          enabled: false,
          apiUrl: 'https://api.cubopago.com',
          apiKey: fakeSecret,
          returnUrl: 'https://cocoa.example.com/checkout/resultado',
          timeoutMs: 8000,
        },
      });

      const provider = new CuboProviderService(configService);
      expect(() => provider.assertReadyForCardCharge()).toThrow(
        ServiceUnavailableException,
      );
      expect(provider.getSanitizedDiagnostics().apiKey).toBe('[REDACTED]');
      expect(JSON.stringify(provider.getSanitizedDiagnostics())).not.toContain(
        fakeSecret,
      );

      const logged = warnSpy.mock.calls.map((c) => String(c[0])).join(' ');
      expect(logged).not.toContain(fakeSecret);
    });

    it('expone headers X-API-KEY internamente solo cuando Cubo está habilitado y válido', () => {
      const fakeSecret = 'cubo_live_valid_key_001';
      const configService = new ConfigService({
        cubo: {
          enabled: true,
          apiUrl: 'https://api.cubopago.com',
          apiKey: fakeSecret,
          returnUrl: 'https://cocoa.example.com/checkout/resultado',
          timeoutMs: 8000,
        },
      });
      const provider = new CuboProviderService(configService);
      expect(provider.buildAuthHeaders()).toEqual({
        'Content-Type': 'application/json',
        'X-API-KEY': fakeSecret,
      });
    });

    it('cuboConfig namespace carga valores tipados con defaults seguros', () => {
      const prevEnabled = process.env.ECOMMERCE_CUBO_ENABLED;
      const prevTimeout = process.env.CUBO_TIMEOUT_MS;
      delete process.env.ECOMMERCE_CUBO_ENABLED;
      delete process.env.CUBO_TIMEOUT_MS;

      try {
        const loaded = cuboConfig();
        expect(loaded.enabled).toBe(false);
        expect(loaded.timeoutMs).toBe(8000);
      } finally {
        if (prevEnabled !== undefined) {
          process.env.ECOMMERCE_CUBO_ENABLED = prevEnabled;
        }
        if (prevTimeout !== undefined) {
          process.env.CUBO_TIMEOUT_MS = prevTimeout;
        }
      }
    });

    it('el módulo POS (src/module/sales) permanece 100% aislado de cubo.config y PaymentsModule', () => {
      const salesDir = join(__dirname, '..', 'module', 'sales');
      const files = readdirSync(salesDir, { recursive: true })
        .map((f) => String(f))
        .filter((f) => f.endsWith('.ts'));

      for (const file of files) {
        const content = readFileSync(join(salesDir, file), 'utf8');
        expect(content).not.toMatch(/cubo\.config|CuboProviderService|PaymentsModule/i);
      }
    });
  });
});
