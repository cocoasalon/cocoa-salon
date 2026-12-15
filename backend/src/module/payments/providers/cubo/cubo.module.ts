import { Module } from '@nestjs/common';
import { CuboProviderService } from '../../cubo-provider.service';
import {
  CUBO_HTTP_CLIENT,
  FetchCuboHttpClient,
} from './cubo-http-client.interface';
import { CuboHttpAdapter } from './cubo-http.adapter';
import { CUBO_PAYMENT_PROVIDER } from './cubo-payment-provider.interface';
import { CuboPaymentPayloadBuilder } from './cubo-payment-payload.builder';

@Module({
  providers: [
    CuboProviderService,
    CuboPaymentPayloadBuilder,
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
    CuboHttpAdapter,
    CUBO_PAYMENT_PROVIDER,
  ],
})
export class CuboModule {}
