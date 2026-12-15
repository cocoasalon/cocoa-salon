import { EntityManager } from 'typeorm';

export const PAYMENT_COMPLETION_PORT = Symbol('PAYMENT_COMPLETION_PORT');

export interface PaymentCompletionEvent {
  orderId: string;
  paymentId: string;
  attemptId: string;
  status: 'APPROVED' | 'REJECTED';
  referenceId?: string | null;
  authorizationCode?: string | null;
  processedAt?: Date | null;
  reason?: string;
  manager?: EntityManager;
  correlationId?: string;
}

export interface PaymentCompletionPort {
  onPaymentCompleted(event: PaymentCompletionEvent): Promise<void>;
}
