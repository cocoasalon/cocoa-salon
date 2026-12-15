import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import * as crypto from 'node:crypto';
import { Repository } from 'typeorm';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { CLOCK_PORT } from './__testing__/mock-clock';
import type { ClockPort } from './__testing__/mock-clock';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import { CuboTelemetryService } from './cubo-telemetry.service';
import { CuboService } from './cubo.service';

export const CUBO_RECONCILIATION_SLEEP = Symbol('CUBO_RECONCILIATION_SLEEP');

export interface CuboReconciliationBatchSummary {
  skipped: boolean;
  reason?: string;
  processedAttempts: number;
  confirmedCount: number;
  rejectedCount: number;
  manualReviewCount: number;
  deferredCount: number;
  leaseSkippedCount: number;
  reprocessedEvents: number;
}

@Injectable()
export class CuboReconciliationService {
  static readonly DEFAULT_BATCH_SIZE = 20;
  static readonly DEFAULT_CONCURRENCY = 3;
  static readonly DEFAULT_LEASE_MS = 60_000;
  static readonly DEFAULT_STALE_PENDING_MS = 60_000;
  static readonly BASE_BACKOFF_MS = 30_000;
  static readonly MAX_BACKOFF_MS = 3_600_000;

  private readonly logger = new Logger(CuboReconciliationService.name);

  constructor(
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository: Repository<PaymentAttempt>,
    @InjectRepository(PaymentEvent)
    private readonly eventRepository: Repository<PaymentEvent>,
    private readonly cuboService: CuboService,
    private readonly confirmationService: CuboPaymentConfirmationService,
    @Optional()
    private readonly configService?: ConfigService,
    @Optional()
    @Inject(CLOCK_PORT)
    private readonly clock?: ClockPort,
    @Optional()
    @Inject(CUBO_RECONCILIATION_SLEEP)
    private readonly sleepFn?: (ms: number) => Promise<void>,
    @Optional()
    private readonly telemetry?: CuboTelemetryService,
  ) {}

  isEnabled(): boolean {
    const raw =
      this.configService?.get<string>('CUBO_RECONCILIATION_ENABLED') ??
      process.env.CUBO_RECONCILIATION_ENABLED;
    if (process.env.NODE_ENV === 'test' && raw === undefined) {
      return false;
    }
    return String(raw).trim().toLowerCase() === 'true';
  }

  async runScheduledReconciliation(): Promise<CuboReconciliationBatchSummary> {
    if (!this.isEnabled()) {
      return {
        skipped: true,
        reason: 'RECONCILIATION_DISABLED',
        processedAttempts: 0,
        confirmedCount: 0,
        rejectedCount: 0,
        manualReviewCount: 0,
        deferredCount: 0,
        leaseSkippedCount: 0,
        reprocessedEvents: 0,
      };
    }
    return this.runReconciliationBatch();
  }

