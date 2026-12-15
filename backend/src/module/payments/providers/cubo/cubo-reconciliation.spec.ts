import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { CLOCK_PORT, MockClock } from './__testing__/mock-clock';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import {
  CUBO_RECONCILIATION_SLEEP,
  CuboReconciliationService,
} from './cubo-reconciliation.service';
import { CuboService } from './cubo.service';

describe('BE-CUBO-21: Conciliación de pagos pendientes y eventos no resueltos', () => {
  const fixedNow = '2026-12-15T18:00:00.000Z';
  let clock: MockClock;
  let attempts: PaymentAttempt[];
  let retainedEvents: PaymentEvent[];
  let mockAttemptRepo: any;
  let mockEventRepo: any;
  let mockCuboService: { queryTransactionByToken: jest.Mock };
  let mockConfirmationService: {
    confirmAuthorizedPayment: jest.Mock;
    handleRejectedPayment: jest.Mock;
  };
  let service: CuboReconciliationService;

  beforeEach(async () => {
    clock = new MockClock(fixedNow);
    attempts = [];
    retainedEvents = [];

    mockAttemptRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        return (
          attempts.find(
            (a) => a.paymentIntentToken === where?.paymentIntentToken,
          ) ?? null
        );
      }),
      save: jest.fn().mockImplementation(async (entity: PaymentAttempt) => {
        const idx = attempts.findIndex((a) => a.id === entity.id);
        if (idx >= 0) attempts[idx] = entity;
        else attempts.push(entity);
        return entity;
      }),
      update: jest
        .fn()
        .mockImplementation(async (where: any, data: Partial<PaymentAttempt>) => {
          const att = attempts.find((a) => a.id === where.id);
          if (att) Object.assign(att, data);
          return { affected: att ? 1 : 0 };
        }),
      createQueryBuilder: jest.fn().mockImplementation(() => {
        let targetId: string | undefined;
        let leaseData: any;
        const qb: any = {
          innerJoinAndSelect: jest.fn().mockReturnThis(),
          where: jest.fn().mockImplementation((_sql: string, params: any) => {
            if (params?.id) targetId = params.id;
            return qb;
          }),
          andWhere: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          take: jest.fn().mockReturnThis(),
          update: jest.fn().mockReturnThis(),
          set: jest.fn().mockImplementation((d: any) => {
            leaseData = d;
            return qb;
          }),
          getMany: jest.fn().mockImplementation(async () => [...attempts]),
          execute: jest.fn().mockImplementation(async () => {
            const att = attempts.find((a) => a.id === targetId);
            if (
              !att ||
              (att.reconciliationLeaseUntil &&
                att.reconciliationLeaseUntil > clock.now())
            ) {
              return { affected: 0 };
            }
            Object.assign(att, leaseData);
            return { affected: 1 };
          }),
        };
        return qb;
      }),
    };

    mockEventRepo = {
      find: jest.fn().mockImplementation(async () => [...retainedEvents]),
      save: jest.fn().mockImplementation(async (ev: PaymentEvent) => ev),
    };

    mockCuboService = {
      queryTransactionByToken: jest.fn(),
    };

    mockConfirmationService = {
      confirmAuthorizedPayment: jest.fn().mockResolvedValue({
        outcome: 'CONFIRMED',
        idempotent: false,
      }),
      handleRejectedPayment: jest.fn().mockResolvedValue({
        outcome: 'REJECTED',
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CuboReconciliationService,
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: mockAttemptRepo,
        },
        {
          provide: getRepositoryToken(PaymentEvent),
          useValue: mockEventRepo,
        },
        { provide: CuboService, useValue: mockCuboService },
        {
          provide: CuboPaymentConfirmationService,
          useValue: mockConfirmationService,
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue(undefined) },
        },
        { provide: CLOCK_PORT, useValue: clock },
        { provide: CUBO_RECONCILIATION_SLEEP, useValue: async () => undefined },
      ],
    }).compile();

    service = module.get(CuboReconciliationService);
  });

  it('recupera pago SUCCEEDED en Cubo sin webhook y ejecuta confirmación atómica idempotente', async () => {
    attempts.push({
      id: 'att-recon-1',
      paymentId: 'pay-recon-1',
      paymentIntentToken: 'pi_cubo_recon_001',
      expectedAmountCents: 5000,
      currency: 'USD',
      status: PaymentAttemptStatus.ACTIVE,
      reconciliationAttempts: 0,
      createdAt: new Date('2026-12-15T17:50:00.000Z'),
    } as any);

    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      attemptId: 'att-recon-1',
      paymentId: 'pay-recon-1',
      normalizedStatus: 'APPROVED',
      providerStatus: 'SUCCEEDED',
      paymentIntentToken: 'pi_cubo_recon_001',
      referenceId: 'ref_recon_001',
      authorizationCode: 'AUTH_R1',
      amountCents: 5000,
      currency: 'USD',
      processedAt: new Date('2026-12-15T17:55:00.000Z'),
      contractValidated: true,
    });

    const summary = await service.runReconciliationBatch();

    expect(summary.confirmedCount).toBe(1);
    expect(summary.processedAttempts).toBe(1);
    expect(mockConfirmationService.confirmAuthorizedPayment).toHaveBeenCalledTimes(
      1,
    );
    expect(attempts[0].reconciliationLeaseUntil).toBeNull();
  });

  it('maneja 429/5xx con backoff sin pasar a REJECTED y respeta lease distribuido entre instancias', async () => {
    attempts.push(
      {
        id: 'att-backoff-1',
        paymentId: 'pay-b1',
        paymentIntentToken: 'pi_cubo_backoff_1',
        expectedAmountCents: 5000,
        currency: 'USD',
        status: PaymentAttemptStatus.UNCERTAIN,
        reconciliationAttempts: 0,
        createdAt: new Date('2026-12-15T17:45:00.000Z'),
      } as any,
      {
        id: 'att-leased-2',
        paymentId: 'pay-b2',
        paymentIntentToken: 'pi_cubo_leased_2',
        expectedAmountCents: 3000,
        currency: 'USD',
        status: PaymentAttemptStatus.ACTIVE,
        reconciliationAttempts: 0,
        reconciliationLeaseUntil: new Date('2026-12-15T18:05:00.000Z'),
        createdAt: new Date('2026-12-15T17:46:00.000Z'),
      } as any,
    );

    mockCuboService.queryTransactionByToken.mockRejectedValueOnce(
      new ServiceUnavailableException('CUBO_RATE_LIMITED'),
    );

    const summary = await service.runReconciliationBatch();

    expect(summary.deferredCount).toBe(1);
    expect(summary.leaseSkippedCount).toBe(1);
    expect(attempts[0].status).toBe(PaymentAttemptStatus.UNCERTAIN);
    expect(attempts[0].reconciliationAttempts).toBe(1);
    expect(attempts[0].nextReconciliationAt).toEqual(
      new Date(clock.now().getTime() + CuboReconciliationService.BASE_BACKOFF_MS),
    );
    expect(attempts[0].reconciliationLeaseUntil).toBeNull();
  });

  it('marca intento sin paymentIntentToken como MANUAL_REVIEW_REQUIRED sin llamar a Cubo ni recrear link', async () => {
    attempts.push({
      id: 'att-notoken-1',
      paymentId: 'pay-nt-1',
      paymentIntentToken: null,
      expectedAmountCents: 2000,
      currency: 'USD',
      status: PaymentAttemptStatus.PENDING,
      reconciliationAttempts: 0,
      createdAt: new Date('2026-12-15T17:40:00.000Z'),
    } as any);

    const summary = await service.runReconciliationBatch();

    expect(summary.manualReviewCount).toBe(1);
    expect(attempts[0].status).toBe(PaymentAttemptStatus.UNCERTAIN);
    expect(attempts[0].failureReason).toBe('MANUAL_REVIEW_REQUIRED');
    expect(mockCuboService.queryTransactionByToken).not.toHaveBeenCalled();
  });

  it('reprocesa PaymentEvent retenido en PENDING_RECONCILIATION y respeta flag de despliegue desactivado en test', async () => {
    attempts.push({
      id: 'att-ev-1',
      paymentId: 'pay-ev-1',
      paymentIntentToken: 'pi_cubo_ev_1',
      status: PaymentAttemptStatus.ACTIVE,
    } as any);
    retainedEvents.push({
      id: 'evt-ret-1',
      eventKey: 'k1',
      eventType: 'CUBO_WEBHOOK_UNASSOCIATED',
      status: 'PENDING_RECONCILIATION',
      rawPayload: { identifier: 'pi_cubo_ev_1', status: 'SUCCEEDED' },
    } as any);

    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      normalizedStatus: 'APPROVED',
      contractValidated: true,
      paymentIntentToken: 'pi_cubo_ev_1',
      referenceId: 'ref_ev_1',
      amountCents: 5000,
      currency: 'USD',
    });

    const disabledRes = await service.runScheduledReconciliation();
    expect(disabledRes.skipped).toBe(true);
    expect(disabledRes.reason).toBe('RECONCILIATION_DISABLED');

    const batchRes = await service.runReconciliationBatch();
    expect(batchRes.reprocessedEvents).toBe(1);
    expect(retainedEvents[0].attemptId).toBe('att-ev-1');
    expect(retainedEvents[0].paymentId).toBe('pay-ev-1');
  });
});
