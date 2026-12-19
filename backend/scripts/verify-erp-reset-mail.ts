import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { ErpMailService } from '../src/module/mail/services/erp-mail.service';

async function main() {
  const mode = (
    process.env.ERP_RESET_MAIL_MODE ||
    process.env.ECOMMERCE_RESET_MAIL_MODE ||
    'disabled'
  )
    .trim()
    .toLowerCase();

  const missing: string[] = [];
  if (mode !== 'mailgun' && mode !== 'resend' && mode !== 'mock') {
    console.log(
      `[verify-erp-reset-mail] Modo actual="${mode}". Configura ERP_RESET_MAIL_MODE=mailgun|resend en .env para envío real.`,
    );
    return;
  }

  if (mode !== 'mock') {
    if (!process.env.MAIL_FROM?.trim()) missing.push('MAIL_FROM');
    if (mode === 'mailgun') {
      if (!process.env.MAILGUN_API_KEY?.trim()) missing.push('MAILGUN_API_KEY');
      if (!process.env.MAILGUN_DOMAIN?.trim()) missing.push('MAILGUN_DOMAIN');
    }
    if (mode === 'resend' && !process.env.RESEND_API_KEY?.trim()) {
      missing.push('RESEND_API_KEY');
    }
  }

  if (missing.length > 0) {
    console.log(
      `[verify-erp-reset-mail] Faltan variables requeridas en .env: ${missing.join(', ')}`,
    );
    return;
  }

  const toArgIndex = process.argv.indexOf('--to');
  const to =
    (toArgIndex !== -1 ? process.argv[toArgIndex + 1] : undefined) ||
    process.env.VERIFY_MAIL_TO;

  if (!to) {
    console.log(
      `[verify-erp-reset-mail] Configuración válida para modo=${mode}. Para enviar correo de prueba ejecuta: npx ts-node -r tsconfig-paths/register scripts/verify-erp-reset-mail.ts --to tu-correo@ejemplo.com`,
    );
    return;
  }

  const config = new ConfigService(process.env);
  const mailService = new ErpMailService(config);
  const result = await mailService.sendPasswordResetEmail(
    to,
    'demo_verification_token_not_valid',
    'Verificación ERP',
    `verify-${Date.now()}`,
  );
  console.log(
    `[verify-erp-reset-mail] Resultado: status=${result.status} providerMessageId=${result.providerMessageId || 'n/a'}`,
  );
}

main().catch((err) => {
  console.error('[verify-erp-reset-mail] Error:', err?.code || err?.message);
  process.exitCode = 1;
});