  async runReconciliationBatch(): Promise<CuboReconciliationBatchSummary> {
    const now = this.clock?.now() ?? new Date();
    const batchSize = this.getBoundedInt(
      'CUBO_RECONCILIATION_BATCH_SIZE',
      CuboReconciliationService.DEFAULT_BATCH_SIZE,
      1,
      100,
    );
    const concurrency = this.getBoundedInt(
      'CUBO_RECONCILIATION_CONCURRENCY',
      CuboReconciliationService.DEFAULT_CONCURRENCY,
      1,
      10,
    );

    const reprocessedEvents = await this.reprocessRetainedEvents(batchSize);

    const stalePendingCutoff = new Date(
      now.getTime() - CuboReconciliationService.DEFAULT_STALE_PENDING_MS,
    );

    const candidates = await this.attemptRepository
      .createQueryBuilder('att')
      .innerJoinAndSelect('att.payment', 'pay')
      .innerJoinAndSelect('pay.order', 'ord')
      .where('pay.paymentMethod = :cuboMethod', {
        cuboMethod: PaymentMethod.CUBO,
      })
      .andWhere("(ord.channel IS NULL OR ord.channel <> 'POS')")
      .andWhere(
        '(att.status IN (:...retryStatuses) OR (att.status = :pendingStatus AND att.createdAt <= :staleCutoff))',
        {
          retryStatuses: [
            PaymentAttemptStatus.ACTIVE,
            PaymentAttemptStatus.UNCERTAIN,
          ],
          pendingStatus: PaymentAttemptStatus.PENDING,
          staleCutoff: stalePendingCutoff,
        },
      )
      .andWhere(
        '(att.nextReconciliationAt IS NULL OR att.nextReconciliationAt <= :now)',
        { now },
      )
      .andWhere(
        '(att.reconciliationLeaseUntil IS NULL OR att.reconciliationLeaseUntil <= :now)',
        { now },
      )
      .orderBy('att.createdAt', 'ASC')
      .take(batchSize)
      .getMany();

    const staleThresholdMinutes =
      this.telemetry?.getStaleThresholdMinutes() ?? 30;
    let uncertainCount = 0;
    for (const candidate of candidates) {
      if (candidate.status === PaymentAttemptStatus.UNCERTAIN) {
        uncertainCount++;
      }
      if (candidate.createdAt) {
        const ageMinutes =
          (now.getTime() - candidate.createdAt.getTime()) / 60_000;
        if (ageMinutes >= staleThresholdMinutes) {
          this.telemetry?.recordStalePaymentDetected(
            candidate.id,
            candidate.payment?.orderId || candidate.paymentId,
            ageMinutes,
          );
        }
      }
    }
    this.telemetry?.setPendingReconciliationCounts(
      uncertainCount,
      reprocessedEvents,
      'reconciliation-batch',
    );

    const summary: CuboReconciliationBatchSummary = {
      skipped: false,
      processedAttempts: 0,
      confirmedCount: 0,
      rejectedCount: 0,
      manualReviewCount: 0,
      deferredCount: 0,
      leaseSkippedCount: 0,
      reprocessedEvents,
    };

    const queue = [...candidates];
    const workerCount = Math.min(concurrency, queue.length);

    const workers = Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const candidate = queue.shift();
        if (!candidate) break;
        await this.reconcileSingleCandidate(candidate, summary);
      }
    });

    await Promise.all(workers);
    return summary;
  }

  private async reconcileSingleCandidate(
    candidate: PaymentAttempt,
    summary: CuboReconciliationBatchSummary,
  ): Promise<void> {
    const now = this.clock?.now() ?? new Date();
    const leaseUntil = new Date(
      now.getTime() + CuboReconciliationService.DEFAULT_LEASE_MS,
    );

    const leaseAcquired = await this.acquireLease(candidate.id, now, leaseUntil);
    if (!leaseAcquired) {
      summary.leaseSkippedCount++;
      return;
    }

    summary.processedAttempts++;

    if (!candidate.paymentIntentToken) {
      candidate.status = PaymentAttemptStatus.UNCERTAIN;
      candidate.failureReason = 'MANUAL_REVIEW_REQUIRED';
      candidate.reconciliationLeaseUntil = null;
      await this.attemptRepository.save(candidate);
      summary.manualReviewCount++;
      return;
    }

    const sleep =
      this.sleepFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    if (process.env.NODE_ENV !== 'test') {
      await sleep(50);
    }

    const correlationId = `recon-${crypto.randomUUID()}`;
    try {
      const normalized = await this.cuboService.queryTransactionByToken(
        candidate.paymentIntentToken,
        correlationId,
      );

      if (
        normalized.normalizedStatus === 'APPROVED' &&
        normalized.contractValidated
      ) {
        const res = await this.confirmationService.confirmAuthorizedPayment({
          normalized,
          correlationId,
        });
        if (res.outcome === 'REVIEW_REQUIRED') {
          summary.manualReviewCount++;
        } else {
          summary.confirmedCount++;
        }
        await this.releaseLease(candidate.id);
        return;
      }

      if (normalized.normalizedStatus === 'REJECTED') {
        await this.confirmationService.handleRejectedPayment({
          paymentIntentToken: candidate.paymentIntentToken,
          referenceId: normalized.referenceId,
          reason: 'RECONCILIATION_REJECTED',
          correlationId,
        });
        summary.rejectedCount++;
        await this.releaseLease(candidate.id);
        return;
      }

      // PENDING o inconcluso -> backoff y liberar lease sin marcar REJECTED
      await this.scheduleBackoff(candidate, now);
      summary.deferredCount++;
    } catch (err: any) {
      const retryAfterSec = Number(err?.retryAfterSeconds || 0);
      await this.scheduleBackoff(candidate, now, retryAfterSec);
      summary.deferredCount++;
      this.logger.warn(
        `cubo_reconciliation_deferred attemptId=${candidate.id} attempts=${candidate.reconciliationAttempts} code=${err?.code || 'TRANSIENT_ERR'}`,
      );
    }
  }

  private async reprocessRetainedEvents(limit: number): Promise<number> {
    const retained = await this.eventRepository.find({
      where: [{ status: 'PENDING_RECONCILIATION' }],
      order: { createdAt: 'ASC' },
      take: limit,
    });

    let reprocessed = 0;
    for (const ev of retained) {
      const identifier =
        typeof ev.rawPayload?.identifier === 'string'
          ? ev.rawPayload.identifier.trim()
          : '';
      if (!identifier) continue;

      const attempt = await this.attemptRepository.findOne({
        where: { paymentIntentToken: identifier },
      });
      if (!attempt) continue;

      ev.attemptId = attempt.id;
      ev.paymentId = attempt.paymentId;
      ev.eventType = `CUBO_WEBHOOK_${String(ev.rawPayload?.status || 'RETAINED')}`;
      await this.eventRepository.save(ev);
      reprocessed++;
    }
    return reprocessed;
  }

  private async acquireLease(
    attemptId: string,
    now: Date,
    leaseUntil: Date,
  ): Promise<boolean> {
    const res = await this.attemptRepository
      .createQueryBuilder()
      .update(PaymentAttempt)
      .set({ reconciliationLeaseUntil: leaseUntil })
      .where('id = :id', { id: attemptId })
      .andWhere(
        '(reconciliation_lease_until IS NULL OR reconciliation_lease_until <= :now)',
        { now },
      )
      .execute();

    return (res?.affected ?? 0) > 0;
  }

  private async releaseLease(attemptId: string): Promise<void> {
    await this.attemptRepository.update(
      { id: attemptId },
      { reconciliationLeaseUntil: null },
    );
  }

  private async scheduleBackoff(
    attempt: PaymentAttempt,
    now: Date,
    retryAfterSeconds = 0,
  ): Promise<void> {
    const nextCount = Number(attempt.reconciliationAttempts || 0) + 1;
    const expDelay = Math.min(
      CuboReconciliationService.BASE_BACKOFF_MS * Math.pow(2, nextCount - 1),
      CuboReconciliationService.MAX_BACKOFF_MS,
    );
    const delayMs =
      retryAfterSeconds > 0
        ? Math.min(
            Math.max(retryAfterSeconds * 1000, expDelay),
            CuboReconciliationService.MAX_BACKOFF_MS,
          )
        : expDelay;

    attempt.reconciliationAttempts = nextCount;
    attempt.nextReconciliationAt = new Date(now.getTime() + delayMs);
    attempt.reconciliationLeaseUntil = null;
    await this.attemptRepository.save(attempt);
  }

  private getBoundedInt(
    envKey: string,
    fallback: number,
    min: number,
    max: number,
  ): number {
    const raw = this.configService?.get<string>(envKey) ?? process.env[envKey];
    if (raw === undefined || raw === null || raw === '') return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed)) return fallback;
    return Math.min(Math.max(parsed, min), max);
  }
}
