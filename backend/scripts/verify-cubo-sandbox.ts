import * as dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  parseCuboAllowedHosts,
  validateCuboApiUrl,
  validateCuboReturnUrl,
} from '../src/config/cubo.config';
import { CuboLogSanitizer } from '../src/module/payments/providers/cubo/cubo-log-sanitizer';

dotenv.config({ path: join(__dirname, '../.env') });

const SANDBOX_HOST_ALLOWLIST = new Set([
  'sandbox.cubopago.com',
  'api-sandbox.cubopago.com',
]);

function isAuthorizedSandboxHost(hostname: string, extraAllowed: string[]): boolean {
  const lower = hostname.trim().toLowerCase();
  if (lower === 'api.cubopago.com' || lower === 'checkout.cubopago.com') {
    return false;
  }
  if (SANDBOX_HOST_ALLOWLIST.has(lower)) {
    return true;
  }
  return (
    (lower.includes('sandbox') && lower.endsWith('.cubopago.com')) ||
    extraAllowed.some((h) => h.includes('sandbox') && h === lower)
  );
}

async function runSandboxDiagnostic(): Promise<void> {
  const rawBaseUrl = (
    process.env.CUBO_BASE_URL ||
    process.env.CUBO_API_URL ||
    ''
  ).trim();
  const rawApiKey = (process.env.CUBO_API_KEY || '').trim();
  const rawReturnUrl = (process.env.CUBO_RETURN_URL || '').trim();
  const allowedHosts = parseCuboAllowedHosts(process.env.CUBO_ALLOWED_HOSTS);

  if (!rawBaseUrl || !rawApiKey || !rawReturnUrl) {
    console.log(
      JSON.stringify(
        {
          status: 'SANDBOX_CREDENTIALS_NOT_CONFIGURED',
          releaseGate: 'BLOCKED',
          hasBaseUrl: Boolean(rawBaseUrl),
          hasApiKey: Boolean(rawApiKey),
          hasReturnUrl: Boolean(rawReturnUrl),
          message:
            'Credenciales de Sandbox no configuradas en .env local. No se ejecutaron llamadas externas.',
        },
        null,
        2,
      ),
    );
    return;
  }

  const validatedBaseUrl = validateCuboApiUrl(rawBaseUrl, 'development');
  const parsedBase = new URL(validatedBaseUrl);
  if (!isAuthorizedSandboxHost(parsedBase.hostname, allowedHosts)) {
    throw new Error(
      `SANDBOX_HOST_REJECTED: El host ${parsedBase.hostname} no pertenece a la allowlist de Sandbox (producción prohibida).`,
    );
  }

  const validatedReturnUrl = validateCuboReturnUrl(
    rawReturnUrl,
    'development',
    allowedHosts,
  );

  const syntheticOrderId = randomUUID();
  const attemptId = randomUUID();
  const amountCents = 100;

  const createPayload = {
    description: 'Orden sintética diagnóstico Sandbox COCOA',
    amount: amountCents,
    redirectUri: validatedReturnUrl,
    metadata: {
      orderId: syntheticOrderId,
      attemptId,
    },
    clientName: 'Cliente Prueba Sandbox',
    clientEmail: 'cliente.prueba@cocoa.local',
    clientPhone: '+50370000000',
    items: [
      {
        name: 'Producto Diagnóstico Sandbox',
        quantity: 1,
        price: 100,
      },
    ],
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const createRes = await fetch(`${validatedBaseUrl}/api/v1/links/one-use`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': rawApiKey,
        'x-idempotency-key': attemptId,
      },
      body: JSON.stringify(createPayload),
      signal: controller.signal,
      redirect: 'error',
    });

    const createRawText = await createRes.text();
    let createJson: Record<string, any> = {};
    try {
      createJson = JSON.parse(createRawText);
    } catch {
      createJson = { parseError: true };
    }

    const token =
      typeof createJson.paymentIntentToken === 'string'
        ? createJson.paymentIntentToken
        : typeof createJson.identifier === 'string'
          ? createJson.identifier
          : '';

    let queryStatus: number | null = null;
    let queryJson: Record<string, any> | null = null;
    if (token) {
      const queryRes = await fetch(
        `${validatedBaseUrl}/api/v2/transactions/${encodeURIComponent(token)}`,
        {
          method: 'GET',
          headers: { 'X-API-KEY': rawApiKey },
          signal: controller.signal,
          redirect: 'error',
        },
      );
      queryStatus = queryRes.status;
      try {
        queryJson = JSON.parse(await queryRes.text());
      } catch {
        queryJson = { parseError: true };
      }
    }

    console.log(
      JSON.stringify(
        {
          status: 'SANDBOX_DIAGNOSTIC_EXECUTED',
          host: parsedBase.hostname,
          createHttpStatus: createRes.status,
          createResponseSanitized: CuboLogSanitizer.sanitizeObject(createJson),
          queryHttpStatus: queryStatus,
          queryResponseSanitized: queryJson
            ? CuboLogSanitizer.sanitizeObject(queryJson)
            : null,
          maskedToken: CuboLogSanitizer.maskToken(token),
        },
        null,
        2,
      ),
    );
  } finally {
    clearTimeout(timeout);
  }
}

if (require.main === module) {
  runSandboxDiagnostic().catch((err) => {
    console.error(
      CuboLogSanitizer.sanitizeText(err?.message || 'Sandbox check failed', [
        process.env.CUBO_API_KEY || '',
      ]),
    );
    process.exit(1);
  });
}
