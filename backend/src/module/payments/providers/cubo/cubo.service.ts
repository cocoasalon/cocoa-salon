import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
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
import { CuboTelemetryService } from './cubo-telemetry.service';
import {
  CUBO_PAYMENT_PROVIDER,
  CuboProviderError,
} from './cubo-payment-provider.interface';
import type { CuboPaymentProvider } from './cubo-payment-provider.interface';
import { parseAndValidateCuboPaymentResponse } from './dto/cubo-payment-response.dto';
import {
  NormalizedCuboTransaction,
  normalizeCuboTransaction,
} from './cubo-transaction-normalizer';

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
  existingAttemptId?: string;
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
    @Optional()
    private readonly dataSource: DataSource | undefined,
    private readonly providerService: CuboProviderService,
    private readonly payloadBuilder: CuboPaymentPayloadBuilder,
    @Inject(CUBO_PAYMENT_PROVIDER)
    private readonly cuboProvider: CuboPaymentProvider,
    @Optional()
    private readonly telemetry?: CuboTelemetryService,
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

    const rawPaymentDecimal = new Decimal(input.payment.amount);
    if (
      !rawPaymentDecimal.isFinite() ||
      rawPaymentDecimal.lte(0) ||
      rawPaymentDecimal.decimalPlaces() > 2
    ) {
      throw new BadRequestException({
        code: 'INVALID_CUBO_AMOUNT',
        message:
          'El monto del pago debe ser positivo y tener como máximo 2 decimales.',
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

    // 2. Reutilizar PaymentAttempt PENDING pre-creado en la transacción local o persistir uno nuevo ANTES de red
    let attemptId: string;
    if (input.existingAttemptId) {
      const existingPending = await this.attemptRepository.findOne({
        where: {
          id: input.existingAttemptId,
          paymentId: input.payment.id,
        },
      });
      if (!existingPending) {
        throw new NotFoundException({
          code: 'CUBO_ATTEMPT_NOT_FOUND',
          message: 'El intento de pago inicial no existe.',
        });
      }
      attemptId = existingPending.id;
    } else {
      attemptId = randomUUID();
      const pendingAttempt = this.attemptRepository.create({
        id: attemptId,
        paymentId: input.payment.id,
        expectedAmountCents: built.amountCents,
        currency: 'USD',
        status: PaymentAttemptStatus.PENDING,
      });
      await this.attemptRepository.save(pendingAttempt);
    }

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
    const linkStart = Date.now();
    try {
      rawResponse = await this.cuboProvider.createOneUseLink(
        requestPayload,
        attemptId,
        correlationId,
      );
      this.telemetry?.recordLinkGeneration(
        Date.now() - linkStart,
        correlationId,
        'AVAILABLE',
      );
    } catch (error: any) {
      const isCertainFailure =
        error instanceof CuboProviderError &&
        error.category === 'certainFailure';

      this.telemetry?.recordLinkGeneration(
        Date.now() - linkStart,
        correlationId,
        isCertainFailure ? 'REJECTED' : 'UNCERTAIN',
      );
      if (!isCertainFailure) {
        this.telemetry?.recordUncertainAttempt(correlationId);
      }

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

  /**
   * Consulta autorizada por paymentIntentToken perteneciente exclusivamente a COCOA,
   * normaliza la respuesta externa y actualiza evidencia verificada sin confirmar pagos ante discrepancias.
   */
  async queryTransactionByToken(
    paymentIntentToken: string,
    correlationId: string = randomUUID(),
  ): Promise<
    NormalizedCuboTransaction & {
      attemptId: string;
      paymentId: string;
      inconclusive?: boolean;
    }
  > {
    const cleanToken = (paymentIntentToken || '').trim();
    if (!cleanToken) {
      throw new BadRequestException({
        code: 'CUBO_TOKEN_REQUIRED',
        message: 'paymentIntentToken es obligatorio.',
      });
    }

    // 1. Verificar propiedad COCOA antes de emitir consulta externa
    const attempt = await this.attemptRepository.findOne({
      where: { paymentIntentToken: cleanToken },
      relations: ['payment', 'payment.order'],
    });

    if (!attempt || !attempt.payment || !attempt.payment.orderId) {
      throw new NotFoundException({
        code: 'CUBO_ATTEMPT_NOT_FOUND',
        message: 'El token de pago no pertenece a una orden de este comercio.',
      });
    }

    // 2. Consulta GET fuera de transacción de BD
    let rawResponse: unknown;
    try {
      rawResponse = this.cuboProvider.getTransactionByToken
        ? await this.cuboProvider.getTransactionByToken(
            cleanToken,
            correlationId,
          )
        : await this.cuboProvider.getTransaction(cleanToken, correlationId);
    } catch (error: any) {
      if (error instanceof CuboProviderError) {
        // HTTP 404 no se interpreta como rechazo definitivo; se mantiene pendiente para conciliación
        if (error.code === 'CUBO_NOT_FOUND') {
          return {
            attemptId: attempt.id,
            paymentId: attempt.paymentId,
            normalizedStatus: 'PENDING',
            providerStatus: 'NOT_FOUND',
            paymentIntentToken: cleanToken,
            referenceId: attempt.referenceId ?? null,
            authorizationCode: attempt.authorizationCode ?? null,
            amountCents: attempt.expectedAmountCents,
            currency: attempt.currency,
            processedAt: attempt.confirmedAt ?? null,
            contractValidated: false,
            inconclusive: true,
          };
        }

        if (
          error.code === 'CUBO_AUTH_ERROR' ||
          error.code === 'CUBO_CONFIG_ERROR'
        ) {
          throw new BadGatewayException({
            code: error.code,
            message: 'Error de autorización o configuración con Cubo Pago.',
          });
        }

        if (
          error.code === 'CUBO_RATE_LIMITED' ||
          error.code === 'CUBO_UPSTREAM_ERROR' ||
          error.code === 'CUBO_TIMEOUT' ||
          error.code === 'CUBO_NETWORK_ERROR'
        ) {
          throw new ServiceUnavailableException({
            code: error.code,
            message:
              'Cubo Pago no está disponible temporalmente para verificar la transacción.',
          });
        }

        throw new BadGatewayException({
          code: error.code,
          message: 'Respuesta inválida al consultar la transacción en Cubo.',
        });
      }

      throw new ServiceUnavailableException({
        code: 'CUBO_QUERY_UNAVAILABLE',
        message: 'Error al consultar el estado de la transacción en Cubo.',
      });
    }

    // 3. Normalizar y validar evidencia financiera
    const normalized = normalizeCuboTransaction(
      rawResponse,
      {
        paymentIntentToken: cleanToken,
        expectedAmountCents: attempt.expectedAmountCents,
        expectedCurrency: attempt.currency,
      },
      correlationId,
    );

    if (
      normalized.normalizedStatus === 'APPROVED' &&
      normalized.contractValidated
    ) {
      await this.persistAttemptTransition(attempt.id, {
        status: PaymentAttemptStatus.SUCCEEDED,
        referenceId: normalized.referenceId,
        authorizationCode: normalized.authorizationCode,
        confirmedAt: normalized.processedAt ?? new Date(),
      });
    } else if (normalized.normalizedStatus === 'REJECTED') {
      await this.persistAttemptTransition(attempt.id, {
        status: PaymentAttemptStatus.REJECTED,
        referenceId: normalized.referenceId ?? attempt.referenceId ?? null,
      });
    } else if (!normalized.contractValidated && normalized.mismatchReason) {
      this.logger.warn(
        `cubo_query_contract_mismatch attemptId=${attempt.id} reason=${normalized.mismatchReason} correlationId=${correlationId}`,
      );
    }

    return {
      attemptId: attempt.id,
      paymentId: attempt.paymentId,
      ...normalized,
    };
  }

  private async persistAttemptTransition(
    attemptId: string,
    patch: Partial<PaymentAttempt>,
  ): Promise<void> {
    const txRunner = this.dataSource ?? this.attemptRepository.manager;
    await txRunner.transaction(async (manager) => {
      await manager.update(PaymentAttempt, { id: attemptId }, patch);
    });
  }
}
