import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CuboProviderService } from '../../cubo-provider.service';
import { PaymentAttempt } from '../../entities/payment-attempt.entity';
import {
  CUBO_HTTP_CLIENT,
  FetchCuboHttpClient,
} from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { CUBO_PAYMENT_PROVIDER } from './cubo-payment-provider.interface';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';
import { CuboService } from './cubo.service';

@Module({
  imports: [TypeOrmModule.forFeature([PaymentAttempt])],
  providers: [
    CuboProviderService,
    CuboPaymentPayloadBuilder,
    CuboService,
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
    CuboService,
    CuboHttpAdapter,
    CUBO_PAYMENT_PROVIDER,
  ],
})
export class CuboModule {}
