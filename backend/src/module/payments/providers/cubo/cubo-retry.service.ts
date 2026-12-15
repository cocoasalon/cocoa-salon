import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import * as crypto from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { hashGuestToken } from '../../../../common/utils/security.util';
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
import { CuboService, GenerateCuboOneUseLinkInput } from './cubo.service';

export interface CuboRetryPaymentResponse {
  orderId: string;
  orderNumber: string;
  paymentId: string;
  attemptId: string;
  paymentMethod: PaymentMethod.CUBO;
  paymentStatus: PaymentStatus.PENDING;
  linkStatus: 'AVAILABLE';
  paymentUrl: string;
  expiresAt: string | null;
}

@Injectable()
export class CuboRetryService {
  constructor(
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    private readonly cuboService?: CuboService,
  ) {}

  async retryOrderPayment(
    orderId: string,
    actor: { userId?: string | null; guestAccessToken?: string | null },
  ): Promise<CuboRetryPaymentResponse> {
    if (!this.dataSource || !this.cuboService) {
      throw new BadRequestException({
        code: 'CUBO_RETRY_UNAVAILABLE',
        message: 'Servicio de reintento de Cubo no disponible.',
      });
    }

    const linkInput = await this.dataSource.transaction(
      async (tx: EntityManager): Promise<GenerateCuboOneUseLinkInput> => {
        const order = await tx
          .createQueryBuilder(Order, 'ord')
          .setLock('pessimistic_write')
          .where('ord.id = :id', { id: orderId })
          .getOne();

        if (!order) {
          throw new NotFoundException({
            code: 'PAYMENT_STATUS_FORBIDDEN',
            message: 'Orden no encontrada o acceso no autorizado.',
          });
        }

        // Validación estricta anti-IDOR idéntica al seguimiento
        if (order.customerId) {
          if (!actor.userId || actor.userId !== order.customerId) {
            throw new ForbiddenException({
              code: 'PAYMENT_STATUS_FORBIDDEN',
              message: 'No tienes permiso para reintentar el pago de esta orden.',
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

        if (order.status !== OrderStatus.NEW) {
          throw new ConflictException({
            code: 'ORDER_NOT_ELIGIBLE_FOR_RETRY',
            message: `La orden en estado ${order.status} no admite reintento de pago.`,
          });
        }

        const payment = await tx
          .createQueryBuilder(Payment, 'pay')
          .setLock('pessimistic_write')
          .where('pay.orderId = :orderId', { orderId: order.id })
          .getOne();

        if (!payment || payment.paymentMethod !== PaymentMethod.CUBO) {
          throw new BadRequestException({
            code: 'PAYMENT_NOT_CUBO',
            message: 'La orden no corresponde a un pago mediante Cubo Pago.',
          });
        }

        if (payment.status !== PaymentStatus.PENDING) {
          throw new ConflictException({
            code: 'PAYMENT_NOT_PENDING',
            message: `El pago en estado ${payment.status} no admite reintento.`,
          });
        }

        const attempts = await tx
          .createQueryBuilder(PaymentAttempt, 'att')
          .setLock('pessimistic_write')
          .where('att.paymentId = :paymentId', { paymentId: payment.id })
          .orderBy('att.createdAt', 'ASC')
          .getMany();

        const now = new Date();
        const blockingAttempt = attempts.find(
          (a) =>
            a.status === PaymentAttemptStatus.PENDING ||
            a.status === PaymentAttemptStatus.UNCERTAIN ||
            (a.status === PaymentAttemptStatus.ACTIVE &&
              (!a.expiresAt || a.expiresAt > now)),
        );

        if (blockingAttempt) {
          throw new ConflictException({
            code: 'CUBO_RETRY_BLOCKED_ACTIVE_OR_UNCERTAIN',
            message:
              'Existe un intento de pago activo o en conciliación; no se puede emitir un nuevo enlace.',
          });
        }

        if (order.paymentDeadline && order.paymentDeadline <= now) {
          throw new ConflictException({
            code: 'PAYMENT_LINK_EXPIRED',
            message: 'El plazo de pago de la orden ha expirado.',
          });
        }

        const reservations = await tx
          .createQueryBuilder(InventoryReservation, 'res')
          .setLock('pessimistic_write')
          .where('res.orderId = :orderId', { orderId: order.id })
          .orderBy('res.id', 'ASC')
          .getMany();

        const orderItems = await tx.find(OrderItem, {
          where: { order: { id: order.id } },
          relations: ['product'],
        });

        const requiredQty = orderItems.reduce(
          (sum, it) => sum + Number(it.quantity || 0),
          0,
        );
        const activeReservedQty = reservations
          .filter(
            (r) =>
              r.status === ReservationStatus.ACTIVE &&
              (!r.expiresAt || r.expiresAt > now),
          )
          .reduce((sum, r) => sum + Number(r.quantity || 0), 0);

        if (
          reservations.length === 0 ||
          requiredQty <= 0 ||
          activeReservedQty < requiredQty
        ) {
          throw new ConflictException({
            code: 'RESERVATION_EXPIRED_OR_MISSING',
            message:
              'Las reservas de inventario de la orden ya expiraron o son insuficientes para reintentar.',
          });
        }

        const expectedAmountCents = new Decimal(payment.amount)
          .mul(100)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber();

        const newAttemptId = crypto.randomUUID();
        const newAttempt = tx.create(PaymentAttempt, {
          id: newAttemptId,
          paymentId: payment.id,
          expectedAmountCents,
          currency: 'USD',
          status: PaymentAttemptStatus.PENDING,
        });
        await tx.save(PaymentAttempt, newAttempt);

        return {
          order: {
            id: order.id,
            orderNumber: order.orderNumber,
            totalAmount: order.totalAmount,
          },
          payment: {
            id: payment.id,
            amount: payment.amount,
            currency: payment.currency || 'USD',
          },
          contact: {
            fullName: order.customerName,
            email: order.customerEmail,
            phone: order.customerPhone || '+50370000000',
          },
          items: orderItems.map((it) => ({
            name: it.product?.commercialName || 'Producto COCOA',
            quantity: it.quantity,
            unitPrice: Number(it.unitPrice).toFixed(2),
          })),
          shippingTotal: order.deliveryCost,
          globalDiscountTotal: '0.00',
          existingAttemptId: newAttemptId,
        };
      },
    );

    const cuboLink = await this.cuboService.generateOneUseLink(linkInput);

    return {
      orderId: linkInput.order.id,
      orderNumber: linkInput.order.orderNumber,
      paymentId: linkInput.payment.id,
      attemptId: cuboLink.attemptId,
      paymentMethod: PaymentMethod.CUBO,
      paymentStatus: PaymentStatus.PENDING,
      linkStatus: 'AVAILABLE',
      paymentUrl: cuboLink.redirectUrl,
      expiresAt: null,
    };
  }
}
