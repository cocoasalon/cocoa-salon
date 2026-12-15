import { instanceToPlain } from 'class-transformer';
import { getMetadataArgsStorage } from 'typeorm';
import { PaymentProvider } from '../enums/payment-provider.enum';
import {
  PaymentReceipt,
  PaymentReceiptStatus,
  PaymentReceiptType,
  assertPositiveAmountCents,
  sanitizePaymentReceiptData,
} from './payment-receipt.entity';

describe('BE-CUBO-31: PaymentReceipt Entity & Contract', () => {
  const storage = getMetadataArgsStorage();

  it('define enums PaymentReceiptType (OFFICIAL/INTERNAL) y PaymentReceiptStatus (PENDING/AVAILABLE/ERROR)', () => {
    expect(Object.values(PaymentReceiptType)).toEqual(['OFFICIAL', 'INTERNAL']);
    expect(Object.values(PaymentReceiptStatus)).toEqual([
      'PENDING',
      'AVAILABLE',
      'ERROR',
    ]);
  });

  it('verifica metadata TypeORM: FKs ON DELETE RESTRICT, unicidades e índices explícitos', () => {
    const relations = storage.relations.filter(
      (r) => r.target === PaymentReceipt,
    );
    const paymentRel = relations.find((r) => r.propertyName === 'payment');
    const attemptRel = relations.find(
      (r) => r.propertyName === 'paymentAttempt',
    );
    expect(paymentRel?.options?.onDelete).toBe('RESTRICT');
    expect(attemptRel?.options?.onDelete).toBe('RESTRICT');

    const uniques = storage.uniques.filter((u) => u.target === PaymentReceipt);
    expect(
      uniques.some(
        (u) =>
          u.name === 'UQ_payment_receipts_attempt_type' &&
          Array.isArray(u.columns) &&
          u.columns.includes('paymentAttemptId') &&
          u.columns.includes('receiptType'),
      ),
    ).toBe(true);
    expect(
      uniques.some(
        (u) =>
          u.name === 'UQ_payment_receipts_receipt_number' &&
          Array.isArray(u.columns) &&
          u.columns.includes('receiptNumber'),
      ),
    ).toBe(true);

    const indices = storage.indices.filter((i) => i.target === PaymentReceipt);
    expect(
      indices.some((i) => i.name === 'IDX_payment_receipts_payment_id'),
    ).toBe(true);
    expect(indices.some((i) => i.name === 'IDX_payment_receipts_status')).toBe(
      true,
    );
    expect(
      indices.some((i) => i.name === 'IDX_payment_receipts_reference_id'),
    ).toBe(true);

    const columns = storage.columns.filter((c) => c.target === PaymentReceipt);
    const createdAtCol = columns.find((c) => c.propertyName === 'createdAt');
    const updatedAtCol = columns.find((c) => c.propertyName === 'updatedAt');
    expect(createdAtCol?.options.type).toBe('timestamp with time zone');
    expect(updatedAtCol?.options.type).toBe('timestamp with time zone');
  });

  it('valida montos positivos enteros en centavos', () => {
    expect(assertPositiveAmountCents(4051)).toBe(4051);
    expect(() => assertPositiveAmountCents(0)).toThrow();
    expect(() => assertPositiveAmountCents(-100)).toThrow();
    expect(() => assertPositiveAmountCents(10.5)).toThrow();
  });

  it('sanitiza receiptData JSONB conservando campos permitidos y rechazando PAN, CVV o API keys', () => {
    const clean = sanitizePaymentReceiptData({
      receiptNumber: 'REC-CUBO-001',
      provider: PaymentProvider.CUBO,
      orderNumber: 'A7K29P4Q',
      referenceId: 'cubo_ref_001',
      authorizationCode: 'AUTH001',
      paymentIntentToken: 'pi_cubo_001',
      amountCents: 4051,
      currency: 'USD',
      cardBrand: 'VISA',
      cardLastFour: '4242',
      unknownExtraField: 'ignored',
    });

    expect(clean).toEqual({
      schemaVersion: 1,
      receiptNumber: 'REC-CUBO-001',
      provider: PaymentProvider.CUBO,
      orderNumber: 'A7K29P4Q',
      referenceId: 'cubo_ref_001',
      authorizationCode: 'AUTH001',
      paymentIntentToken: 'pi_cubo_001',
      amountCents: 4051,
      currency: 'USD',
      cardBrand: 'VISA',
      cardLastFour: '4242',
    });
    expect(clean.unknownExtraField).toBeUndefined();

    expect(() =>
      sanitizePaymentReceiptData({ pan: '4111111111111111' }),
    ).toThrow();
    expect(() => sanitizePaymentReceiptData({ cvv: '123' })).toThrow();
    expect(() =>
      sanitizePaymentReceiptData({ cubo_api_key: 'cubo_live_secret' }),
    ).toThrow();
    expect(() =>
      sanitizePaymentReceiptData({
        receiptNumber: '4111 1111 1111 1111',
      }),
    ).toThrow();
  });

  it('excluye storageKey en serialización pública de PaymentReceipt', () => {
    const receipt = new PaymentReceipt();
    receipt.id = '00000000-0000-4000-8000-000000000500';
    receipt.paymentId = '00000000-0000-4000-8000-000000000001';
    receipt.paymentAttemptId = '00000000-0000-4000-8000-000000000010';
    receipt.provider = PaymentProvider.CUBO;
    receipt.receiptType = PaymentReceiptType.INTERNAL;
    receipt.receiptNumber = 'REC-CUBO-001';
    receipt.amountCents = 4051;
    receipt.currency = 'USD';
    receipt.receiptStatus = PaymentReceiptStatus.AVAILABLE;
    receipt.storageKey = 'private/receipts/2026/rec-001.pdf';
    receipt.receiptData = { schemaVersion: 1, receiptNumber: 'REC-CUBO-001' };

    const plain = instanceToPlain(receipt);
    expect(plain.storageKey).toBeUndefined();
    expect(plain.receiptNumber).toBe('REC-CUBO-001');
    expect(plain.amountCents).toBe(4051);
  });
});
