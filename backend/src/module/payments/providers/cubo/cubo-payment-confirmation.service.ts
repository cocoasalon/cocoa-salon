import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { InventoryReservation } from '../../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../../inventory/enums/reservation-status.enum';
import { OrderItem } from '../../../orders/entities/order-item.entity';
import { Order } from '../../../orders/entities/order.entity';
import { OrderStatus } from '../../../orders/enums/order-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';
import {
  PAYMENT_COMPLETION_PORT,
} from '../../interfaces/payment-completion.interface';
import type { PaymentCompletionPort } from '../../interfaces/payment-completion.interface';
import type { PaymentReceiptService } from '../../payment-receipt.service';
import { CuboTelemetryService } from './cubo-telemetry.service';
import { NormalizedCuboTransaction } from './cubo-transaction-normalizer';

export interface ConfirmAuthorizedPaymentInput {
  normalized: NormalizedCuboTransaction;
  event?: PaymentEvent | null;
  correlationId?: string;
}

export interface ConfirmAuthorizedPaymentResult {
  outcome: 'CONFIRMED' | 'ALREADY_APPROVED' | 'REVIEW_REQUIRED';
  idempotent: boolean;
  paymentId: string;
  attemptId: string;
  orderId: string;
  reason?: string;
}

@Injectable()
export class CuboPaymentConfirmationService {
  private readonly logger = new Logger(CuboPaymentConfirmationService.name);
  private completionPort?: PaymentCompletionPort;
  private receiptService?: PaymentReceiptService;

  constructor(
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    @Inject(PAYMENT_COMPLETION_PORT)
    completionPort?: PaymentCompletionPort,
    @Optional()
    private readonly telemetry?: CuboTelemetryService,
  ) {
    this.completionPort = completionPort;
  }

  setCompletionPort(port: PaymentCompletionPort): void {
    this.completionPort = port;
  }

  setReceiptService(service: PaymentReceiptService): void {
    this.receiptService = service;
  }

