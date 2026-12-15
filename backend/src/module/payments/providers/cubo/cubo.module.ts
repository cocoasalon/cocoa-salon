import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { cuboConfig } from '../../../../config/cubo.config';
import { Order } from '../../../orders/entities/order.entity';
import { CuboProviderService } from '../../cubo-provider.service';
import { PaymentAttempt } from '../../entities/payment-attempt.entity';
import { PaymentEvent } from '../../entities/payment-event.entity';
import { PaymentReceipt } from '../../entities/payment-receipt.entity';
import { Payment } from '../../entities/payment.entity';
import { CLOCK_PORT, SystemClock } from './__testing__/mock-clock';
import {
  CUBO_HTTP_CLIENT,
  FetchCuboHttpClient,
} from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import { CUBO_PAYMENT_PROVIDER } from './cubo-payment-provider.interface';
import { CuboTransactionNormalizer } from './cubo-transaction-normalizer';
import { CuboPaymentsController } from './cubo-payments.controller';
import { CuboPaymentConfirmationService } from './cubo-payment-confirmation.service';
import { CuboReconciliationService } from './cubo-reconciliation.service';
import { CuboRetryService } from './cubo-retry.service';
import { CuboStatusService } from './cubo-status.service';
import { CuboTelemetryService } from './cubo-telemetry.service';
import { CuboWebhookController } from './cubo-webhook.controller';
import { CuboWebhookVerificationService } from './cubo-webhook-verification.service';
import { CuboWebhookService } from './cubo-webhook.service';
import { CuboService } from './cubo.service';

@Module({
  imports: [
    ConfigModule.forFeature(cuboConfig),
    TypeOrmModule.forFeature([
      Order,
      Payment,
      PaymentAttempt,
      PaymentEvent,
      PaymentReceipt,
    ]),
  ],
  controllers: [CuboPaymentsController, CuboWebhookController],
  providers: [
    CuboProviderService,
    CuboPaymentPayloadBuilder,
    CuboTransactionNormalizer,
    CuboStatusService,
    CuboRetryService,
    CuboPaymentConfirmationService,
    CuboReconciliationService,
    CuboWebhookVerificationService,
    CuboWebhookService,
    CuboService,
    CuboTelemetryService,
    {
      provide: CLOCK_PORT,
      useClass: SystemClock,
    },
    {
      provide: CUBO_HTTP_CLIENT,
      useClass: FetchCuboHttpClient,
    },
    CuboHttpAdapter,
    {
      provide: CUBO_PAYMENT_PROVIDER,
      useExisting: CuboHttpAdapter,
    },
  ],
  exports: [
    CuboProviderService,
    CuboPaymentPayloadBuilder,
    CuboTransactionNormalizer,
    CuboStatusService,
    CuboRetryService,
    CuboPaymentConfirmationService,
    CuboReconciliationService,
    CuboWebhookVerificationService,
    CuboWebhookService,
    CuboService,
    CuboTelemetryService,
    CUBO_PAYMENT_PROVIDER,
    CLOCK_PORT,
  ],
})
export class CuboModule {}
