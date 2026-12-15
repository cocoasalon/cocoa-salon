import { Injectable, Module, OnModuleInit, Optional } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Order } from '../orders/entities/order.entity';
import { PaymentAttempt } from './entities/payment-attempt.entity';
import { PaymentEvent } from './entities/payment-event.entity';
import { PaymentReceipt } from './entities/payment-receipt.entity';
import { Payment } from './entities/payment.entity';
import {
  PAYMENT_COMPLETION_PORT,
  PaymentCompletionEvent,
  PaymentCompletionPort,
} from './interfaces/payment-completion.interface';
import { PaymentReceiptController } from './payment-receipt.controller';
import { PaymentReceiptService } from './payment-receipt.service';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { CuboModule } from './providers/cubo/cubo.module';
import { CuboPaymentConfirmationService } from './providers/cubo/cubo-payment-confirmation.service';

@Injectable()
export class PaymentCompletionDispatcher implements PaymentCompletionPort {
  private handler?: PaymentCompletionPort;

  registerHandler(handler: PaymentCompletionPort): void {
    this.handler = handler;
  }

  async onPaymentCompleted(event: PaymentCompletionEvent): Promise<void> {
    if (this.handler) {
      await this.handler.onPaymentCompleted(event);
    }
  }
}

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Payment,
      PaymentAttempt,
      PaymentEvent,
      PaymentReceipt,
      Order,
    ]),
    AuthModule,
    CuboModule,
  ],
  controllers: [PaymentsController, PaymentReceiptController],
  providers: [
    PaymentsService,
    PaymentReceiptService,
    PaymentCompletionDispatcher,
    {
      provide: PAYMENT_COMPLETION_PORT,
      useExisting: PaymentCompletionDispatcher,
    },
  ],
  exports: [
    PaymentsService,
    PaymentReceiptService,
    CuboModule,
    TypeOrmModule,
    PaymentCompletionDispatcher,
    PAYMENT_COMPLETION_PORT,
  ],
})
export class PaymentsModule implements OnModuleInit {
  constructor(
    private readonly dispatcher: PaymentCompletionDispatcher,
    @Optional()
    private readonly cuboConfirmationService?: CuboPaymentConfirmationService,
    @Optional()
    private readonly paymentReceiptService?: PaymentReceiptService,
  ) {}

  onModuleInit(): void {
    this.cuboConfirmationService?.setCompletionPort(this.dispatcher);
    if (this.paymentReceiptService) {
      this.cuboConfirmationService?.setReceiptService(
        this.paymentReceiptService,
      );
    }
  }
}
