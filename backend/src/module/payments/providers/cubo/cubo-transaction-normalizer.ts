import { Injectable } from '@nestjs/common';
import Decimal from 'decimal.js';
import { CuboProviderError } from './cubo-payment-provider.interface';

export type NormalizedCuboStatus = 'APPROVED' | 'REJECTED' | 'PENDING';

export interface NormalizedCuboTransaction {
  normalizedStatus: NormalizedCuboStatus;
  providerStatus: string;
  paymentIntentToken: string;
  referenceId: string | null;
  authorizationCode: string | null;
  amountCents: number | null;
  currency: string | null;
  processedAt: Date | null;
  contractValidated: boolean;
  mismatchReason?: string;
}

export interface ExpectedCuboAttemptContext {
  paymentIntentToken: string;
  expectedAmountCents: number;
  expectedCurrency?: string;
}

function parseAmountCents(rawAmount: unknown): number | null {
  if (typeof rawAmount === 'number') {
    if (Number.isInteger(rawAmount) && rawAmount > 0) {
      return rawAmount;
    }
    return null;
  }

  if (typeof rawAmount === 'string') {
    const trimmed = rawAmount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
      return null;
    }
    const cents = new Decimal(trimmed)
      .mul(100)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
    return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
  }

  return null;
}

function parseCurrencyIso(rawCurrency: unknown): string | null {
  if (typeof rawCurrency === 'string') {
    const iso = rawCurrency.trim().toUpperCase();
    return iso || null;
  }
  if (
    typeof rawCurrency === 'object' &&
    rawCurrency !== null &&
    'iso' in rawCurrency &&
    typeof (rawCurrency as any).iso === 'string'
  ) {
    const iso = (rawCurrency as any).iso.trim().toUpperCase();
    return iso || null;
  }
  return null;
}

function parseProcessedAt(raw: Record<string, unknown>): Date | null {
  const candidate = raw.processedAt ?? raw.occurredAt ?? raw.confirmedAt;
  if (typeof candidate !== 'string' || !candidate.trim()) return null;
  const dt = new Date(candidate);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export function normalizeCuboTransaction(
  raw: unknown,
  expected: ExpectedCuboAttemptContext,
  correlationId = 'normalizer',
): NormalizedCuboTransaction {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new CuboProviderError({
      code: 'CUBO_INVALID_RESPONSE',
      httpStatus: null,
      category: 'uncertain',
      correlationId,
      message: 'La respuesta de consulta de Cubo no es un objeto JSON válido.',
    });
  }

  const obj = raw as Record<string, unknown>;
  const providerStatus =
    typeof obj.status === 'string' ? obj.status.trim().toUpperCase() : '';

  if (!providerStatus) {
    throw new CuboProviderError({
      code: 'CUBO_INVALID_RESPONSE',
      httpStatus: null,
      category: 'uncertain',
      correlationId,
      message: 'La respuesta de consulta de Cubo carece de campo status.',
    });
  }

  const paymentIntentToken =
    typeof obj.paymentIntentToken === 'string' && obj.paymentIntentToken.trim()
      ? obj.paymentIntentToken.trim()
      : typeof obj.identifier === 'string' && obj.identifier.trim()
        ? obj.identifier.trim()
        : '';

  const referenceId =
    typeof obj.referenceId === 'string' && obj.referenceId.trim()
      ? obj.referenceId.trim()
      : typeof obj.id === 'string' && obj.id.trim()
        ? obj.id.trim()
        : null;

  const authorizationCode =
    typeof obj.authorizationCode === 'string' && obj.authorizationCode.trim()
      ? obj.authorizationCode.trim()
      : null;

  const amountCents = parseAmountCents(obj.amount);
  const currency = parseCurrencyIso(obj.currency);
  const processedAt = parseProcessedAt(obj);
  const expectedCurrency = (expected.expectedCurrency || 'USD')
    .trim()
    .toUpperCase();

  if (providerStatus === 'SUCCEEDED') {
    if (!referenceId) {
      return {
        normalizedStatus: 'PENDING',
        providerStatus,
        paymentIntentToken,
        referenceId: null,
        authorizationCode,
        amountCents,
        currency,
        processedAt,
        contractValidated: false,
        mismatchReason: 'MISSING_REFERENCE_ID',
      };
    }

    if (currency !== expectedCurrency) {
      return {
        normalizedStatus: 'PENDING',
        providerStatus,
        paymentIntentToken,
        referenceId,
        authorizationCode,
        amountCents,
        currency,
        processedAt,
        contractValidated: false,
        mismatchReason: 'CURRENCY_MISMATCH',
      };
    }

    if (amountCents === null || amountCents !== expected.expectedAmountCents) {
      return {
        normalizedStatus: 'PENDING',
        providerStatus,
        paymentIntentToken,
        referenceId,
        authorizationCode,
        amountCents,
        currency,
        processedAt,
        contractValidated: false,
        mismatchReason: 'AMOUNT_MISMATCH',
      };
    }

    if (
      !paymentIntentToken ||
      paymentIntentToken !== expected.paymentIntentToken
    ) {
      return {
        normalizedStatus: 'PENDING',
        providerStatus,
        paymentIntentToken,
        referenceId,
        authorizationCode,
        amountCents,
        currency,
        processedAt,
        contractValidated: false,
        mismatchReason: 'TOKEN_MISMATCH',
      };
    }

    return {
      normalizedStatus: 'APPROVED',
      providerStatus,
      paymentIntentToken,
      referenceId,
      authorizationCode,
      amountCents,
      currency,
      processedAt,
      contractValidated: true,
    };
  }

  if (
    providerStatus === 'REJECTED' ||
    providerStatus === 'FAILED' ||
    providerStatus === 'DECLINED'
  ) {
    return {
      normalizedStatus: 'REJECTED',
      providerStatus,
      paymentIntentToken: paymentIntentToken || expected.paymentIntentToken,
      referenceId,
      authorizationCode,
      amountCents,
      currency,
      processedAt,
      contractValidated: true,
    };
  }

  // Estados intermedios o desconocidos nunca aprueban ni rechazan definitivamente
  return {
    normalizedStatus: 'PENDING',
    providerStatus,
    paymentIntentToken: paymentIntentToken || expected.paymentIntentToken,
    referenceId,
    authorizationCode,
    amountCents,
    currency,
    processedAt,
    contractValidated: false,
  };
}

@Injectable()
export class CuboTransactionNormalizer {
  normalize(
    raw: unknown,
    expected: ExpectedCuboAttemptContext,
    correlationId = 'normalizer',
  ): NormalizedCuboTransaction {
    return normalizeCuboTransaction(raw, expected, correlationId);
  }
}
