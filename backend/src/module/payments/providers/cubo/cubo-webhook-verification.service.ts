import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import { CuboTelemetryService } from './cubo-telemetry.service';
import { CuboService } from './cubo.service';

export const CUBO_BACKOFF_SLEEP = Symbol('CUBO_BACKOFF_SLEEP');

export type CuboVerificationOutcome =
  | 'VERIFIED_APPROVED'
  | 'VERIFIED_REJECTED'
  | 'DISCREPANCY_REVIEW'
  | 'PENDING_RECONCILIATION'
  | 'UNASSOCIATED';

export interface CuboWebhookVerificationResult {
  outcome: CuboVerificationOutcome;
  verified: boolean;
  attemptId?: string;
  paymentId?: string;
  orderId?: string;
  referenceId?: string | null;
  authorizationCode?: string | null;
  amountCents?: number | null;
  reason?: string;
}

@Injectable()
export class CuboWebhookVerificationService {
  static readonly MAX_QUERY_ATTEMPTS = 3;
  static readonly BASE_BACKOFF_MS = 150;
  static readonly RECONCILIATION_TTL_HOURS = 24;

  private readonly logger = new Logger(CuboWebhookVerificationService.name);

  constructor(
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository: Repository<PaymentAttempt>,
    @InjectRepository(PaymentEvent)
    private readonly eventRepository: Repository<PaymentEvent>,
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    private readonly cuboService: CuboService,
    @Optional()
    private readonly confirmationService?: CuboPaymentConfirmationService,
    @Optional()
    @Inject(CUBO_BACKOFF_SLEEP)
    private readonly sleepFn?: (ms: number) => Promise<void>,
    @Optional()
    private readonly telemetry?: CuboTelemetryService,
  ) {}