  async confirmAuthorizedPayment(
    input: ConfirmAuthorizedPaymentInput,
  ): Promise<ConfirmAuthorizedPaymentResult> {
    const { normalized, event, correlationId } = input;
    if (
      normalized.normalizedStatus !== 'APPROVED' ||
      !normalized.contractValidated
    ) {
      throw new BadRequestException({
        code: 'CUBO_CONFIRMATION_NOT_AUTHORIZED',
        message:
          'Solo se puede confirmar un pago con resultado autoritativo APPROVED y contrato validado.',
      });
    }

    if (!this.dataSource) {
      throw new BadRequestException({
        code: 'CUBO_DATASOURCE_UNAVAILABLE',
        message: 'DataSource transaccional no disponible.',
      });
    }

    let postCommitReceiptInput: {
      paymentId: string;
      paymentAttemptId: string;
      orderId: string;
      orderNumber?: string;
      referenceId?: string | null;
      authorizationCode?: string | null;
      paymentIntentToken?: string | null;
      amountCents: number;
      currency: string;
      processedAt?: Date | null;
    } | null = null;

    const result: ConfirmAuthorizedPaymentResult =
      await this.dataSource.transaction(
        async (tx: EntityManager): Promise<ConfirmAuthorizedPaymentResult> => {
      // Localizar intento por token para obtener IDs y luego bloquear en orden determinista:
      // Order -> Payment -> PaymentAttempt -> InventoryReservation (ASC por id)
      const seedAttempt = await tx.findOne(PaymentAttempt, {
        where: { paymentIntentToken: normalized.paymentIntentToken },
        relations: ['payment'],
      });

      if (!seedAttempt || !seedAttempt.payment || !seedAttempt.payment.orderId) {
        throw new NotFoundException({
          code: 'CUBO_ATTEMPT_NOT_FOUND',
          message: 'No se encontró un intento de pago asociado al token.',
        });
      }

      const orderId = seedAttempt.payment.orderId;
      const paymentId = seedAttempt.paymentId;

      const order = await tx
        .createQueryBuilder(Order, 'ord')
        .setLock('pessimistic_write')
        .where('ord.id = :id', { id: orderId })
        .getOne();

      const payment = await tx
        .createQueryBuilder(Payment, 'pay')
        .setLock('pessimistic_write')
        .where('pay.id = :id', { id: paymentId })
        .getOne();

      const attempt = await tx
        .createQueryBuilder(PaymentAttempt, 'att')
        .setLock('pessimistic_write')
        .where('att.id = :id', { id: seedAttempt.id })
        .getOne();

      if (!order || !payment || !attempt || attempt.paymentId !== payment.id) {
        throw new NotFoundException({
          code: 'CUBO_CONFIRMATION_TARGET_MISSING',
          message: 'Registro de orden, pago o intento no encontrado.',
        });
      }

      if (
        payment.paymentMethod !== PaymentMethod.CUBO ||
        order.channel === 'POS'
      ) {
        throw new BadRequestException({
          code: 'INVALID_CUBO_PAYMENT_SCOPE',
          message: 'El pago no corresponde al canal E-commerce con método CUBO.',
        });
      }

      // Idempotencia: si ya fue aprobado, no volver a descontar stock ni emitir eventos
      if (
        payment.status === PaymentStatus.APPROVED &&
        attempt.status === PaymentAttemptStatus.SUCCEEDED
      ) {
        if (event) {
          event.status = 'PROCESSED';
          event.processedAt = event.processedAt ?? new Date();
          await tx.save(PaymentEvent, event);
        }
        this.telemetry?.recordAlreadyApplied(correlationId || order.id);
        return {
          outcome: 'ALREADY_APPROVED',
          idempotent: true,
          paymentId: payment.id,
          attemptId: attempt.id,
          orderId: order.id,
        };
      }

      // Cobro posterior a cancelación: no reaprobar ni descontar inventario; registrar excepción
      if (order.status === OrderStatus.CANCELLED) {
        attempt.status = PaymentAttemptStatus.UNCERTAIN;
        attempt.failureReason = 'POST_CANCELLATION_CHARGE_DETECTED';
        attempt.referenceId =
          normalized.referenceId ?? attempt.referenceId ?? null;
        await tx.save(PaymentAttempt, attempt);

        if (event) {
          event.status = 'REVIEW_REQUIRED';
          event.rawPayload = {
            ...(event.rawPayload || {}),
            reviewReason: 'POST_CANCELLATION_CHARGE_DETECTED',
            referenceId: normalized.referenceId ?? null,
          };
          await tx.save(PaymentEvent, event);
        }

        this.logger.warn(
          `cubo_post_cancellation_charge_detected orderId=${order.id} paymentId=${payment.id} attemptId=${attempt.id}`,
        );

        return {
          outcome: 'REVIEW_REQUIRED',
          idempotent: false,
          reason: 'POST_CANCELLATION_CHARGE_DETECTED',
          paymentId: payment.id,
          attemptId: attempt.id,
          orderId: order.id,
        };
      }

      if (payment.status !== PaymentStatus.PENDING) {
        throw new ConflictException({
          code: 'INVALID_PAYMENT_STATE_TRANSITION',
          message: `No se puede aprobar un pago en estado ${payment.status}.`,
        });
      }

      // Revalidar reservas activas vigentes vinculadas a orderId en orden ASC
      const reservations = await tx
        .createQueryBuilder(InventoryReservation, 'res')
        .setLock('pessimistic_write')
        .where('res.orderId = :orderId', { orderId: order.id })
        .orderBy('res.id', 'ASC')
        .getMany();

      const orderItems = await tx.find(OrderItem, {
        where: { order: { id: order.id } },
      });

      const requiredQty = orderItems.reduce(
        (sum, item) => sum + Number(item.quantity || 0),
        0,
      );
      const now = new Date();
      const activeReservedQty = reservations
        .filter(
          (res) =>
            res.status === ReservationStatus.ACTIVE &&
            (!res.expiresAt || res.expiresAt > now),
        )
        .reduce((sum, res) => sum + Number(res.quantity || 0), 0);

      if (
        reservations.length === 0 ||
        requiredQty <= 0 ||
        activeReservedQty < requiredQty
      ) {
        attempt.status = PaymentAttemptStatus.UNCERTAIN;
        await tx.save(PaymentAttempt, attempt);

        if (event) {
          event.status = 'REVIEW_REQUIRED';
          event.rawPayload = {
            ...(event.rawPayload || {}),
            reviewReason: 'LATE_PAYMENT_RESERVATION_MISSING',
          };
          await tx.save(PaymentEvent, event);
        }

        this.logger.warn(
          `cubo_late_payment_review orderId=${order.id} paymentId=${payment.id} attemptId=${attempt.id}`,
        );

        return {
          outcome: 'REVIEW_REQUIRED',
          idempotent: false,
          reason: 'LATE_PAYMENT_RESERVATION_MISSING',
          paymentId: payment.id,
          attemptId: attempt.id,
          orderId: order.id,
        };
      }

      const confirmedAt = normalized.processedAt ?? new Date();

      payment.status = PaymentStatus.APPROVED;
      payment.externalReference =
        normalized.referenceId ?? payment.externalReference ?? null;
      payment.transactionId =
        normalized.referenceId ?? payment.transactionId ?? null;
      payment.approvedAt = confirmedAt;
      payment.responseCode = 'APPROVED';
      await tx.save(Payment, payment);

      attempt.status = PaymentAttemptStatus.SUCCEEDED;
      attempt.referenceId = normalized.referenceId ?? attempt.referenceId ?? null;
      attempt.authorizationCode =
        normalized.authorizationCode ?? attempt.authorizationCode ?? null;
      attempt.confirmedAt = confirmedAt;
      await tx.save(PaymentAttempt, attempt);

      if (event) {
        event.status = 'PROCESSED';
        event.processedAt = confirmedAt;
        await tx.save(PaymentEvent, event);
      }

      if (this.receiptService) {
        await this.receiptService.registerPendingReceiptInTx(tx, {
          paymentId: payment.id,
          paymentAttemptId: attempt.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          referenceId: normalized.referenceId,
          authorizationCode: normalized.authorizationCode,
          paymentIntentToken: attempt.paymentIntentToken,
          amountCents: attempt.expectedAmountCents,
          currency: attempt.currency || 'USD',
          processedAt: confirmedAt,
        });
        postCommitReceiptInput = {
          paymentId: payment.id,
          paymentAttemptId: attempt.id,
          orderId: order.id,
          orderNumber: order.orderNumber,
          referenceId: normalized.referenceId,
          authorizationCode: normalized.authorizationCode,
          paymentIntentToken: attempt.paymentIntentToken,
          amountCents: attempt.expectedAmountCents,
          currency: attempt.currency || 'USD',
          processedAt: confirmedAt,
        };
      }

      if (this.completionPort) {
        await this.completionPort.onPaymentCompleted({
          orderId: order.id,
          paymentId: payment.id,
          attemptId: attempt.id,
          status: 'APPROVED',
          referenceId: normalized.referenceId,
          authorizationCode: normalized.authorizationCode,
          processedAt: confirmedAt,
          manager: tx,
          correlationId,
        });
      }

      return {
        outcome: 'CONFIRMED',
        idempotent: false,
        paymentId: payment.id,
        attemptId: attempt.id,
        orderId: order.id,
      };
    });

    // Emisión/almacenamiento del comprobante FUERA de la transacción de pago:
    // un fallo en el recibo jamás revierte el pago APPROVED ni repite cobros.
    if (
      result.outcome === 'CONFIRMED' &&
      this.receiptService &&
      postCommitReceiptInput
    ) {
      try {
        await this.receiptService.issueAndStoreReceipt(postCommitReceiptInput);
      } catch {
        this.logger.warn(
          `cubo_receipt_post_commit_failed orderId=${result.orderId} attemptId=${result.attemptId}`,
        );
      }
    }

    return result;
  }

