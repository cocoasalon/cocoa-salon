export type CuboWebhookEventStatus = 'SUCCEEDED' | 'REJECTED';

export interface CuboWebhookCurrency {
  iso: string;
  symbol?: string;
  name?: string;
}

export interface CuboWebhookMetadata {
  orderId: string;
  attemptId: string;
}

export interface CuboWebhookPayload {
  event: 'PAYMENT_SUCCEEDED' | 'PAYMENT_REJECTED';
  status: CuboWebhookEventStatus;
  paymentIntentToken: string;
  referenceId: string;
  authorizationCode?: string;
  rejectionCode?: string;
  rejectionReason?: string;
  amount: string;
  currency: CuboWebhookCurrency;
  metadata: CuboWebhookMetadata;
  occurredAt: string;
}

export const CUBO_WEBHOOK_SUCCEEDED_FIXTURE: CuboWebhookPayload = {
  event: 'PAYMENT_SUCCEEDED',
  status: 'SUCCEEDED',
  paymentIntentToken: 'pi_cubo_fixture_succeeded_001',
  referenceId: 'cubo_ref_fixture_001',
  authorizationCode: 'AUTH001',
  amount: '40.51',
  currency: {
    iso: 'USD',
    symbol: '$',
    name: 'US Dollar',
  },
  metadata: {
    orderId: '00000000-0000-4000-8000-000000000101',
    attemptId: '00000000-0000-4000-8000-000000000201',
  },
  occurredAt: '2026-12-15T16:00:00.000Z',
};

export const CUBO_WEBHOOK_REJECTED_FIXTURE: CuboWebhookPayload = {
  event: 'PAYMENT_REJECTED',
  status: 'REJECTED',
  paymentIntentToken: 'pi_cubo_fixture_rejected_002',
  referenceId: 'cubo_ref_fixture_002',
  rejectionCode: 'INSUFFICIENT_FUNDS',
  rejectionReason: 'Transacción rechazada por el emisor en sandbox.',
  amount: '40.01',
  currency: {
    iso: 'USD',
    symbol: '$',
    name: 'US Dollar',
  },
  metadata: {
    orderId: '00000000-0000-4000-8000-000000000102',
    attemptId: '00000000-0000-4000-8000-000000000202',
  },
  occurredAt: '2026-12-15T16:05:00.000Z',
};
