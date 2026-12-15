import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as crypto from 'node:crypto';
import { Repository } from 'typeorm';
import { PaymentAttempt } from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { CuboTelemetryService } from './cubo-telemetry.service';
import {
  CuboWebhookVerificationResult,
  CuboWebhookVerificationService,
} from './cubo-webhook-verification.service';
import { CuboWebhookDto } from './dto/cubo-webhook.dto';

export const CUBO_WEBHOOK_VERIFIER = Symbol('CUBO_WEBHOOK_VERIFIER');

export interface CuboWebhookVerifier {
  isEnabled(): boolean;
  verify(
    headers: Record<string, string | string[] | undefined>,
    payload: CuboWebhookDto,
  ): boolean;
}

export interface CuboWebhookAck {
  received: true;
  duplicate: boolean;
  eventKey: string;
  associated: boolean;
  verification?: CuboWebhookVerificationResult;
}

const SENSITIVE_KEYS = new Set([
  'pan',
  'cardnumber',
  'card_number',
  'cvv',
  'cvc',
  'expiry',
  'expmonth',
  'expyear',
  'x-api-key',
  'apikey',
  'api_key',
  'authorization',
  'secret',
  'password',
]);

@Injectable()
export class CuboWebhookService {
  private readonly logger = new Logger(CuboWebhookService.name);

  constructor(
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository: Repository<PaymentAttempt>,
    @InjectRepository(PaymentEvent)
    private readonly eventRepository: Repository<PaymentEvent>,
    @Optional()
    private readonly verificationService?: CuboWebhookVerificationService,
    @Optional()
    @Inject(CUBO_WEBHOOK_VERIFIER)
    private readonly verifier?: CuboWebhookVerifier,
    @Optional()
    private readonly telemetry?: CuboTelemetryService,
  ) {}

  async handleWebhook(
    payload: CuboWebhookDto,
    headers: Record<string, string | string[] | undefined> = {},
  ): Promise<CuboWebhookAck> {
    if (this.verifier?.isEnabled() && !this.verifier.verify(headers, payload)) {
      throw new UnauthorizedException({
        code: 'CUBO_WEBHOOK_UNAUTHORIZED',
        message: 'Firma o cabecera de autenticidad de webhook inválida.',
      });
    }

    const canonical = `cubo:${payload.identifier}:${payload.status}:${payload.referenceId ?? 'none'}:${payload.processedAt}`;
    const eventKey = crypto
      .createHash('sha256')
      .update(canonical)
      .digest('hex');

    // Correlación estricta únicamente por paymentIntentToken en BD (nunca confiar en metadata.orderId)
    const attempt = await this.attemptRepository.findOne({
      where: { paymentIntentToken: payload.identifier },
    });

    const sanitizedPayload = this.sanitizePayload(payload);
    const eventType = attempt
      ? `CUBO_WEBHOOK_${payload.status}`
      : 'CUBO_WEBHOOK_UNASSOCIATED';

    try {
      const event = this.eventRepository.create({
        attemptId: attempt?.id ?? null,
        paymentId: attempt?.paymentId ?? null,
        eventKey,
        eventType,
        status: payload.status,
        rawPayload: sanitizedPayload,
        processedAt: new Date(payload.processedAt),
      });
      const savedEvent = await this.eventRepository.save(event);

      let verification: CuboWebhookVerificationResult | undefined;
      if (this.verificationService) {
        try {
          verification =
            await this.verificationService.verifyPersistedEvent(savedEvent);
        } catch (verifyErr: any) {
          this.logger.warn(
            `cubo_webhook_verification_deferred eventKey=${eventKey} code=${verifyErr?.code || 'VERIFY_ERR'}`,
          );
        }
      }

      return {
        received: true,
        duplicate: false,
        eventKey,
        associated: Boolean(attempt),
        ...(verification ? { verification } : {}),
      };
    } catch (err: any) {
      if (
        err?.code === '23505' ||
        err?.message?.includes('unique constraint') ||
        err?.message?.includes('duplicate key')
      ) {
        this.telemetry?.recordWebhookDeduplicated(eventKey);
        return {
          received: true,
          duplicate: true,
          eventKey,
          associated: Boolean(attempt),
        };
      }

      this.logger.error(
        `cubo_webhook_persistence_failed eventKey=${eventKey} status=${payload.status} code=${err?.code || 'DB_ERROR'}`,
      );
      throw new ServiceUnavailableException({
        code: 'WEBHOOK_PERSISTENCE_UNAVAILABLE',
        message: 'Error temporal al persistir el evento de webhook.',
      });
    }
  }

  private sanitizePayload(payload: CuboWebhookDto): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(payload)) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        continue;
      }
      if (key === 'metadata') {
        out.metadataUntrusted = value;
        continue;
      }
      out[key] = value;
    }
    return out;
  }
}
