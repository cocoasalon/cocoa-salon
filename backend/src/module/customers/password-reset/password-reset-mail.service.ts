import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { renderCustomerResetOtpEmail } from './customer-reset-otp.template';

export type MailResult = {
  accepted: boolean;
  certainFailure: boolean;
  providerMessageId?: string;
};

const MAILGUN_HOSTS: Record<string, string> = {
  US: 'https://api.mailgun.net',
  EU: 'https://api.eu.mailgun.net',
  AU: 'https://api.au.mailgun.net',
};

const PERMANENT_HTTP_STATUSES = new Set([400, 401, 403, 404]);

/** Dedicated transport for buyer password reset; never imported into ERP services. */
@Injectable()
export class PasswordResetMailService {
  private readonly logger = new Logger(PasswordResetMailService.name);

  constructor(private readonly config: ConfigService) {}

  async sendOtp(to: string, otp: string): Promise<MailResult> {
    const mode = (
      this.config.get<string>('ECOMMERCE_RESET_MAIL_MODE', 'disabled') ||
      'disabled'
    )
      .trim()
      .toLowerCase();

    if (mode === 'mock') {
      return { accepted: true, certainFailure: false, providerMessageId: 'mock' };
    }
    if (mode !== 'mailgun' && mode !== 'resend') {
      return { accepted: false, certainFailure: true };
    }

    const from = (this.config.get<string>('MAIL_FROM') || '').trim();
    if (!this.isValidFrom(from) || !this.isValidRecipient(to)) {
      this.logger.warn('customer_reset_mail_config_invalid');
      return { accepted: false, certainFailure: true };
    }

    const timeout = this.resolveTimeoutMs();
    const { subject, html, text } = renderCustomerResetOtpEmail(otp);

    if (mode === 'mailgun') {
      return this.sendViaMailgun(to, from, subject, html, text, timeout);
    }

    return this.sendViaResend(to, from, subject, html, text, timeout);
  }

  private async sendViaMailgun(
    to: string,
    from: string,
    subject: string,
    html: string,
    text: string,
    timeout: number,
  ): Promise<MailResult> {
    const apiKey = (this.config.get<string>('MAILGUN_API_KEY') || '').trim();
    const domain = (this.config.get<string>('MAILGUN_DOMAIN') || '').trim();
    const region = (this.config.get<string>('MAILGUN_REGION', 'US') || 'US')
      .trim()
      .toUpperCase();
    const host = MAILGUN_HOSTS[region];

    if (!host || !apiKey || /[\r\n]/.test(apiKey) || !this.isValidDomain(domain)) {
      this.logger.warn('customer_reset_mail_config_invalid');
      return { accepted: false, certainFailure: true };
    }

    const form = new FormData();
    form.append('from', from);
    form.append('to', to);
    form.append('subject', subject);
    form.append('text', text);
    form.append('html', html);
    form.append('o:tracking', 'no');
    form.append('o:tracking-clicks', 'no');
    form.append('o:tracking-opens', 'no');

    const auth = Buffer.from(`api:${apiKey}`).toString('base64');
    return this.executeRequest(
      `${host}/v3/${domain}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}` },
        body: form,
        redirect: 'error',
      },
      timeout,
    );
  }

  private async sendViaResend(
    to: string,
    from: string,
    subject: string,
    html: string,
    text: string,
    timeout: number,
  ): Promise<MailResult> {
    const key = (this.config.get<string>('RESEND_API_KEY') || '').trim();
    if (!key || /[\r\n]/.test(key)) {
      this.logger.warn('customer_reset_mail_config_invalid');
      return { accepted: false, certainFailure: true };
    }

    return this.executeRequest(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from, to: [to], subject, html, text }),
        redirect: 'error',
      },
      timeout,
    );
  }

  private async executeRequest(
    url: string,
    init: RequestInit,
    timeout: number,
  ): Promise<MailResult> {
    let timer: NodeJS.Timeout | undefined;
    const controller = new AbortController();

    try {
      timer = setTimeout(() => controller.abort(), timeout);
      const response = await fetch(url, { ...init, signal: controller.signal });

      if (!response.ok) {
        this.logger.warn(`customer_reset_provider_failure status=${response.status}`);
        return {
          accepted: false,
          certainFailure: PERMANENT_HTTP_STATUSES.has(response.status),
        };
      }

      const body: unknown = await response.json().catch(() => null);
      const rawId =
        typeof body === 'object' &&
        body !== null &&
        'id' in body &&
        typeof body.id === 'string'
          ? body.id.trim()
          : '';

      if (!rawId) {
        // Missing/empty message id or malformed JSON is ambiguous; never falsely confirm delivery.
        this.logger.warn('customer_reset_provider_ambiguous_response');
        return { accepted: false, certainFailure: false };
      }

      return {
        accepted: true,
        certainFailure: false,
        providerMessageId: rawId.slice(0, 120),
      };
    } catch {
      this.logger.warn('customer_reset_provider_unavailable');
      return { accepted: false, certainFailure: false };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private resolveTimeoutMs(): number {
    const raw = Number(this.config.get('RESET_MAIL_TIMEOUT_MS', 7000));
    if (!Number.isFinite(raw) || raw <= 0) return 7000;
    return Math.min(Math.max(raw, 1000), 15000);
  }

  private isValidFrom(from: string): boolean {
    if (!from || /[\r\n]/.test(from)) return false;
    return (
      /^[^\r\n<>]+<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/.test(from) ||
      /^[^\s@\r\n<>]+@[^\s@\r\n<>]+\.[^\s@\r\n<>]+$/.test(from)
    );
  }

  private isValidRecipient(to: string): boolean {
    return (
      typeof to === 'string' &&
      !/[\r\n]/.test(to) &&
      /^[^\s@\r\n]+@[^\s@\r\n]+\.[^\s@\r\n]+$/.test(to)
    );
  }

  private isValidDomain(domain: string): boolean {
    if (!domain || /[/\\?#@\s\r\n]/.test(domain)) return false;
    return /^(?=.{3,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/.test(
      domain,
    );
  }
}
