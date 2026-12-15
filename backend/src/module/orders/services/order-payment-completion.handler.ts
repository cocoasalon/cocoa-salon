import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import {
  PaymentCompletionEvent,
  PaymentCompletionPort,
} from '../../payments/interfaces/payment-completion.interface';
import { PaymentCompletionDispatcher } from '../../payments/payments.module';

/**
 * Adaptador desacoplado en OrdersModule que recibe notificaciones de
 * finalización de pago desde PaymentsModule sin crear dependencias circulares.
 */
@Injectable()
export class OrderPaymentCompletionHandler
  implements PaymentCompletionPort, OnModuleInit
{
  private readonly logger = new Logger(OrderPaymentCompletionHandler.name);

  constructor(
    @Optional()
    private readonly dispatcher?: PaymentCompletionDispatcher,
  ) {}

  onModuleInit(): void {
    this.dispatcher?.registerHandler(this);
  }

  async onPaymentCompleted(event: PaymentCompletionEvent): Promise<void> {
    this.logger.log(
      `order_payment_completion_received orderId=${event.orderId} attemptId=${event.attemptId} status=${event.status}`,
    );
  }
}
