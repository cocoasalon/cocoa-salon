/**
 * Constantes de eventos de dominio para el módulo de órdenes.
 * BE-ADM-NOT-05: Publicar ORDER_STATUS_CHANGED una sola vez
 */
export const ORDER_STATUS_CHANGED = 'order.status_changed';
export const ORDER_RECEIVED_PENDING_PAYMENT = 'order.received_pending_payment';
export const ORDER_PAYMENT_APPROVED = 'order.payment_approved';
export const ORDER_PAYMENT_REJECTED = 'order.payment_rejected';

const FORBIDDEN_OUTBOX_KEYS = new Set([
  'paymentIntentToken',
  'paymentUrl',
  'redirectUrl',
  'CUBO_API_KEY',
  'cuboApiKey',
  'apiKey',
  'xApiKey',
  'guestOrderAccessToken',
  'guestOrderAccessTokenHash',
  'cardNumber',
  'pan',
  'cvv',
  'cardToken',
  'authorization',
]);

export function sanitizeOrderEventPayload(
  payload: Record<string, any>,
): Record<string, any> {
  if (!payload || typeof payload !== 'object') {
    return {};
  }
  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (FORBIDDEN_OUTBOX_KEYS.has(key)) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}
