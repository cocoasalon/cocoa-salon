import { ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { CuboService } from './cubo.service';
import {
  CUBO_BACKOFF_SLEEP,
  CuboWebhookVerificationService,
} from './cubo-webhook-verification.service';

describe('BE-CUBO-17: Verificación autoritativa y correlación del webhook Cubo', () => {
  let service: CuboWebhookVerificationService;
  let mockAttemptRepo: { findOne: jest.Mock; save: jest.Mock };
  let mockEventRepo: { save: jest.Mock };
  let mockPaymentRepo: { findOne: jest.Mock };
  let mockCuboService: { queryTransactionByToken: jest.Mock };
  let sleepCalls: number[];

  const orderId = '11111111-1111-4111-8111-111111111111';
  const paymentId = '22222222-2222-4222-8222-222222222222';
  const attemptId = '33333333-3333-4333-8333-333333333333';
  const token = 'pi_cubo_verified_001';

  const makeAttempt = () => ({
    id: attemptId,
    paymentId,
    paymentIntentToken: token,
    expectedAmountCents: 5000,
    currency: 'USD',
    status: PaymentAttemptStatus.ACTIVE,
    payment: {
      id: paymentId,
      orderId,
      paymentMethod: PaymentMethod.CUBO,
      order: {
        id: orderId,
        channel: 'ONLINE',
      },
    },
  });

  const makeEvent = (overrides: Record<string, unknown> = {}): PaymentEvent =>
    ({
      id: 'evt-1',
      eventKey: 'evt_key_1',
      eventType: 'CUBO_WEBHOOK_SUCCEEDED',
      status: 'SUCCEEDED',
      rawPayload: {
        identifier: token,
        status: 'SUCCEEDED',
        amount: 5000,
        referenceId: 'cubo_ref_unique_001',
        authorizationCode: 'AUTH001',
        metadataUntrusted: {
          orderId,
          attemptId,
        },
        ...overrides,
      },
    }) as any;

  beforeEach(async () => {
    sleepCalls = [];
    mockAttemptRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        if (where?.paymentIntentToken === token) return makeAttempt();
        return null;
      }),
      save: jest.fn(async (v) => v),
    };
    mockEventRepo = {
      save: jest.fn(async (v) => v),
    };
    mockPaymentRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    mockCuboService = {
      queryTransactionByToken: jest.fn().mockResolvedValue({
        attemptId,
        paymentId,
        normalizedStatus: 'APPROVED',
        providerStatus: 'SUCCEEDED',
        paymentIntentToken: token,
        referenceId: 'cubo_ref_unique_001',
        authorizationCode: 'AUTH001',
        amountCents: 5000,
        currency: 'USD',
        processedAt: new Date('2026-12-15T16:00:00.000Z'),
        contractValidated: true,
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CuboWebhookVerificationService,
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: mockAttemptRepo,
        },
        {
          provide: getRepositoryToken(PaymentEvent),
          useValue: mockEventRepo,
        },
        {
          provide: getRepositoryToken(Payment),
          useValue: mockPaymentRepo,
        },
        { provide: CuboService, useValue: mockCuboService },
        {
          provide: CUBO_BACKOFF_SLEEP,
          useValue: async (ms: number) => {
            sleepCalls.push(ms);
          },
        },
      ],
    }).compile();

    service = module.get(CuboWebhookVerificationService);
  });

  it('correlaciona por paymentIntentToken, valida consulta autoritativa USD/monto/referenceId único y habilita transición', async () => {
    const res = await service.verifyPersistedEvent(makeEvent());

    expect(res).toMatchObject({
      outcome: 'VERIFIED_APPROVED',
      verified: true,
      attemptId,
      paymentId,
      orderId,
      referenceId: 'cubo_ref_unique_001',
      authorizationCode: 'AUTH001',
      amountCents: 5000,
    });
    expect(mockCuboService.queryTransactionByToken).toHaveBeenCalledWith(
      token,
      'evt_key_1',
    );
  });

  it('no asocia ni consulta a Cubo si identifier no existe, incluso con metadata.orderId legítimo', async () => {
    const ev = makeEvent({
      identifier: 'pi_unknown_forged',
      metadataUntrusted: { orderId },
    });

    const res = await service.verifyPersistedEvent(ev);

    expect(res.outcome).toBe('UNASSOCIATED');
    expect(res.verified).toBe(false);
    expect(ev.attemptId).toBeNull();
    expect(ev.paymentId).toBeNull();
    expect(ev.status).toBe('PENDING_RECONCILIATION');
    expect(mockCuboService.queryTransactionByToken).not.toHaveBeenCalled();
  });

  it('marca DISCREPANCY_REVIEW / UNCERTAIN ante monto de webhook distinto al esperado', async () => {
    const res = await service.verifyPersistedEvent(makeEvent({ amount: 4900 }));

    expect(res.outcome).toBe('DISCREPANCY_REVIEW');
    expect(res.verified).toBe(false);
    expect(res.reason).toBe('WEBHOOK_AMOUNT_MISMATCH');
    expect(mockCuboService.queryTransactionByToken).not.toHaveBeenCalled();
  });

  it('marca DISCREPANCY_REVIEW ante monto autoritativo distinto, moneda != USD, referenceId distinto o duplicado, o metadata contradictoria', async () => {
    // 1. Monto autoritativo distinto
    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      normalizedStatus: 'APPROVED',
      referenceId: 'cubo_ref_unique_001',
      amountCents: 4500,
      currency: 'USD',
      contractValidated: true,
    });
    const r1 = await service.verifyPersistedEvent(makeEvent());
    expect(r1.outcome).toBe('DISCREPANCY_REVIEW');
    expect(r1.verified).toBe(false);

    // 2. Moneda distinta de USD
    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      normalizedStatus: 'APPROVED',
      referenceId: 'cubo_ref_unique_001',
      amountCents: 5000,
      currency: 'EUR',
      contractValidated: true,
    });
    const r2 = await service.verifyPersistedEvent(makeEvent());
    expect(r2.outcome).toBe('DISCREPANCY_REVIEW');

    // 3. referenceId distinto entre webhook y consulta
    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      normalizedStatus: 'APPROVED',
      referenceId: 'cubo_ref_DIFFERENT',
      amountCents: 5000,
      currency: 'USD',
      contractValidated: true,
    });
    const r3 = await service.verifyPersistedEvent(makeEvent());
    expect(r3.outcome).toBe('DISCREPANCY_REVIEW');
    expect(r3.reason).toBe('REFERENCE_ID_MISMATCH');

    // 4. referenceId ya utilizado en otro pedido
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: 'other-payment-uuid',
      externalReference: 'cubo_ref_unique_001',
    });
    const r4 = await service.verifyPersistedEvent(makeEvent());
    expect(r4.outcome).toBe('DISCREPANCY_REVIEW');
    expect(r4.reason).toBe('DUPLICATE_REFERENCE_ID');

    // 5. metadata.orderId contradictoria
    const r5 = await service.verifyPersistedEvent(
      makeEvent({
        metadataUntrusted: {
          orderId: '99999999-9999-4999-8999-999999999999',
        },
      }),
    );
    expect(r5.outcome).toBe('DISCREPANCY_REVIEW');
    expect(r5.reason).toBe('METADATA_HINT_MISMATCH');
  });

  it('reintenta con backoff exponencial acotado ante fallo temporal y retiene evento en PENDING_RECONCILIATION', async () => {
    mockCuboService.queryTransactionByToken.mockRejectedValue(
      new ServiceUnavailableException('CUBO_UPSTREAM_ERROR'),
    );

    const ev = makeEvent();
    const res = await service.verifyPersistedEvent(ev);

    expect(mockCuboService.queryTransactionByToken).toHaveBeenCalledTimes(3);
    expect(sleepCalls).toEqual([150, 300]);
    expect(res.outcome).toBe('PENDING_RECONCILIATION');
    expect(res.verified).toBe(false);
    expect(ev.status).toBe('PENDING_RECONCILIATION');
  });

  it('jamás aprueba si la consulta autoritativa retorna contractValidated=false o inconclusive=true', async () => {
    mockCuboService.queryTransactionByToken.mockResolvedValueOnce({
      normalizedStatus: 'PENDING',
      inconclusive: true,
      contractValidated: false,
      amountCents: 5000,
      currency: 'USD',
    });

    const res = await service.verifyPersistedEvent(makeEvent());
    expect(res.verified).toBe(false);
    expect(res.outcome).toBe('PENDING_RECONCILIATION');
  });
});
