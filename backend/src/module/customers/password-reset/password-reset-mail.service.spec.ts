import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { PasswordResetMailService } from './password-reset-mail.service';

function makeService(mode: string, overrides: Record<string, unknown> = {}) {
  const config = {
    ECOMMERCE_RESET_MAIL_MODE: mode,
    RESEND_API_KEY: 'test-not-real',
    MAILGUN_API_KEY: 'mg-key-not-real',
    MAILGUN_DOMAIN: 'mg.example.com',
    MAILGUN_REGION: 'US',
    MAIL_FROM: 'Cocoa Salon <notificaciones@example.com>',
    RESET_MAIL_TIMEOUT_MS: 1000,
    ...overrides,
  };
  return new PasswordResetMailService({
    get: (key: string, fallback?: unknown) => (config as any)[key] ?? fallback,
  } as unknown as ConfigService);
}

describe('Customer OTP mail transport / BE-AUTH/MAIL 05-07,11 (Resend & Mailgun)', () => {
  const original = global.fetch;

  afterEach(() => {
    global.fetch = original;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('mock and disabled mode never call network', async () => {
    const network = jest.fn();
    global.fetch = network as any;
    expect(
      (await makeService('mock').sendOtp('a@example.com', '000001')).accepted,
    ).toBe(true);
    expect(
      (await makeService('disabled').sendOtp('a@example.com', '000001'))
        .accepted,
    ).toBe(false);
    expect(network).not.toHaveBeenCalled();
  });

  it('handles resend provider accepted with provider id', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'id_123' }),
    }) as any;
    const result = await makeService('resend').sendOtp(
      'buyer@example.com',
      '000001',
    );
    expect(result).toEqual({
      accepted: true,
      certainFailure: false,
      providerMessageId: 'id_123',
    });
    const opts = (global.fetch as jest.Mock).mock.calls[0][1];
    expect(opts.body).toContain('000001');
    expect(opts.body).toContain('Cocoa Salon');
    expect(opts.body).not.toMatch(/iris/i);
    expect(opts.body).not.toMatch(/woden/i);
    expect(opts.method).toBe('POST');
  });

  it('classifies permanent 400 vs ambiguous 429 and 500 on resend', async () => {
    for (const [status, certainFailure] of [
      [400, true],
      [429, false],
      [500, false],
    ] as const) {
      global.fetch = jest.fn().mockResolvedValue({ ok: false, status }) as any;
      expect(
        await makeService('resend').sendOtp('buyer@example.com', '123456'),
      ).toEqual({ accepted: false, certainFailure });
    }
  });

  it('fails closed without resend configuration and does not call network', async () => {
    global.fetch = jest.fn() as any;
    const result = await makeService('resend', { RESEND_API_KEY: '' }).sendOtp(
      'buyer@example.com',
      '123456',
    );
    expect(result).toEqual({ accepted: false, certainFailure: true });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('treats timeouts/network exceptions as unknown delivery', async () => {
    global.fetch = jest
      .fn()
      .mockRejectedValue(new Error('network offline')) as any;
    expect(
      await makeService('resend').sendOtp('buyer@example.com', '123456'),
    ).toEqual({ accepted: false, certainFailure: false });
  });

  describe('Mailgun native FormData adapter', () => {
    it.each([
      ['US', 'https://api.mailgun.net/v3/mg.example.com/messages'],
      ['EU', 'https://api.eu.mailgun.net/v3/mg.example.com/messages'],
      ['AU', 'https://api.au.mailgun.net/v3/mg.example.com/messages'],
    ])(
      'envía POST a host oficial %s con Basic Auth, FormData, tracking deshabilitado y preserva ceros iniciales (000047)',
      async (region, expectedUrl) => {
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            id: '<20261128.msg.id@mg.example.com>',
            message: 'Queued. Thank you.',
          }),
        }) as any;

        const result = await makeService('mailgun', {
          MAILGUN_REGION: region,
        }).sendOtp('buyer@example.com', '000047');

        expect(result).toEqual({
          accepted: true,
          certainFailure: false,
          providerMessageId: '<20261128.msg.id@mg.example.com>',
        });

        expect(global.fetch).toHaveBeenCalledTimes(1);
        const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
        expect(url).toBe(expectedUrl);
        expect(init.method).toBe('POST');
        expect(init.redirect).toBe('error');

        const expectedAuth = `Basic ${Buffer.from('api:mg-key-not-real').toString('base64')}`;
        expect(init.headers).toEqual({ Authorization: expectedAuth });
        expect(init.headers['Content-Type']).toBeUndefined();

        expect(init.body).toBeInstanceOf(FormData);
        const form = init.body as FormData;
        expect(form.get('from')).toBe(
          'Cocoa Salon <notificaciones@example.com>',
        );
        expect(form.get('to')).toBe('buyer@example.com');
        expect(form.get('subject')).toContain('Cocoa Salon');
        expect(form.get('subject')).not.toMatch(/iris/i);
        expect(form.get('text')).toContain('Cocoa Salon');
        expect(form.get('text')).not.toMatch(/iris/i);
        expect(form.get('text')).toContain('000047');
        expect(form.get('text')).toContain('15 minutos');
        expect(form.get('html')).toContain('COCOA SALON');
        expect(form.get('html')).not.toMatch(/iris/i);
        expect(form.get('html')).toContain('000047');
        expect(form.get('html')).toContain('15 minutos');
        expect(form.get('o:tracking')).toBe('no');
        expect(form.get('o:tracking-clicks')).toBe('no');
        expect(form.get('o:tracking-opens')).toBe('no');
      },
    );

    it('recorta providerMessageId al límite de 120 caracteres', async () => {
      const longId = 'm'.repeat(160);
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ id: longId }),
      }) as any;

      const result = await makeService('mailgun').sendOtp(
        'buyer@example.com',
        '000047',
      );
      expect(result.accepted).toBe(true);
      expect(result.certainFailure).toBe(false);
      expect(result.providerMessageId).toHaveLength(120);
    });

    it('clasifica 2xx sin id válido o con JSON inválido como resultado incierto (unknown)', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ message: 'Queued without id' }),
      }) as any;
      expect(
        await makeService('mailgun').sendOtp('buyer@example.com', '000047'),
      ).toEqual({ accepted: false, certainFailure: false });

      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      }) as any;
      expect(
        await makeService('mailgun').sendOtp('buyer@example.com', '000047'),
      ).toEqual({ accepted: false, certainFailure: false });
    });

    it('clasifica 400, 401, 403 y 404 como fallos definitivos (certainFailure: true) sin filtrar secretos en logs', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      for (const status of [400, 401, 403, 404]) {
        global.fetch = jest
          .fn()
          .mockResolvedValue({ ok: false, status }) as any;

        const result = await makeService('mailgun').sendOtp(
          'buyer@example.com',
          '000047',
        );
        expect(result).toEqual({ accepted: false, certainFailure: true });
      }

      const logged = warnSpy.mock.calls.map((c) => String(c[0])).join(' ');
      expect(logged).toContain('status=401');
      expect(logged).not.toContain('mg-key-not-real');
      expect(logged).not.toContain('buyer@example.com');
      expect(logged).not.toContain('000047');
    });

    it('clasifica 408, 429, 500, 502, 503 y errores de red como inciertos (certainFailure: false)', async () => {
      for (const status of [408, 429, 500, 502, 503]) {
        global.fetch = jest
          .fn()
          .mockResolvedValue({ ok: false, status }) as any;
        expect(
          await makeService('mailgun').sendOtp('buyer@example.com', '000047'),
        ).toEqual({ accepted: false, certainFailure: false });
      }

      global.fetch = jest
        .fn()
        .mockRejectedValue(new Error('socket hang up')) as any;
      expect(
        await makeService('mailgun').sendOtp('buyer@example.com', '000047'),
      ).toEqual({ accepted: false, certainFailure: false });
    });

    it('aborta por timeout con AbortController y retorna resultado incierto', async () => {
      jest.useFakeTimers();
      global.fetch = jest.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => {
              reject(new DOMException('The operation was aborted', 'AbortError'));
            });
          }),
      ) as any;

      const promise = makeService('mailgun', {
        RESET_MAIL_TIMEOUT_MS: 1000,
      }).sendOtp('buyer@example.com', '000047');

      jest.advanceTimersByTime(1000);
      const result = await promise;
      expect(result).toEqual({ accepted: false, certainFailure: false });
    });

    it.each([
      { MAILGUN_API_KEY: '' },
      { MAILGUN_DOMAIN: 'mg.example.com/v3' },
      { MAILGUN_DOMAIN: '' },
      { MAILGUN_REGION: 'JP' },
      { MAIL_FROM: 'invalid-from' },
      { MAIL_FROM: 'Cocoa\r\n<notificaciones@example.com>' },
    ])(
      'rechaza configuración inválida (%j) sin llamar a fetch',
      async (override) => {
        global.fetch = jest.fn() as any;
        const result = await makeService('mailgun', override).sendOtp(
          'buyer@example.com',
          '000047',
        );
        expect(result).toEqual({ accepted: false, certainFailure: true });
        expect(global.fetch).not.toHaveBeenCalled();
      },
    );

    it('rechaza destinatario con saltos de línea (\\r\\n) sin llamar a fetch', async () => {
      global.fetch = jest.fn() as any;
      const result = await makeService('mailgun').sendOtp(
        'buyer@example.com\r\nBcc:evil@example.com',
        '000047',
      );
      expect(result).toEqual({ accepted: false, certainFailure: true });
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });
});