  async handleRejectedPayment(input: {
    paymentIntentToken: string;
    referenceId?: string | null;
    reason?: string | null;
    event?: PaymentEvent | null;
    correlationId?: string;
  }): Promise<{
    outcome: 'REJECTED' | 'ALREADY_REJECTED' | 'IGNORED_ALREADY_APPROVED';
    attemptId: string;
    paymentId: string;
    orderId: string;
  }> {
    if (!this.dataSource) {
      throw new BadRequestException({
        code: 'CUBO_DATASOURCE_UNAVAILABLE',
        message: 'DataSource transaccional no disponible.',
      });
    }

    return this.dataSource.transaction(async (tx: EntityManager) => {
      const seedAttempt = await tx.findOne(PaymentAttempt, {
        where: { paymentIntentToken: input.paymentIntentToken },
        relations: ['payment'],
      });
      if (!seedAttempt || !seedAttempt.payment || !seedAttempt.payment.orderId) {
        throw new NotFoundException({
          code: 'CUBO_ATTEMPT_NOT_FOUND',
          message: 'No se encontró un intento de pago asociado al token.',
        });
      }

      const orderId = seedAttempt.payment.orderId;
      const order = await tx
        .createQueryBuilder(Order, 'ord')
        .setLock('pessimistic_write')
        .where('ord.id = :id', { id: orderId })
        .getOne();

      const payment = await tx
        .createQueryBuilder(Payment, 'pay')
        .setLock('pessimistic_write')
        .where('pay.id = :id', { id: seedAttempt.paymentId })
        .getOne();

      const attempt = await tx
        .createQueryBuilder(PaymentAttempt, 'att')
        .setLock('pessimistic_write')
        .where('att.id = :id', { id: seedAttempt.id })
        .getOne();

      if (!order || !payment || !attempt) {
        throw new NotFoundException({
          code: 'CUBO_CONFIRMATION_TARGET_MISSING',
          message: 'Registro de orden, pago o intento no encontrado.',
        });
      }

      // Protección contra REJECTED tardío después de un pago APPROVED
      if (payment.status === PaymentStatus.APPROVED) {
        if (input.event) {
          input.event.status = 'PROCESSED';
          input.event.processedAt = input.event.processedAt ?? new Date();
          await tx.save(PaymentEvent, input.event);
        }
        return {
          outcome: 'IGNORED_ALREADY_APPROVED',
          attemptId: attempt.id,
          paymentId: payment.id,
          orderId: order.id,
        };
      }

      if (attempt.status === PaymentAttemptStatus.REJECTED) {
        return {
          outcome: 'ALREADY_REJECTED',
          attemptId: attempt.id,
          paymentId: payment.id,
          orderId: order.id,
        };
      }

      const safeReason = this.sanitizeFailureReason(input.reason);
      attempt.status = PaymentAttemptStatus.REJECTED;
      attempt.failedAt = new Date();
      attempt.failureReason = safeReason;
      attempt.referenceId = input.referenceId ?? attempt.referenceId ?? null;
      await tx.save(PaymentAttempt, attempt);

      if (input.event) {
        input.event.status = 'PROCESSED';
        input.event.processedAt = new Date();
        await tx.save(PaymentEvent, input.event);
      }

      return {
        outcome: 'REJECTED',
        attemptId: attempt.id,
        paymentId: payment.id,
        orderId: order.id,
      };
    });
  }

