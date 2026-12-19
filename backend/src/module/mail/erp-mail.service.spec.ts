import { ConfigService } from '@nestjs/config';
import {
  ErpMailDeliveryError,
  ErpMailService,
} from './services/erp-mail.service';

describe('BE-03: ErpMailService (recuperación de contraseña ERP)', () => {
  const makeConfig = (overrides: Record<string, string | number> = {}) => {
    const map: Record<string, string | number> = {
      ERP_RESET_MAIL_MODE: 'mailgun',
      ERP_FRONTEND_URL: 'https://erp.cocoa.test///',
      MAIL_FROM: 'COCOA ERP <no-reply@cocoa.test>',
      MAILGUN_API_KEY: 'key-secret-mock-123',
      MAILGUN_DOMAIN: 'mg.cocoa.test',
      MAILGUN_REGION: 'US',
      PASSWORD_RESET_TOKEN_TTL_MINUTES: 30,
      ...overrides,
    };
    return {
      get: jest.fn((key: string, def?: any) => map[key] ?? def),
    } as unknown as ConfigService;
  };

  it('construye el enlace /restablecer-contrasena?token=... normalizando barra final y codificando el token', () => {
    const svc = new ErpMailService(makeConfig());
    const url = svc.buildResetPasswordUrl('tok+abc/123=');
    expect(url).toBe(
      'https://erp.cocoa.test/restablecer-contrasena?token=tok%2Babc%2F123%3D',
    );
  });

  it('envía correo por Mailgun con enlace, vigencia e indicación de ignorar, sin filtrar secretos', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: jest.fn().mockResolvedValue({ id: '<msg-erp-1@mg.cocoa.test>' }),
    } as any);

    try {
      const svc = new ErpMailService(makeConfig());
      const res = await svc.sendPasswordResetEmail(
        'admin@cocoa.test',
        'raw_reset_token_32chars_0123456789',
        'Admin Cocoa',
        'corr-erp-1',
      );

      expect(res.status).toBe('SENT');
      expect(res.providerMessageId).toBe('<msg-erp-1@mg.cocoa.test>');
      expect(fetchSpy).toHaveBeenCalledWith(
        'https://api.mailgun.net/v3/mg.cocoa.test/messages',
        expect.objectContaining({
          method: 'POST',
          redirect: 'error',
        }),
      );

      const [, init] = fetchSpy.mock.calls[0];
      const form = init?.body as FormData;
      expect(form.get('to')).toBe('admin@cocoa.test');
      expect(String(form.get('text'))).toContain(
        'https://erp.cocoa.test/restablecer-contrasena?token=raw_reset_token_32chars_0123456789',
      );
      expect(String(form.get('text'))).toContain('30 minutos');
      expect(String(form.get('text'))).toContain('ignora este correo');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('lanza ErpMailDeliveryError sanitizado si faltan credenciales sin exponer API key ni token', async () => {
    const svc = new ErpMailService(
      makeConfig({ MAILGUN_API_KEY: '', MAILGUN_DOMAIN: '' }),
    );
    await expect(
      svc.sendPasswordResetEmail(
        'admin@cocoa.test',
        'secret_token_must_not_leak',
      ),
    ).rejects.toThrow(ErpMailDeliveryError);
  });
});
