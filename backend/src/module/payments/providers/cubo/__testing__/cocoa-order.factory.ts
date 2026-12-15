import { randomUUID } from 'node:crypto';
import { Order } from '../../../../orders/entities/order.entity';
import { OrderStatus } from '../../../../orders/enums/order-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../../entities/payment-attempt.entity';
import { Payment } from '../../../entities/payment.entity';
import { PaymentMethod } from '../../../enums/payment-method.enum';
import { PaymentProvider } from '../../../enums/payment-provider.enum';
import { PaymentStatus } from '../../../enums/payment-status.enum';

export interface CocoaOrderBundle {
  order: Pick<Order, 'id' | 'orderNumber' | 'totalAmount' | 'status'>;
  payment: Pick<
    Payment,
    'id' | 'orderId' | 'amount' | 'currency' | 'paymentMethod' | 'provider' | 'status'
  >;
  attempt: Partial<PaymentAttempt>;
  contact: {
    fullName: string;
    email: string;
    phone: string;
  };
  items: Array<{
    name: string;
    quantity: number;
    unitPrice: string;
    imageUrl?: string;
  }>;
}

export function createCocoaOrderBundle(
  overrides: Partial<CocoaOrderBundle> = {},
): CocoaOrderBundle {
  const orderId = overrides.order?.id ?? randomUUID();
  const paymentId = overrides.payment?.id ?? randomUUID();
  const attemptId = overrides.attempt?.id ?? randomUUID();
  const totalAmount = overrides.order?.totalAmount ?? '40.51';

  return {
    order: {
      id: orderId,
      orderNumber: 'A7K29P4Q',
      totalAmount,
      status: OrderStatus.NEW,
      ...overrides.order,
    },
    payment: {
      id: paymentId,
      orderId,
      amount: totalAmount,
      currency: 'USD',
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
      ...overrides.payment,
    },
    attempt: {
      id: attemptId,
      paymentId,
      expectedAmountCents: 4051,
      currency: 'USD',
      status: PaymentAttemptStatus.PENDING,
      ...overrides.attempt,
    },
    contact: {
      fullName: 'Comprador Prueba',
      email: 'comprador@example.com',
      phone: '+50371234567',
      ...overrides.contact,
    },
    items: overrides.items ?? [
      {
        name: 'Shampoo Cocoa',
        quantity: 1,
        unitPrice: totalAmount,
        imageUrl: 'https://cdn.example.com/products/shampoo.webp',
      },
    ],
  };
}
