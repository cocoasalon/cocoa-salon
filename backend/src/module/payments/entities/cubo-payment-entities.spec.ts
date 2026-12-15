import { instanceToPlain } from 'class-transformer';
import { getMetadataArgsStorage } from 'typeorm';
import { Payment } from './payment.entity';
import { PaymentAttempt, PaymentAttemptStatus } from './payment-attempt.entity';
import { PaymentEvent } from './payment-event.entity';
import { PaymentMethod } from '../enums/payment-method.enum';
import { PaymentProvider } from '../enums/payment-provider.enum';
import { PaymentStatus } from '../enums/payment-status.enum';

const PROHIBITED_PCI_COLUMNS = [
  'pan',
  'cardNumber',
  'card_number',
  'cvv',
  'cvc',
  'cardExpiry',
  'card_expiry',
  'expirationDate',
  'expiration_date',
  'rawCard',
  'raw_card',
];

describe('BE-CUBO-05: Modelo persistente de pagos exclusivos Cubo', () => {
  const storage = getMetadataArgsStorage();

  it('extiende PaymentMethod con CUBO preservando valores históricos y sin tocar PaymentStatus', () => {
    expect(PaymentMethod.CARD).toBe('CARD');
    expect(PaymentMethod.PAY_AT_STORE).toBe('PAY_AT_STORE');
    expect(PaymentMethod.CUBO).toBe('CUBO');

    expect(PaymentStatus.PENDING).toBe('PENDING');
    expect(PaymentStatus.APPROVED).toBe('APPROVED');
    expect(PaymentStatus.FAILED).toBe('FAILED');
  });

  it('Payment preserva @Unique(["orderId"]) y agrega discriminador provider retrocompatible', () => {
    const uniques = storage.uniques.filter((u) => u.target === Payment);
    expect(
      uniques.some(
        (u) => Array.isArray(u.columns) && u.columns.includes('orderId'),
      ),
    ).toBe(true);

    const columns = storage.columns.filter((c) => c.target === Payment);
    const providerCol = columns.find((c) => c.propertyName === 'provider');
    expect(providerCol).toBeDefined();
    expect(providerCol?.options.default).toBe(PaymentProvider.INTERNAL);
    expect(providerCol?.options.name).toBe('provider');
  });

  it('PaymentAttempt define FK RESTRICT a Payment, índices únicos parciales, estados explícitos y excluye redirectUrl', () => {
    expect(Object.values(PaymentAttemptStatus)).toEqual([
      'PENDING',
      'ACTIVE',
      'UNCERTAIN',
      'REJECTED',
      'EXPIRED',
      'SUCCEEDED',
    ]);

    const relations = storage.relations.filter(
      (r) => r.target === PaymentAttempt,
    );
    const paymentRel = relations.find((r) => r.propertyName === 'payment');
    expect(paymentRel?.options?.onDelete).toBe('RESTRICT');

    const indices = storage.indices.filter((i) => i.target === PaymentAttempt);
    expect(
      indices.some(
        (i) =>
          i.name === 'UQ_payment_attempts_payment_intent_token' &&
          i.unique === true &&
          String(i.where).includes('payment_intent_token'),
      ),
    ).toBe(true);

    expect(
      indices.some(
        (i) =>
          i.name === 'UQ_payment_attempts_succeeded_per_payment' &&
          i.unique === true &&
          String(i.where).includes('SUCCEEDED'),
      ),
    ).toBe(true);

    expect(
      indices.some(
        (i) =>
          i.name === 'UQ_payment_attempts_confirmed_reference_id' &&
          i.unique === true &&
          String(i.where).includes('reference_id'),
      ),
    ).toBe(true);

    const attempt = new PaymentAttempt();
    attempt.id = '00000000-0000-4000-8000-000000000010';
    attempt.paymentId = '00000000-0000-4000-8000-000000000001';
    attempt.expectedAmountCents = 4051;
    attempt.currency = 'USD';
    attempt.status = PaymentAttemptStatus.ACTIVE;
    attempt.redirectUrl = 'https://checkout.cubopago.com/session/token-privado';

    const plain = instanceToPlain(attempt);
    expect(plain.redirectUrl).toBeUndefined();
    expect(plain.expectedAmountCents).toBe(4051);
  });

  it('PaymentEvent define eventKey único y FK opcional SET NULL hacia PaymentAttempt y Payment', () => {
    const indices = storage.indices.filter((i) => i.target === PaymentEvent);
    expect(
      indices.some(
        (i) => i.name === 'UQ_payment_events_event_key' && i.unique === true,
      ),
    ).toBe(true);

    const relations = storage.relations.filter(
      (r) => r.target === PaymentEvent,
    );
    const attemptRel = relations.find((r) => r.propertyName === 'attempt');
    const paymentRel = relations.find((r) => r.propertyName === 'payment');
    expect(attemptRel?.options?.onDelete).toBe('SET NULL');
    expect(attemptRel?.options?.nullable).toBe(true);
    expect(paymentRel?.options?.onDelete).toBe('SET NULL');
    expect(paymentRel?.options?.nullable).toBe(true);
  });

  it('cumple PCI-DSS: ninguna entidad de pagos define columnas para PAN, CVV o expiración de tarjeta', () => {
    for (const target of [Payment, PaymentAttempt, PaymentEvent]) {
      const cols = storage.columns.filter((c) => c.target === target);
      for (const col of cols) {
        expect(PROHIBITED_PCI_COLUMNS).not.toContain(col.propertyName);
        expect(PROHIBITED_PCI_COLUMNS).not.toContain(col.options?.name);
      }
    }
  });
});