  async verifyPersistedEvent(
    event: PaymentEvent,
  ): Promise<CuboWebhookVerificationResult> {
    const raw = (event.rawPayload || {}) as Record<string, unknown>;
    const identifier =
      typeof raw.identifier === 'string' ? raw.identifier.trim() : '';
    const webhookStatus =
      typeof raw.status === 'string' ? raw.status.trim().toUpperCase() : '';
    const webhookAmount = typeof raw.amount === 'number' ? raw.amount : null;
    const webhookReferenceId =
      typeof raw.referenceId === 'string' ? raw.referenceId.trim() : null;
    const metadataUntrusted = (raw.metadataUntrusted ??
      raw.metadata ??
      null) as Record<string, unknown> | null;

    if (!identifier) {
      return this.markUnassociated(event, 'MISSING_IDENTIFIER');
    }

    // 1. Correlación estricta EXCLUSIVAMENTE por paymentIntentToken (nunca por metadata.orderId)
    const attempt = await this.attemptRepository.findOne({
      where: { paymentIntentToken: identifier },
      relations: ['payment', 'payment.order'],
    });

    if (!attempt || !attempt.payment || !attempt.payment.orderId) {
      return this.markUnassociated(event, 'ATTEMPT_NOT_FOUND');
    }

    const payment = attempt.payment;
    const order = payment.order;

    // 2. Validar método CUBO y canal E-commerce (nunca POS)
    if (
      payment.paymentMethod !== PaymentMethod.CUBO ||
      order?.channel === 'POS'
    ) {
      return this.markDiscrepancy(
        event,
        attempt,
        'INVALID_CHANNEL_OR_PAYMENT_METHOD',
      );
    }

    // 3. Validar metadata como pista secundaria (contradicción bloquea aprobación)
    if (metadataUntrusted) {
      const hintOrderId =
        typeof metadataUntrusted.orderId === 'string'
          ? metadataUntrusted.orderId.trim()
          : null;
      const hintAttemptId =
        typeof metadataUntrusted.attemptId === 'string'
          ? metadataUntrusted.attemptId.trim()
          : null;

      if (
        (hintOrderId && hintOrderId !== payment.orderId) ||
        (hintAttemptId && hintAttemptId !== attempt.id)
      ) {
        return this.markDiscrepancy(event, attempt, 'METADATA_HINT_MISMATCH');
      }
    }

    // 4. Validar monto del webhook contra expectedAmountCents
    if (webhookAmount !== attempt.expectedAmountCents) {
      this.telemetry?.recordAmountMismatch(event.eventKey);
      this.telemetry?.recordUncertainAttempt(event.eventKey);
      return this.markDiscrepancy(event, attempt, 'WEBHOOK_AMOUNT_MISMATCH');
    }

    // 5. Consulta autoritativa contra Cubo con reintentos y backoff acotado
    const queryStart = Date.now();
    const queryResult = await this.queryWithBoundedBackoff(
      attempt.paymentIntentToken!,
      event.eventKey,
    );
    const queryDurationMs = Date.now() - queryStart;

    if (!queryResult.ok) {
      this.telemetry?.recordAuthoritativeVerification(
        queryDurationMs,
        'ERROR',
        event.eventKey,
      );
      event.status = 'PENDING_RECONCILIATION';
      await this.eventRepository.save(event);
      return {
        outcome: 'PENDING_RECONCILIATION',
        verified: false,
        attemptId: attempt.id,
        paymentId: attempt.paymentId,
        orderId: payment.orderId,
        reason: 'AUTHORITATIVE_QUERY_UNAVAILABLE',
      };
    }

    const normalized = queryResult.data;

    if (normalized.inconclusive || normalized.normalizedStatus === 'PENDING') {
      this.telemetry?.recordAuthoritativeVerification(
        queryDurationMs,
        'PENDING',
        event.eventKey,
      );
      event.status = 'PENDING_RECONCILIATION';
      await this.eventRepository.save(event);
      return {
        outcome: 'PENDING_RECONCILIATION',
        verified: false,
        attemptId: attempt.id,
        paymentId: attempt.paymentId,
        orderId: payment.orderId,
        reason: 'AUTHORITATIVE_STATUS_PENDING',
      };
    }

    this.telemetry?.recordAuthoritativeVerification(
      queryDurationMs,
      normalized.normalizedStatus === 'APPROVED' ? 'SUCCEEDED' : 'REJECTED',
      event.eventKey,
    );

    // 6. Validaciones financieras y de coherencia entre webhook y consulta autoritativa
    if (normalized.currency && normalized.currency !== 'USD') {
      this.telemetry?.recordCurrencyMismatch(event.eventKey);
      this.telemetry?.recordUncertainAttempt(event.eventKey);
      return this.markDiscrepancy(
        event,
        attempt,
        normalized.mismatchReason || 'AUTHORITATIVE_CURRENCY_MISMATCH',
      );
    }

    if (normalized.amountCents !== attempt.expectedAmountCents) {
      this.telemetry?.recordAmountMismatch(event.eventKey);
      this.telemetry?.recordUncertainAttempt(event.eventKey);
      return this.markDiscrepancy(
        event,
        attempt,
        normalized.mismatchReason || 'AUTHORITATIVE_FINANCIAL_MISMATCH',
      );
    }

    if (normalized.normalizedStatus === 'APPROVED') {
      if (!normalized.contractValidated) {
        return this.markDiscrepancy(
          event,
          attempt,
          normalized.mismatchReason || 'CONTRACT_NOT_VALIDATED',
        );
      }

      if (webhookStatus === 'REJECTED') {
        return this.markDiscrepancy(event, attempt, 'WEBHOOK_STATUS_CONFLICT');
      }

      if (
        !normalized.referenceId ||
        (webhookReferenceId && webhookReferenceId !== normalized.referenceId)
      ) {
        return this.markDiscrepancy(event, attempt, 'REFERENCE_ID_MISMATCH');
      }

      const duplicateRefAttempt = await this.attemptRepository.findOne({
        where: {
          referenceId: normalized.referenceId,
          paymentId: Not(attempt.paymentId),
        },
      });
      const duplicateRefPayment = await this.paymentRepository.findOne({
        where: [
          {
            externalReference: normalized.referenceId,
            id: Not(attempt.paymentId),
          },
          {
            transactionId: normalized.referenceId,
            id: Not(attempt.paymentId),
          },
        ],
      });

      if (duplicateRefAttempt || duplicateRefPayment) {
        return this.markDiscrepancy(event, attempt, 'DUPLICATE_REFERENCE_ID');
      }

      if (this.confirmationService) {
        const confirmation =
          await this.confirmationService.confirmAuthorizedPayment({
            normalized,
            event,
            correlationId: event.eventKey,
          });
        if (confirmation.outcome === 'REVIEW_REQUIRED') {
          return {
            outcome: 'DISCREPANCY_REVIEW',
            verified: false,
            attemptId: attempt.id,
            paymentId: attempt.paymentId,
            orderId: payment.orderId,
            reason: confirmation.reason,
          };
        }
      } else {
        event.status = 'VERIFIED_APPROVED';
        await this.eventRepository.save(event);
      }

      return {
        outcome: 'VERIFIED_APPROVED',
        verified: true,
        attemptId: attempt.id,
        paymentId: attempt.paymentId,
        orderId: payment.orderId,
        referenceId: normalized.referenceId,
        authorizationCode: normalized.authorizationCode,
        amountCents: normalized.amountCents,
      };
    }

    // normalized.normalizedStatus === 'REJECTED'
    if (webhookStatus === 'SUCCEEDED') {
      return this.markDiscrepancy(event, attempt, 'WEBHOOK_STATUS_CONFLICT');
    }

    if (this.confirmationService) {
      await this.confirmationService.handleRejectedPayment({
        paymentIntentToken: attempt.paymentIntentToken!,
        referenceId: normalized.referenceId,
        reason: 'GATEWAY_REJECTED',
        event,
        correlationId: event.eventKey,
      });
    } else {
      event.status = 'VERIFIED_REJECTED';
      await this.eventRepository.save(event);
    }

    return {
      outcome: 'VERIFIED_REJECTED',
      verified: true,
      attemptId: attempt.id,
      paymentId: attempt.paymentId,
      orderId: payment.orderId,
      referenceId: normalized.referenceId,
    };
  }

