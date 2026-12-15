import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as crypto from 'node:crypto';
import { Repository } from 'typeorm';
import { hashGuestToken } from '../../../../common/utils/security.util';
import { Order } from '../../../orders/entities/order.entity';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import {
  PaymentReceipt,
  PaymentReceiptStatus,
  PaymentReceiptType,
} from '../../entities/payment-receipt.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';

export type CuboUiPaymentStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'IN_REVIEW';

export interface CuboPaymentStatusResponse {
  orderId: string;
  orderNumber: string;
  paymentMethod: PaymentMethod.CUBO;
  paymentStatus: PaymentStatus;
  uiStatus: CuboUiPaymentStatus;
  attemptId: string | null;
  linkStatus: 'GENERATING' | 'AVAILABLE' | 'UNAVAILABLE';
  paymentUrl: string | null;
  amount: string;
  currency: string;
  expiresAt: string | null;
  pollIntervalMs: number;
  maxPollAttempts: number;
  receiptStatus?: PaymentReceiptStatus | null;
  receiptType?: PaymentReceiptType | null;
  receiptAvailable?: boolean;
}

@Injectable()
export class CuboStatusService {
  static readonly DEFAULT_POLL_INTERVAL_MS = 3000;
  static readonly DEFAULT_MAX_POLL_ATTEMPTS = 40;

  constructor(
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(Payment)
    private readonly paymentRepository: Repository<Payment>,
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository: Repository<PaymentAttempt>,
    @Optional()
    @InjectRepository(PaymentReceipt)
    private readonly receiptRepository?: Repository<PaymentReceipt>,
  ) {}

  async getOrderPaymentStatus(
    orderId: string,
    actor: { userId?: string | null; guestAccessToken?: string | null },
  ): Promise<CuboPaymentStatusResponse> {
    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      select: [
        'id',
        'orderNumber',
        'customerId',
        'guestOrderAccessTokenHash',
        'totalAmount',
        'status',
      ],
    });

    if (!order) {
      throw new NotFoundException({
        code: 'PAYMENT_STATUS_FORBIDDEN',
        message: 'Orden no encontrada o acceso no autorizado.',
      });
    }

    if (order.customerId) {
      if (!actor.userId || actor.userId !== order.customerId) {
        throw new ForbiddenException({
          code: 'PAYMENT_STATUS_FORBIDDEN',
          message:
            'No tienes permiso para consultar el estado de pago de esta orden.',
        });
      }
    } else {
      const token = actor.guestAccessToken?.trim();
      if (!token || !order.guestOrderAccessTokenHash) {
        throw new ForbiddenException({
          code: 'PAYMENT_STATUS_FORBIDDEN',
          message: 'Token de acceso de invitado inválido o ausente.',
        });
      }

      const providedHash = hashGuestToken(token);
      const expectedBuf = Buffer.from(order.guestOrderAccessTokenHash, 'utf8');
      const providedBuf = Buffer.from(providedHash, 'utf8');
      if (
        expectedBuf.length !== providedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, providedBuf)
      ) {
        throw new ForbiddenException({
          code: 'PAYMENT_STATUS_FORBIDDEN',
          message: 'Token de acceso de invitado inválido o ausente.',
        });
      }
    }

    const payment = await this.paymentRepository.findOne({
      where: { orderId: order.id },
    });

    if (!payment || payment.paymentMethod !== PaymentMethod.CUBO) {
      throw new BadRequestException({
        code: 'PAYMENT_NOT_CUBO',
        message: 'La orden no corresponde a un pago mediante Cubo Pago.',
      });
    }

    const latestAttempt = await this.attemptRepository.findOne({
      where: { paymentId: payment.id },
      order: { createdAt: 'DESC' },
    });

    if (
      payment.status === PaymentStatus.PENDING &&
      latestAttempt?.status === PaymentAttemptStatus.ACTIVE &&
      latestAttempt.expiresAt &&
      latestAttempt.expiresAt <= new Date()
    ) {
      throw new GoneException({
        code: 'PAYMENT_LINK_EXPIRED',
        message: 'El enlace de pago ha expirado.',
      });
    }

    let uiStatus: CuboUiPaymentStatus = 'PENDING';
    if (payment.status === PaymentStatus.APPROVED) {
      uiStatus = 'APPROVED';
    } else if (
      payment.status === PaymentStatus.FAILED ||
      latestAttempt?.status === PaymentAttemptStatus.REJECTED
    ) {
      uiStatus = 'REJECTED';
    } else if (latestAttempt?.status === PaymentAttemptStatus.UNCERTAIN) {
      uiStatus = 'IN_REVIEW';
    }

    const hasActiveUrl =
      uiStatus === 'PENDING' &&
      latestAttempt?.status === PaymentAttemptStatus.ACTIVE &&
      Boolean(latestAttempt.redirectUrl);

    const linkStatus: 'GENERATING' | 'AVAILABLE' | 'UNAVAILABLE' = hasActiveUrl
      ? 'AVAILABLE'
      : uiStatus === 'PENDING' &&
          latestAttempt?.status === PaymentAttemptStatus.PENDING
        ? 'GENERATING'
        : 'UNAVAILABLE';

    let receiptStatus: PaymentReceiptStatus | null = null;
    let receiptType: PaymentReceiptType | null = null;
    let receiptAvailable = false;

    if (
      payment.status === PaymentStatus.APPROVED &&
      this.receiptRepository &&
      typeof this.receiptRepository.find === 'function'
    ) {
      const receipts = await this.receiptRepository.find({
        where: { paymentId: payment.id },
        order: { createdAt: 'DESC' },
      });
      const selected =
        receipts.find(
          (r) =>
            r.receiptType === PaymentReceiptType.OFFICIAL &&
            r.receiptStatus === PaymentReceiptStatus.AVAILABLE,
        ) ??
        receipts.find((r) => r.receiptStatus === PaymentReceiptStatus.AVAILABLE) ??
        receipts[0];
      if (selected) {
        receiptStatus = selected.receiptStatus;
        receiptType = selected.receiptType;
        receiptAvailable =
          selected.receiptStatus === PaymentReceiptStatus.AVAILABLE;
      }
    }

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentMethod: PaymentMethod.CUBO,
      paymentStatus: payment.status,
      uiStatus,
      attemptId: latestAttempt?.id ?? null,
      linkStatus,
      paymentUrl: hasActiveUrl ? latestAttempt!.redirectUrl! : null,
      amount: payment.amount,
      currency: payment.currency || 'USD',
      expiresAt: latestAttempt?.expiresAt
        ? latestAttempt.expiresAt.toISOString()
        : null,
      pollIntervalMs: CuboStatusService.DEFAULT_POLL_INTERVAL_MS,
      maxPollAttempts: CuboStatusService.DEFAULT_MAX_POLL_ATTEMPTS,
      receiptStatus,
      receiptType,
      receiptAvailable,
    };
  }
}
