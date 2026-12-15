import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CuboLogSanitizer } from './cubo-log-sanitizer';

export type CuboVerificationTelemetryOutcome =
  | 'SUCCEEDED'
  | 'REJECTED'
  | 'PENDING'
  | 'ERROR';

export interface CuboTelemetrySnapshot {
  linkGenerationCount: number;
  linkGenerationLatenciesMs: number[];
  authoritativeVerificationLatenciesMs: number[];
  authoritativeVerificationResults: Record<
    CuboVerificationTelemetryOutcome,
    number
  >;
  uncertainAttemptsCount: number;
  pendingReconciliationEventsCount: number;
  amountMismatchCount: number;
  currencyMismatchCount: number;
  webhookDeduplicatedCount: number;
  alreadyAppliedCount: number;
  stalePaymentsDetectedCount: number;
  stalePaymentThresholdMinutes: number;
}

@Injectable()
export class CuboTelemetryService {
  static readonly DEFAULT_STALE_THRESHOLD_MINUTES = 30;
  private readonly logger = new Logger(CuboTelemetryService.name);

  private linkGenerationLatenciesMs: number[] = [];
  private authoritativeVerificationLatenciesMs: number[] = [];
  private authoritativeVerificationResults: Record<
    CuboVerificationTelemetryOutcome,
    number
  > = {
    SUCCEEDED: 0,
    REJECTED: 0,
    PENDING: 0,
    ERROR: 0,
  };
  private uncertainAttemptsCount = 0;
  private pendingReconciliationEventsCount = 0;
  private amountMismatchCount = 0;
  private currencyMismatchCount = 0;
  private webhookDeduplicatedCount = 0;
  private alreadyAppliedCount = 0;
  private stalePaymentsDetectedCount = 0;

  constructor(
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  getStaleThresholdMinutes(): number {
    const raw =
      this.configService?.get<string | number>(
        'CUBO_STALE_PAYMENT_THRESHOLD_MINUTES',
      ) ?? process.env.CUBO_STALE_PAYMENT_THRESHOLD_MINUTES;
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
    return CuboTelemetryService.DEFAULT_STALE_THRESHOLD_MINUTES;
  }

  recordLinkGeneration(
    durationMs: number,
    correlationId: string,
    outcome: 'AVAILABLE' | 'REJECTED' | 'UNCERTAIN' | 'ERROR',
  ): void {
    this.pushBounded(this.linkGenerationLatenciesMs, Math.max(0, durationMs));
    this.logger.log(
      JSON.stringify({
        event: 'cubo_link_generation_metric',
        correlationId,
        durationMs: Math.max(0, durationMs),
        outcome,
      }),
    );
  }

  recordAuthoritativeVerification(
    durationMs: number,
    result: CuboVerificationTelemetryOutcome,
    correlationId: string,
  ): void {
    this.pushBounded(
      this.authoritativeVerificationLatenciesMs,
      Math.max(0, durationMs),
    );
    this.authoritativeVerificationResults[result] =
      (this.authoritativeVerificationResults[result] || 0) + 1;
    this.logger.log(
      JSON.stringify({
        event: 'cubo_authoritative_verification_metric',
        correlationId,
        durationMs: Math.max(0, durationMs),
        result,
      }),
    );
  }

  recordUncertainAttempt(correlationId: string, delta = 1): void {
    this.uncertainAttemptsCount += delta;
    this.logger.warn(
      JSON.stringify({
        event: 'cubo_uncertain_attempt_metric',
        correlationId,
        uncertainAttemptsCount: this.uncertainAttemptsCount,
      }),
    );
  }

  setPendingReconciliationCounts(
    uncertainAttempts: number,
    pendingEvents: number,
    correlationId: string,
  ): void {
    this.uncertainAttemptsCount = Math.max(0, uncertainAttempts);
    this.pendingReconciliationEventsCount = Math.max(0, pendingEvents);
    this.logger.log(
      JSON.stringify({
        event: 'cubo_reconciliation_backlog_metric',
        correlationId,
        uncertainAttemptsCount: this.uncertainAttemptsCount,
        pendingReconciliationEventsCount: this.pendingReconciliationEventsCount,
      }),
    );
  }

  recordAmountMismatch(correlationId: string): void {
    this.amountMismatchCount += 1;
    this.logger.warn(
      JSON.stringify({
        event: 'cubo_amount_mismatch_metric',
        correlationId,
        amountMismatchCount: this.amountMismatchCount,
      }),
    );
  }

  recordCurrencyMismatch(correlationId: string): void {
    this.currencyMismatchCount += 1;
    this.logger.warn(
      JSON.stringify({
        event: 'cubo_currency_mismatch_metric',
        correlationId,
        currencyMismatchCount: this.currencyMismatchCount,
      }),
    );
  }

  recordWebhookDeduplicated(correlationId: string): void {
    this.webhookDeduplicatedCount += 1;
    this.logger.log(
      JSON.stringify({
        event: 'cubo_webhook_deduplicated_metric',
        correlationId,
        webhookDeduplicatedCount: this.webhookDeduplicatedCount,
      }),
    );
  }

  recordAlreadyApplied(correlationId: string): void {
    this.alreadyAppliedCount += 1;
    this.logger.log(
      JSON.stringify({
        event: 'cubo_already_applied_metric',
        correlationId,
        alreadyAppliedCount: this.alreadyAppliedCount,
      }),
    );
  }

  recordStalePaymentDetected(
    correlationId: string,
    orderId: string,
    ageMinutes: number,
  ): void {
    this.stalePaymentsDetectedCount += 1;
    this.logger.warn(
      JSON.stringify(
        CuboLogSanitizer.sanitizeObject({
          event: 'cubo_stale_payment_alert',
          correlationId,
          orderId,
          ageMinutes: Math.round(ageMinutes),
          thresholdMinutes: this.getStaleThresholdMinutes(),
        }),
      ),
    );
  }

  getSnapshot(): CuboTelemetrySnapshot {
    return {
      linkGenerationCount: this.linkGenerationLatenciesMs.length,
      linkGenerationLatenciesMs: [...this.linkGenerationLatenciesMs],
      authoritativeVerificationLatenciesMs: [
        ...this.authoritativeVerificationLatenciesMs,
      ],
      authoritativeVerificationResults: {
        ...this.authoritativeVerificationResults,
      },
      uncertainAttemptsCount: this.uncertainAttemptsCount,
      pendingReconciliationEventsCount: this.pendingReconciliationEventsCount,
      amountMismatchCount: this.amountMismatchCount,
      currencyMismatchCount: this.currencyMismatchCount,
      webhookDeduplicatedCount: this.webhookDeduplicatedCount,
      alreadyAppliedCount: this.alreadyAppliedCount,
      stalePaymentsDetectedCount: this.stalePaymentsDetectedCount,
      stalePaymentThresholdMinutes: this.getStaleThresholdMinutes(),
    };
  }

  private pushBounded(arr: number[], value: number): void {
    arr.push(value);
    if (arr.length > 500) {
      arr.shift();
    }
  }
}
