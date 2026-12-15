import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DeliveryMethod } from '../orders/enums/delivery-method.enum';
import { OrderStatus } from '../orders/enums/order-status.enum';
import { Order } from '../orders/entities/order.entity';
import { OrderCancellationCoordinatorService } from '../orders/services/order-cancellation-coordinator.service';
import { OrderStateMachineService } from '../orders/services/order-state-machine.service';
import { OrderStateTransitionService } from '../orders/services/order-state-transition.service';
import { PosPaymentMethod } from '../sales/enums/pos-payment-method.enum';
import { Payment } from './entities/payment.entity';
import { PaymentMethod } from './enums/payment-method.enum';
import { PaymentProvider } from './enums/payment-provider.enum';
import { PaymentStatus } from './enums/payment-status.enum';
import { PaymentsService } from './payments.service';

describe('BE-CUBO-20: Protección de rutas internas y separación ERP/POS/Cubo', () => {
  let paymentsService: PaymentsService;
  let stateTransitionService: OrderStateTransitionService;
  let cancellationCoordinator: OrderCancellationCoordinatorService;
  let mockPaymentRepo: any;
  let mockOrderRepo: any;
  let storedPayment: any;

  const orderId = 'a1111111-1111-4111-8111-111111111111';
  const paymentId = 'b2222222-2222-4222-8222-222222222222';
  const adminActor = { id: 'admin-1', roles: [{ name: 'ADMIN' }] };

  beforeEach(async () => {
    storedPayment = {
      id: paymentId,
      orderId,
      paymentMethod: PaymentMethod.CUBO,
      provider: PaymentProvider.CUBO,
      status: PaymentStatus.PENDING,
      amount: '50.00',
      currency: 'USD',
    };

    const tx = {
      findOne: jest.fn().mockImplementation(async (cls: any) => {
        if (cls === Payment) return storedPayment;
        if (cls === Order) {
          return { id: orderId, totalAmount: '50.00' };
        }
        return null;
      }),
      create: jest.fn((_c: any, d: any) => d),
      save: jest.fn(async (_c: any, d: any) => d),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    mockPaymentRepo = {
      findOne: jest.fn().mockImplementation(async () => storedPayment),
      manager: {
        transaction: jest.fn(async (cb: any) => cb(tx)),
      },
    };

    mockOrderRepo = {
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        OrderStateMachineService,
        OrderStateTransitionService,
        OrderCancellationCoordinatorService,
        { provide: getRepositoryToken(Payment), useValue: mockPaymentRepo },
        { provide: getRepositoryToken(Order), useValue: mockOrderRepo },
      ],
    }).compile();

    paymentsService = module.get(PaymentsService);
    stateTransitionService = module.get(OrderStateTransitionService);
    cancellationCoordinator = module.get(OrderCancellationCoordinatorService);
  });

  it('rechaza creación manual de pago CUBO en PaymentsService.createPayment', async () => {
    await expect(
      paymentsService.createPayment({
        orderId,
        paymentMethod: PaymentMethod.CUBO,
      } as any),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_MANUAL_PAYMENT_FORBIDDEN' },
    });
  });

  it('rechaza simulación processCardPayment sobre un pago CUBO', async () => {
    await expect(
      paymentsService.processCardPayment(paymentId, {
        responseCode: '00',
      } as any),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_SIMULATED_CARD_FORBIDDEN' },
    });
  });

  it('prohíbe markAsApproved y markAsFailed directos sobre pagos CUBO', async () => {
    await expect(
      paymentsService.markAsApproved(paymentId, { externalReference: 'manual' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      paymentsService.markAsFailed(paymentId, { responseCode: '99' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('prohíbe requestRefund simulado sobre pagos CUBO', async () => {
    storedPayment.status = PaymentStatus.APPROVED;

    await expect(
      paymentsService.requestRefund(paymentId, { simulateGateway: 'SUCCESS' } as any),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_SIMULATED_REFUND_FORBIDDEN' },
    });
  });

  it('impide que PATCH /orders/:id/status avance o entregue una orden CUBO sin pago APPROVED (incluso con confirmPayment=true)', async () => {
    const cuboOrder: any = {
      id: orderId,
      orderNumber: 'ORD20001',
      status: OrderStatus.READY_FOR_PICKUP,
      deliveryMethod: DeliveryMethod.PICKUP,
      paymentMethod: PaymentMethod.CUBO,
      payment: storedPayment,
      delivery: { branchId: 'branch-1' },
      items: [],
    };

    const fakeTx: any = {
      findOne: jest.fn().mockResolvedValue(storedPayment),
      save: jest.fn(),
    };

    await expect(
      stateTransitionService.processOrderStateTransition(
        cuboOrder,
        { status: OrderStatus.DELIVERED, confirmPayment: true },
        adminActor,
        fakeTx,
      ),
    ).rejects.toThrow(BadRequestException);

    cuboOrder.status = OrderStatus.NEW;
    cuboOrder.deliveryMethod = DeliveryMethod.HOME_DELIVERY;
    await expect(
      stateTransitionService.processOrderStateTransition(
        cuboOrder,
        { status: OrderStatus.PENDING },
        adminActor,
        fakeTx,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('bloquea reembolso simulado al cancelar orden CUBO APPROVED y deriva a REFUND_PENDING manual', async () => {
    storedPayment.status = PaymentStatus.APPROVED;
    const cuboOrder: any = {
      id: orderId,
      orderNumber: 'ORD20002',
      status: OrderStatus.PENDING,
      deliveryMethod: DeliveryMethod.HOME_DELIVERY,
      paymentMethod: PaymentMethod.CUBO,
      items: [],
    };

    const fakeTx: any = {
      findOne: jest.fn().mockImplementation(async (cls: any) => {
        if (cls === Payment) return storedPayment;
        return null;
      }),
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((_c: any, d: any) => d),
      save: jest.fn(async (_c: any, d: any) => d),
    };

    await expect(
      cancellationCoordinator.cancelOrder(
        cuboOrder,
        fakeTx,
        adminActor,
        'Cancelación con simulación prohibida',
        'corr-cancel-1',
        { simulateGateway: 'SUCCESS' },
      ),
    ).rejects.toMatchObject({
      response: { code: 'CUBO_SIMULATED_REFUND_FORBIDDEN' },
    });

    const manualCancel = await cancellationCoordinator.cancelOrder(
      cuboOrder,
      fakeTx,
      adminActor,
      'Cancelación manual controlada',
      'corr-cancel-2',
    );
    expect(manualCancel.paymentUpdatedStatus).toBe(PaymentStatus.REFUND_PENDING);
  });

  it('preserva PosPaymentMethod (CASH, CARD, TRANSFER) intacto para POS', () => {
    expect(Object.values(PosPaymentMethod)).toEqual([
      'CASH',
      'CARD',
      'TRANSFER',
    ]);
  });
});