  async expireAttemptSafely(input: {
    orderId: string;
    correlationId?: string;
  }): Promise<{
    outcome:
      | 'EXPIRED'
      | 'SKIPPED_ALREADY_APPROVED'
      | 'BLOCKED_ACTIVE_OR_UNCERTAIN'
      | 'NOT_EXPIRED_YET';
    releasedCount: number;
  }> {
    if (!this.dataSource) {
      throw new BadRequestException({
        code: 'CUBO_DATASOURCE_UNAVAILABLE',
        message: 'DataSource transaccional no disponible.',
      });
    }

    return this.dataSource.transaction(async (tx: EntityManager) => {
      const order = await tx
        .createQueryBuilder(Order, 'ord')
        .setLock('pessimistic_write')
        .where('ord.id = :id', { id: input.orderId })
        .getOne();

      const payment = await tx
        .createQueryBuilder(Payment, 'pay')
        .setLock('pessimistic_write')
        .where('pay.orderId = :orderId', { orderId: input.orderId })
        .getOne();

      if (!order || !payment) {
        throw new NotFoundException({
          code: 'CUBO_EXPIRATION_TARGET_MISSING',
          message: 'Orden o pago no encontrado para expiración.',
        });
      }

      if (payment.status === PaymentStatus.APPROVED) {
        return { outcome: 'SKIPPED_ALREADY_APPROVED', releasedCount: 0 };
      }

      const attempts = await tx
        .createQueryBuilder(PaymentAttempt, 'att')
        .setLock('pessimistic_write')
        .where('att.paymentId = :paymentId', { paymentId: payment.id })
        .orderBy('att.createdAt', 'ASC')
        .getMany();

      const now = new Date();
      const hasUncertainOrPending = attempts.some(
        (a) =>
          a.status === PaymentAttemptStatus.UNCERTAIN ||
          a.status === PaymentAttemptStatus.PENDING,
      );
      const hasUnexpiredActive = attempts.some(
        (a) =>
          a.status === PaymentAttemptStatus.ACTIVE &&
          (!a.expiresAt || a.expiresAt > now),
      );

      if (hasUncertainOrPending || hasUnexpiredActive) {
        return { outcome: 'BLOCKED_ACTIVE_OR_UNCERTAIN', releasedCount: 0 };
      }

      const hasExpiredActiveAttempt = attempts.some(
        (a) =>
          a.status === PaymentAttemptStatus.ACTIVE &&
          a.expiresAt &&
          a.expiresAt <= now,
      );
      const deadlineExpired =
        Boolean(order.paymentDeadline) && order.paymentDeadline! <= now;

      if (!hasExpiredActiveAttempt && !deadlineExpired) {
        return { outcome: 'NOT_EXPIRED_YET', releasedCount: 0 };
      }

      let lastAttemptId = attempts[attempts.length - 1]?.id ?? payment.id;
      for (const att of attempts) {
        if (
          att.status === PaymentAttemptStatus.ACTIVE &&
          (!att.expiresAt || att.expiresAt <= now)
        ) {
          att.status = PaymentAttemptStatus.EXPIRED;
          await tx.save(PaymentAttempt, att);
          lastAttemptId = att.id;
        }
      }

      if (this.completionPort) {
        await this.completionPort.onPaymentCompleted({
          orderId: order.id,
          paymentId: payment.id,
          attemptId: lastAttemptId,
          status: 'REJECTED',
          reason: 'EXPIRED',
          manager: tx,
          correlationId: input.correlationId,
        });
      }

      return { outcome: 'EXPIRED', releasedCount: 1 };
    });
  }

  private sanitizeFailureReason(raw?: string | null): string {
    if (!raw || typeof raw !== 'string') return 'GATEWAY_REJECTED';
    const cleaned = raw
      .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED]')
      .replace(/x-api-key|api[_-]?key|secret|password/gi, '[REDACTED]')
      .trim();
    return (cleaned || 'GATEWAY_REJECTED').slice(0, 120);
  }
}
