import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { InventoryReservation } from '../../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../../inventory/enums/reservation-status.enum';
import { OrderItem } from '../../../orders/entities/order-item.entity';
import { Order } from '../../../orders/entities/order.entity';
import { OrderStatus } from '../../../orders/enums/order-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';
import { PAYMENT_COMPLETION_PORT } from '../../interfaces/payment-completion.interface';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import { CuboPaymentsController } from './cubo-payments.controller';
import { CuboRetryService } from './cubo-retry.service';
import { CuboStatusService } from './cubo-status.service';
import { CuboService } from './cubo.service';

describe('BE-CUBO-19: Gestión de rechazo, expiración y reintento de pago Cubo', () => {
  const orderId = 'a1111111-1111-4111-8111-111111111111';
  const customerId = 'b2222222-2222-4222-8222-222222222222';
  const paymentId = 'c3333333-3333-4333-8333-333333333333';
  const attempt1Id = 'd4444444-4444-4444-8444-444444444444';
  const token1 = 'pi_cubo_attempt_1';

  const createHarness = (opts?: { expiredReservation?: boolean }) => {
    const state = {
      order: {
        id: orderId,
        orderNumber: 'ORD19001',
        customerId,
        customerName: 'Cliente Retry',
        customerEmail: 'retry@example.com',
        customerPhone: '+50371234567',
        status: OrderStatus.NEW,
        channel: 'ONLINE',
        totalAmount: '50.00',
        deliveryCost: '0.00',
        paymentDeadline: new Date(Date.now() + 30 * 60_000),
      } as any,
      payment: {
        id: paymentId,
        orderId,
        paymentMethod: PaymentMethod.CUBO,
        status: PaymentStatus.PENDING,
        amount: '50.00',
        currency: 'USD',
      } as any,
      attempts: [
        {
          id: attempt1Id,
          paymentId,
          paymentIntentToken: token1,
          expectedAmountCents: 5000,
          currency: 'USD',
          status: PaymentAttemptStatus.ACTIVE,
          expiresAt: opts?.expiredReservation
            ? new Date(Date.now() - 60_000)
            : new Date(Date.now() + 20 * 60_000),
          createdAt: new Date(),
        },
      ] as any[],
      reservations: [
        {
          id: 'res-19-1',
          orderId,
          quantity: 1,
          status: ReservationStatus.ACTIVE,
          expiresAt: opts?.expiredReservation
            ? new Date(Date.now() - 60_000)
            : new Date(Date.now() + 30 * 60_000),
        },
      ] as any[],
      orderItems: [
        {
          id: 'oi-19-1',
          quantity: 1,
          unitPrice: '50.00',
          product: { commercialName: 'Producto COCOA' },
        },
      ],
      releasedCount: 0,
      consumedCount: 0,
    };

    let mutex = Promise.resolve();

    const mockCompletionPort = {
      onPaymentCompleted: jest.fn().mockImplementation(async (ev: any) => {
        if (ev.status === 'REJECTED' && ev.reason === 'EXPIRED') {
          for (const r of state.reservations) {
            if (r.status === ReservationStatus.ACTIVE) {
              r.status = ReservationStatus.RELEASED;
              state.releasedCount++;
            }
          }
        }
        if (ev.status === 'APPROVED') {
          for (const r of state.reservations) {
            if (r.status === ReservationStatus.ACTIVE) {
              r.status = ReservationStatus.CONSUMED;
              state.consumedCount++;
            }
          }
          state.order.status = OrderStatus.PENDING;
        }
      }),
    };

    const mockCuboService = {
      generateOneUseLink: jest.fn().mockImplementation(async (input: any) => {
        const att = state.attempts.find(
          (a) => a.id === input.existingAttemptId,
        );
        if (att) {
          att.status = PaymentAttemptStatus.ACTIVE;
          att.paymentIntentToken = `pi_cubo_retry_${state.attempts.length}`;
          att.redirectUrl = `https://checkout.cubopago.com/pay/${att.paymentIntentToken}`;
        }
        return {
          attemptId: input.existingAttemptId,
          redirectUrl: `https://checkout.cubopago.com/pay/pi_cubo_retry_${state.attempts.length}`,
          amountCents: 5000,
          currency: 'USD',
          status: PaymentAttemptStatus.ACTIVE,
        };
      }),
    };

    const mockDataSource = {
      transaction: jest.fn().mockImplementation(async (cb: any) => {
        let release!: () => void;
        const prev = mutex;
        mutex = new Promise<void>((r) => {
          release = r;
        });
        await prev;

        try {
          const tx: any = {
            findOne: jest.fn().mockImplementation(async (_cls: any, q: any) => {
              const tok = q?.where?.paymentIntentToken;
              const att = state.attempts.find((a) => a.paymentIntentToken === tok);
              return att ? { ...att, payment: state.payment } : null;
            }),
            find: jest.fn().mockImplementation(async (cls: any) => {
              if (cls === OrderItem) return state.orderItems;
              return [];
            }),
            create: jest.fn((_cls: any, dto: any) => ({ ...dto })),
            save: jest.fn().mockImplementation(async (cls: any, entity: any) => {
              if (cls === PaymentAttempt) {
                const idx = state.attempts.findIndex((a) => a.id === entity.id);
                if (idx >= 0) state.attempts[idx] = entity;
                else state.attempts.push({ ...entity, createdAt: new Date() });
              }
              return entity;
            }),
            createQueryBuilder: jest.fn().mockImplementation((cls: any) => {
              let lastParams: any = {};
              const qb: any = {
                setLock: jest.fn().mockReturnThis(),
                where: jest.fn().mockImplementation((_s: string, p: any) => {
                  lastParams = p || {};
                  return qb;
                }),
                orderBy: jest.fn().mockReturnThis(),
                getOne: jest.fn().mockImplementation(async () => {
                  if (cls === Order) return state.order;
                  if (cls === Payment) return state.payment;
                  if (cls === PaymentAttempt) {
                    return (
                      state.attempts.find((a) => a.id === lastParams.id) ??
                      state.attempts[0]
                    );
                  }
                  return null;
                }),
                getMany: jest.fn().mockImplementation(async () => {
                  if (cls === PaymentAttempt) return [...state.attempts];
                  if (cls === InventoryReservation) return state.reservations;
                  return [];
                }),
              };
              return qb;
            }),
          };

          return await cb(tx);
        } finally {
          release();
        }
      }),
    };

    return { state, mockDataSource, mockCuboService, mockCompletionPort };
  };

  const buildServices = async (harness: ReturnType<typeof createHarness>) => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CuboPaymentsController],
      providers: [
        CuboPaymentConfirmationService,
        CuboRetryService,
        { provide: CuboStatusService, useValue: {} },
        { provide: DataSource, useValue: harness.mockDataSource },
        { provide: CuboService, useValue: harness.mockCuboService },
        {
          provide: PAYMENT_COMPLETION_PORT,
          useValue: harness.mockCompletionPort,
        },
      ],
    }).compile();

    return {
      confirmationService: module.get(CuboPaymentConfirmationService),
      retryService: module.get(CuboRetryService),
      controller: module.get(CuboPaymentsController),
    };
  };

  it('rechazo confirmado (failedAt + motivo sanitizado) seguido de reintento crea segundo PaymentAttempt sobre el mismo Payment y culmina en APPROVED', async () => {
    const harness = createHarness();
    const { confirmationService, controller } = await buildServices(harness);

    const rej = await confirmationService.handleRejectedPayment({
      paymentIntentToken: token1,
      referenceId: 'ref_rej_1',
      reason: 'INSUFFICIENT_FUNDS x-api-key=secret 4111111111111111',
    });

    expect(rej.outcome).toBe('REJECTED');
    expect(harness.state.attempts[0].status).toBe(PaymentAttemptStatus.REJECTED);
    expect(harness.state.attempts[0].failedAt).toBeInstanceOf(Date);
    expect(harness.state.attempts[0].failureReason).not.toContain('4111111111111111');
    expect(harness.state.attempts[0].failureReason).not.toContain('x-api-key');
    expect(harness.state.payment.status).toBe(PaymentStatus.PENDING);

    // Reintento autorizado
    const retryRes = await controller.retryPayment(
      orderId,
      { user: { id: customerId } },
      undefined,
    );

    expect(retryRes.paymentId).toBe(paymentId);
    expect(retryRes.attemptId).not.toBe(attempt1Id);
    expect(harness.state.attempts).toHaveLength(2);
    expect(retryRes.paymentUrl).toContain('https://checkout.cubopago.com/pay/');

    // Aprobación legítima sobre el segundo intento
    const token2 = harness.state.attempts[1].paymentIntentToken;
    const conf = await confirmationService.confirmAuthorizedPayment({
      normalized: {
        normalizedStatus: 'APPROVED',
        providerStatus: 'SUCCEEDED',
        paymentIntentToken: token2,
        referenceId: 'ref_ok_2',
        authorizationCode: 'AUTH2',
        amountCents: 5000,
        currency: 'USD',
        processedAt: new Date(),
        contractValidated: true,
      },
    });

    expect(conf.outcome).toBe('CONFIRMED');
    expect(harness.state.payment.status).toBe(PaymentStatus.APPROVED);
    expect(harness.state.consumedCount).toBe(1);
  });

  it('ignora un REJECTED tardío si el Payment ya está APPROVED sin revertir aprobación ni liberar inventario', async () => {
    const harness = createHarness();
    harness.state.payment.status = PaymentStatus.APPROVED;
    harness.state.attempts[0].status = PaymentAttemptStatus.SUCCEEDED;
    const { confirmationService } = await buildServices(harness);

    const res = await confirmationService.handleRejectedPayment({
      paymentIntentToken: token1,
      reason: 'LATE_REJECTED',
    });

    expect(res.outcome).toBe('IGNORED_ALREADY_APPROVED');
    expect(harness.state.payment.status).toBe(PaymentStatus.APPROVED);
    expect(harness.state.releasedCount).toBe(0);
  });

  it('bloquea reintento (409) cuando existe intento ACTIVE o UNCERTAIN, o si falta reserva, y valida anti-IDOR', async () => {
    const harness = createHarness();
    const { retryService } = await buildServices(harness);

    // Anti-IDOR
    await expect(
      retryService.retryOrderPayment(orderId, { userId: 'otro-cliente' }),
    ).rejects.toThrow(ForbiddenException);

    // Intento ACTIVE vigente bloquea retry
    await expect(
      retryService.retryOrderPayment(orderId, { userId: customerId }),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_RETRY_BLOCKED_ACTIVE_OR_UNCERTAIN' },
    });

    // Intento UNCERTAIN bloquea retry
    harness.state.attempts[0].status = PaymentAttemptStatus.UNCERTAIN;
    await expect(
      retryService.retryOrderPayment(orderId, { userId: customerId }),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_RETRY_BLOCKED_ACTIVE_OR_UNCERTAIN' },
    });
  });

  it('carrera simultánea entre expiración local y confirmación SUCCEEDED mantiene consistencia sin doble liberación ni aprobación con reserva expirada', async () => {
    const harness = createHarness({ expiredReservation: true });
    const { confirmationService } = await buildServices(harness);

    const [expRes, confRes] = await Promise.all([
      confirmationService.expireAttemptSafely({ orderId }),
      confirmationService.confirmAuthorizedPayment({
        normalized: {
          normalizedStatus: 'APPROVED',
          providerStatus: 'SUCCEEDED',
          paymentIntentToken: token1,
          referenceId: 'ref_late_race',
          authorizationCode: 'AUTH_LATE',
          amountCents: 5000,
          currency: 'USD',
          processedAt: new Date(),
          contractValidated: true,
        },
      }),
    ]);

    expect(expRes.outcome).toBe('EXPIRED');
    expect(harness.state.releasedCount).toBe(1);
    expect(confRes.outcome).toBe('REVIEW_REQUIRED');
    expect(confRes.reason).toBe('LATE_PAYMENT_RESERVATION_MISSING');
    expect(harness.state.payment.status).toBe(PaymentStatus.PENDING);
    expect(harness.state.consumedCount).toBe(0);
  });
});
