import {
  CUBO_WEBHOOK_REJECTED_FIXTURE,
  CUBO_WEBHOOK_SUCCEEDED_FIXTURE,
} from '../fixtures/cubo-webhooks.fixture';

export const CUBO_LINK_RESPONSES = {
  valid: {
    paymentIntentToken: 'pi_cubo_fixture_001',
    amount: '40.51',
    currency: { iso: 'USD', symbol: '$', name: 'US Dollar' },
    cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_cubo_fixture_001',
    startingDate: '2026-12-15T16:00:00.000Z',
    endingDate: '2026-12-15T16:15:00.000Z',
  },
  unauthorizedDomain: {
    paymentIntentToken: 'pi_cubo_fixture_002',
    amount: '40.51',
    currency: { iso: 'USD' },
    cuboRedirectUri: 'https://evil.example.com/phishing',
  },
  amountMismatch: {
    paymentIntentToken: 'pi_cubo_fixture_003',
    amount: '99.99',
    currency: { iso: 'USD' },
    cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_cubo_fixture_003',
  },
  currencyMismatch: {
    paymentIntentToken: 'pi_cubo_fixture_004',
    amount: '40.51',
    currency: { iso: 'EUR' },
    cuboRedirectUri: 'https://checkout.cubopago.com/link/pi_cubo_fixture_004',
  },
  malformedRaw: '<html>502 Bad Gateway</html>',
};

export const CUBO_QUERY_RESPONSES = {
  succeeded: {
    status: 'SUCCEEDED',
    paymentIntentToken: 'pi_cubo_fixture_001',
    referenceId: 'cubo_ref_fixture_001',
    authorizationCode: 'AUTH001',
    amount: '40.51',
    currency: { iso: 'USD' },
    processedAt: '2026-12-15T16:02:00.000Z',
  },
  rejected: {
    status: 'REJECTED',
    paymentIntentToken: 'pi_cubo_fixture_001',
    rejectionCode: 'INSUFFICIENT_FUNDS',
  },
  pending: {
    status: 'PENDING',
    paymentIntentToken: 'pi_cubo_fixture_001',
  },
  notFoundStatus: 404,
};

export const CUBO_WEBHOOK_FIXTURES = {
  succeeded: CUBO_WEBHOOK_SUCCEEDED_FIXTURE,
  rejected: CUBO_WEBHOOK_REJECTED_FIXTURE,
};