  private async queryWithBoundedBackoff(
    token: string,
    correlationId: string,
  ): Promise<
    | {
        ok: true;
        data: Awaited<ReturnType<CuboService['queryTransactionByToken']>>;
      }
    | { ok: false }
  > {
    const sleep =
      this.sleepFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    for (
      let attemptNum = 1;
      attemptNum <= CuboWebhookVerificationService.MAX_QUERY_ATTEMPTS;
      attemptNum++
    ) {
      try {
        const data = await this.cuboService.queryTransactionByToken(
          token,
          correlationId,
        );
        return { ok: true, data };
      } catch (err: any) {
        const isTransient =
          err instanceof ServiceUnavailableException ||
          err?.status === 408 ||
          err?.status === 429 ||
          (typeof err?.status === 'number' && err.status >= 500);

        if (
          !isTransient ||
          attemptNum >= CuboWebhookVerificationService.MAX_QUERY_ATTEMPTS
        ) {
          this.logger.warn(
            `cubo_webhook_query_exhausted eventKey=${correlationId} attempts=${attemptNum}`,
          );
          return { ok: false };
        }

        const delayMs =
          CuboWebhookVerificationService.BASE_BACKOFF_MS *
          Math.pow(2, attemptNum - 1);
        await sleep(delayMs);
      }
    }

    return { ok: false };
  }

  private async markUnassociated(
    event: PaymentEvent,
    reason: string,
  ): Promise<CuboWebhookVerificationResult> {
    event.attemptId = null;
    event.paymentId = null;
    event.eventType = 'CUBO_WEBHOOK_UNASSOCIATED';
    event.status = 'PENDING_RECONCILIATION';
    event.rawPayload = {
      ...(event.rawPayload || {}),
      reconciliationReason: reason,
      reconciliationExpiresAt: new Date(
        Date.now() +
          CuboWebhookVerificationService.RECONCILIATION_TTL_HOURS * 3600 * 1000,
      ).toISOString(),
    };
    await this.eventRepository.save(event);

    return {
      outcome: 'UNASSOCIATED',
      verified: false,
      reason,
    };
  }

  private async markDiscrepancy(
    event: PaymentEvent,
    attempt: PaymentAttempt,
    reason: string,
  ): Promise<CuboWebhookVerificationResult> {
    attempt.status = PaymentAttemptStatus.UNCERTAIN;
    await this.attemptRepository.save(attempt);

    event.eventType = 'CUBO_WEBHOOK_DISCREPANCY_REVIEW';
    event.status = 'DISCREPANCY_REVIEW';
    event.rawPayload = {
      ...(event.rawPayload || {}),
      discrepancyReason: reason,
    };
    await this.eventRepository.save(event);

    this.logger.warn(
      `cubo_webhook_discrepancy eventKey=${event.eventKey} attemptId=${attempt.id} reason=${reason}`,
    );

    return {
      outcome: 'DISCREPANCY_REVIEW',
      verified: false,
      attemptId: attempt.id,
      paymentId: attempt.paymentId,
      orderId: attempt.payment?.orderId,
      reason,
    };
  }
}
