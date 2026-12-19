import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LegacyMailResult, MailService } from './mail.service';

const MAILGUN_HOSTS: Record<string, string> = {
  US: 'https://api.mailgun.net',
  EU: 'https://api.eu.mailgun.net',
  AU: 'https://api.au.mailgun.net',
};

export class ErpMailDeliveryError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ErpMailDeliveryError';
  }
}

@Injectable()
export class ErpMailService extends MailService {
  private readonly logger = new Logger(ErpMailService.name);

  constructor(private readonly config: ConfigService) {
    super();
  }

  buildResetPasswordUrl(rawToken: string): string {
    const rawBase =
      this.config.get<string>('ERP_FRONTEND_URL') ||
      this.config.get<string>('APP_BASE_URL') ||
      'https://cocoa-salon-1.onrender.com';
    const normalizedBase = rawBase.trim().replace(/\/+$/, '');
    return `${normalizedBase}/restablecer-contrasena?token=${encodeURIComponent(rawToken)}`;
  }

  async sendUserInvitationEmail(
    _to: string,
    _token: string,
    _fullName?: string,
    _correlationId?: string,
  ): Promise<LegacyMailResult> {
    throw new ErpMailDeliveryError(
      'INVITATION_MAIL_DISABLED',
      'Las invitaciones por correo del ERP están deshabilitadas',
    );
  }

  async sendPasswordResetEmail(
    to: string,
    token: string,
    fullName?: string,
    correlationId?: string,
  ): Promise<LegacyMailResult> {
    const mode = (
      this.config.get<string>('ERP_RESET_MAIL_MODE') ||
      this.config.get<string>('ECOMMERCE_RESET_MAIL_MODE', 'disabled') ||
      'disabled'
    )
      .trim()
      .toLowerCase();

    if (mode === 'mock') {
      return {
        status: 'MOCK_SENT',
        providerMessageId: `mock-${correlationId || 'erp-reset'}`,
      };
    }

    if (mode !== 'mailgun' && mode !== 'resend') {
      throw new ErpMailDeliveryError(
        'ERP_MAIL_DISABLED',
        'El envío de correos de recuperación ERP no está habilitado',
      );
    }

    const from = (this.config.get<string>('MAIL_FROM') || '').trim();
    const recipient = (to || '').trim();
    if (!from.includes('@') || !recipient.includes('@')) {
      throw new ErpMailDeliveryError(
        'ERP_MAIL_CONFIG_INVALID',
        'Configuración de remitente o destinatario inválida para recuperación ERP',
      );
    }

    const ttlMinutes =
      Number(
        this.config.get<number>('PASSWORD_RESET_TOKEN_TTL_MINUTES', 30),
      ) || 30;
    const resetUrl = this.buildResetPasswordUrl(token);
    const displayName = fullName?.trim() || 'Usuario';
    const subject = 'Restablecimiento de contraseña ERP - COCOA';
    const text = [
      `Hola ${displayName},`,
      '',
      'Recibimos una solicitud para restablecer tu contraseña del ERP COCOA.',
      `Abre el siguiente enlace para continuar (vigencia de ${ttlMinutes} minutos, uso único):`,
      resetUrl,
      '',
      'Si no solicitaste este cambio, ignora este correo.',
    ].join('\n');
    const html = [
      `<p>Hola ${displayName},</p>`,
      '<p>Recibimos una solicitud para restablecer tu contraseña del ERP COCOA.</p>',
      `<p>Este enlace tiene una vigencia de <strong>${ttlMinutes} minutos</strong> y es de un solo uso:</p>`,
      `<p><a href="${resetUrl}">Restablecer contraseña</a></p>`,
      '<p>Si no solicitaste este cambio, puedes ignorar este correo de forma segura.</p>',
    ].join('');

    const timeoutMs = Math.min(
      Math.max(
        Number(this.config.get<number>('RESET_MAIL_TIMEOUT_MS', 7000)) || 7000,
        1000,
      ),
      15000,
    );

    if (mode === 'mailgun') {
      return this.sendViaMailgun(
        recipient,
        from,
        subject,
        html,
        text,
        timeoutMs,
        correlationId,
      );
    }

    return this.sendViaResend(
      recipient,
      from,
      subject,
      html,
      text,
      timeoutMs,
      correlationId,
    );
  }

  private async sendViaMailgun(
    to: string,
    from: string,
    subject: string,
    html: string,
    text: string,
    timeoutMs: number,
    correlationId?: string,
  ): Promise<LegacyMailResult> {
    const apiKey = (this.config.get<string>('MAILGUN_API_KEY') || '').trim();
    const domain = (this.config.get<string>('MAILGUN_DOMAIN') || '').trim();
    const region = (this.config.get<string>('MAILGUN_REGION', 'US') || 'US')
      .trim()
      .toUpperCase();
    const host = MAILGUN_HOSTS[region];

    if (!apiKey || !domain || !host) {
      throw new ErpMailDeliveryError(
        'ERP_MAIL_NOT_CONFIGURED',
        'Faltan variables de configuración de Mailgun para recuperación ERP',
      );
    }

    const form = new FormData();
    form.append('from', from);
    form.append('to', to);
    form.append('subject', subject);
    form.append('text', text);
    form.append('html', html);

    const auth = Buffer.from(`api:${apiKey}`, 'utf8').toString('base64');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${host}/v3/${domain}/messages`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}` },
        body: form,
        redirect: 'error',
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger.warn(
          `[ErpMailService] Mailgun respondió HTTP ${response.status} correlationId=${correlationId || 'none'}`,
        );
        throw new ErpMailDeliveryError(
          'ERP_MAIL_DELIVERY_FAILED',
          `El proveedor de correo rechazó el envío (HTTP ${response.status})`,
        );
      }

      const payload = (await response.json().catch(() => ({}))) as {
        id?: string;
      };
      return {
        status: 'SENT',
        providerMessageId: payload?.id || `mailgun-${correlationId || 'ok'}`,
      };
    } catch (err: any) {
      if (err instanceof ErpMailDeliveryError) {
        throw err;
      }
      throw new ErpMailDeliveryError(
        'ERP_MAIL_NETWORK_ERROR',
        'Error de red o timeout al contactar al proveedor de correo',
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private async sendViaResend(
    to: string,
    from: string,
    subject: string,
    html: string,
    text: string,
    timeoutMs: number,
    correlationId?: string,
  ): Promise<LegacyMailResult> {
    const apiKey = (this.config.get<string>('RESEND_API_KEY') || '').trim();
    if (!apiKey) {
      throw new ErpMailDeliveryError(
        'ERP_MAIL_NOT_CONFIGURED',
        'Falta RESEND_API_KEY para recuperación ERP',
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
        redirect: 'error',
        signal: controller.signal,
      });

      if (!response.ok) {
        this.logger.warn(
          `[ErpMailService] Resend respondió HTTP ${response.status} correlationId=${correlationId || 'none'}`,
        );
        throw new ErpMailDeliveryError(
          'ERP_MAIL_DELIVERY_FAILED',
          `El proveedor de correo rechazó el envío (HTTP ${response.status})`,
        );
      }

      const payload = (await response.json().catch(() => ({}))) as {
        id?: string;
      };
      return {
        status: 'SENT',
        providerMessageId: payload?.id || `resend-${correlationId || 'ok'}`,
      };
    } catch (err: any) {
      if (err instanceof ErpMailDeliveryError) {
        throw err;
      }
      throw new ErpMailDeliveryError(
        'ERP_MAIL_NETWORK_ERROR',
        'Error de red o timeout al contactar al proveedor de correo',
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
