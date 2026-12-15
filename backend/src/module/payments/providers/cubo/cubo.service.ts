import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import Decimal from 'decimal.js';
import { randomUUID } from 'node:crypto';
import { DataSource, In, Repository } from 'typeorm';
import { Order } from '../../../orders/entities/order.entity';
import { CuboProviderService } from '../../cubo-provider.service';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { Payment } from '../../entities/payment.entity';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import {
  CUBO_PAYMENT_PROVIDER,
  CuboProviderError,
} from './cubo-payment-provider.interface';
import type { CuboPaymentProvider } from './cubo-payment-provider.interface';
import { parseAndValidateCuboPaymentResponse } from './dto/cubo-payment-response.dto';

export interface GenerateCuboOneUseLinkInput {
  order: Pick<Order, 'id' | 'orderNumber' | 'totalAmount'>;
  payment: Pick<Payment, 'id' | 'amount' | 'currency'>;
  contact: {
    fullName?: string | null;
    email?: string | null;
    phone: string;
  };
  items: Array<{
    name: string;
    quantity: number;
    unitPrice?: string | number;
    imageUrl?: string | null;
  }>;
  shippingTotal?: string | number;
  globalDiscountTotal?: string | number;
  externalBranchId?: number;
  correlationId?: string;
}

export interface CuboOneUseLinkResult {
  attemptId: string;
  redirectUrl: string;
  amountCents: number;
  currency: 'USD';
  status: PaymentAttemptStatus.ACTIVE;
}

@Injectable()
export class CuboService {
  private readonly logger = new Logger(CuboService.name);

  constructor(
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository: Repository<PaymentAttempt>,
    private readonly dataSource: DataSource,
    private readonly providerService: CuboProviderService,
    private readonly payloadBuilder: CuboPaymentPayloadBuilder,
    @Inject(CUBO_PAYMENT_PROVIDER)
    private readonly cuboProvider: CuboPaymentProvider,
  ) {}

  async generateOneUseLink(
    input: GenerateCuboOneUseLinkInput,
  ): Promise<CuboOneUseLinkResult> {
    const correlationId = input.correlationId || randomUUID();
    const cfg = this.providerService.assertReadyForCardCharge();

    const currency = (input.payment.currency || 'USD').trim().toUpperCase();
    if (currency !== 'USD') {
      throw new BadRequestException({
        code: 'UNSUPPORTED_CUBO_CURRENCY',
        message: 'Cubo Pago solo admite pagos en USD.',
      });
    }

    const built = this.payloadBuilder.build({
      orderId: input.order.id,
      orderNumber: input.order.orderNumber,
      attemptId: 'pending-assignment',
      currency,
      redirectUri: cfg.returnUrl,
      contact: input.contact,
      items: input.items,
      shippingTotal: input.shippingTotal,
      globalDiscountTotal: input.globalDiscountTotal,
      externalBranchId: input.externalBranchId,
    });

    const expectedPaymentCents = new Decimal(input.payment.amount)
      .mul(100)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();

    if (built.amountCents !== expectedPaymentCents) {
      throw new BadRequestException({
        code: 'CUBO_AMOUNT_MISMATCH',
        message:
          'El importe calculado no coincide con el monto persistido del pago.',
      });
    }

    // 1. Bloqueo de reemisión automática si existe un intento UNCERTAIN o SUCCEEDED
    const blockingAttempt = await this.attemptRepository.findOne({
      where: {
        paymentId: input.payment.id,
        status: In([
          PaymentAttemptStatus.UNCERTAIN,
          PaymentAttemptStatus.SUCCEEDED,
        ]),
      },
      order: { createdAt: 'DESC' },
    });

    if (blockingAttempt) {
      const isSucceeded =
        blockingAttempt.status === PaymentAttemptStatus.SUCCEEDED;
      throw new ConflictException({
        code: isSucceeded
          ? 'CUBO_PAYMENT_ALREADY_SUCCEEDED'
          : 'CUBO_UNCERTAIN_ATTEMPT_EXISTS',
        message: isSucceeded
          ? 'El pago ya cuenta con un intento confirmado.'
          : 'Existe un intento previo en estado incierto; requiere verificación antes de emitir un nuevo link.',
      });
    }

    // 2. Persistir PaymentAttempt en estado PENDING ANTES de invocar red externa
    const attemptId = randomUUID();
    const pendingAttempt = this.attemptRepository.create({
      id: attemptId,
      paymentId: input.payment.id,
      expectedAmountCents: built.amountCents,
      currency: 'USD',
      status: PaymentAttemptStatus.PENDING,
    });
    await this.attemptRepository.save(pendingAttempt);

    const requestPayload = {
      ...built.payload,
      redirectUri: cfg.returnUrl,
      metadata: {
        orderId: input.order.id,
        attemptId,
      },
    };

    // 3. Llamada HTTP externa FUERA de cualquier transacción de inventario o BD
    let rawResponse: unknown;
    try {
      rawResponse = await this.cuboProvider.createOneUseLink(
        requestPayload,
        attemptId,
        correlationId,
      );
    } catch (error: any) {
      const isCertainFailure =
        error instanceof CuboProviderError &&
        error.category === 'certainFailure';

      await this.persistAttemptTransition(attemptId, {
        status: isCertainFailure
          ? PaymentAttemptStatus.REJECTED
          : PaymentAttemptStatus.UNCERTAIN,
      });

      this.logger.warn(
        `cubo_link_generation_failed attemptId=${attemptId} outcome=${isCertainFailure ? 'REJECTED' : 'UNCERTAIN'} correlationId=${correlationId}`,
      );

      throw new BadGatewayException({
        code: isCertainFailure
          ? 'CUBO_LINK_REJECTED'
          : 'CUBO_LINK_DELIVERY_UNCERTAIN',
        message: isCertainFailure
          ? 'La pasarela rechazó la solicitud del link de pago.'
          : 'No se pudo confirmar la creación del link de pago; no reintente automáticamente.',
      });
    }

    // 4. Validación estricta de respuesta (dominio autorizado, moneda USD y monto exacto en centavos)
    let parsed;
    try {
      parsed = parseAndValidateCuboPaymentResponse(rawResponse);
      if (parsed.currency.iso.trim().toUpperCase() !== 'USD') {
        throw new Error('Currency mismatch');
      }
      const returnedCents = new Decimal(parsed.amount)
        .mul(100)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber();
      if (returnedCents !== built.amountCents) {
        throw new Error('Amount mismatch');
      }
    } catch {
      await this.persistAttemptTransition(attemptId, {
        status: PaymentAttemptStatus.UNCERTAIN,
      });
      this.logger.warn(
        `cubo_link_response_contract_mismatch attemptId=${attemptId} correlationId=${correlationId}`,
      );
      throw new BadGatewayException({
        code: 'CUBO_INVALID_LINK_RESPONSE',
        message:
          'La respuesta de Cubo Pago no superó la validación de integridad.',
      });
    }

    // 5. Transacción corta post-red hacia ACTIVE
    await this.persistAttemptTransition(attemptId, {
      status: PaymentAttemptStatus.ACTIVE,
      paymentIntentToken: parsed.paymentIntentToken,
      redirectUrl: parsed.cuboRedirectUri,
    });

    return {
      attemptId,
      redirectUrl: parsed.cuboRedirectUri,
      amountCents: built.amountCents,
      currency: 'USD',
      status: PaymentAttemptStatus.ACTIVE,
    };
  }

  private async persistAttemptTransition(
    attemptId: string,
    patch: Partial<PaymentAttempt>,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.update(PaymentAttempt, { id: attemptId }, patch);
    });
  }
}
