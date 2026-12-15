import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { hashGuestToken } from '../../../../common/utils/security.util';
import { Order } from '../../../orders/entities/order.entity';
import { OrderStatus } from '../../../orders/enums/order-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../entities/payment-attempt.entity';
import { Payment } from '../../entities/payment.entity';
import { PaymentMethod } from '../../enums/payment-method.enum';
import { PaymentStatus } from '../../enums/payment-status.enum';
import { CuboPaymentsController } from './cubo-payments.controller';
import { CuboStatusService } from './cubo-status.service';

describe('BE-CUBO-15: CuboStatusService y CuboPaymentsController', () => {
  let service: CuboStatusService;
  let controller: CuboPaymentsController;
  let mockOrderRepo: { findOne: jest.Mock };
  let mockPaymentRepo: { findOne: jest.Mock };
  let mockAttemptRepo: { findOne: jest.Mock };

  const orderId = '11111111-1111-4111-8111-111111111111';
  const customerId = '22222222-2222-4222-8222-222222222222';
  const paymentId = '33333333-3333-4333-8333-333333333333';
  const attemptId = '44444444-4444-4444-8444-444444444444';

  beforeEach(async () => {
    mockOrderRepo = { findOne: jest.fn() };
    mockPaymentRepo = { findOne: jest.fn() };
    mockAttemptRepo = { findOne: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CuboPaymentsController],
      providers: [
        CuboStatusService,
        { provide: getRepositoryToken(Order), useValue: mockOrderRepo },
        { provide: getRepositoryToken(Payment), useValue: mockPaymentRepo },
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: mockAttemptRepo,
        },
      ],
    }).compile();

    service = module.get(CuboStatusService);
    controller = module.get(CuboPaymentsController);
  });

  it('permite consultar estado a cliente autenticado dueño de la orden y omite secretos/referencias internas', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: orderId,
      orderNumber: 'ORD12345',
      customerId,
      guestOrderAccessTokenHash: null,
      totalAmount: '50.00',
      status: OrderStatus.NEW,
    });
    mockPaymentRepo.findOne.mockResolvedValue({
      id: paymentId,
      orderId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.PENDING,
      amount: '50.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValue({
      id: attemptId,
      paymentId,
      status: PaymentAttemptStatus.ACTIVE,
      redirectUrl: 'https://checkout.cubopago.com/pay/tok_safe',
      referenceId: 'ref_internal_secret',
      authorizationCode: 'AUTH999',
      expiresAt: null,
    });

    const result = await controller.getStatus(
      orderId,
      { user: { id: customerId } },
      undefined,
    );

    expect(result).toEqual({
      orderId,
      orderNumber: 'ORD12345',
      paymentMethod: PaymentMethod.CUBO,
      paymentStatus: PaymentStatus.PENDING,
      uiStatus: 'PENDING',
      attemptId,
      linkStatus: 'AVAILABLE',
      paymentUrl: 'https://checkout.cubopago.com/pay/tok_safe',
      amount: '50.00',
      currency: 'USD',
      expiresAt: null,
      pollIntervalMs: 3000,
      maxPollAttempts: 40,
      receiptStatus: null,
      receiptType: null,
      receiptAvailable: false,
    });
    expect((result as any).referenceId).toBeUndefined();
    expect((result as any).authorizationCode).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('ref_internal_secret');
    expect(JSON.stringify(result)).not.toContain('AUTH999');
  });

  it('permite consultar estado a cliente invitado con X-Guest-Access-Token válido', async () => {
    const rawGuestToken = 'guest-secret-token-abc-123';
    mockOrderRepo.findOne.mockResolvedValue({
      id: orderId,
      orderNumber: 'GST12345',
      customerId: null,
      guestOrderAccessTokenHash: hashGuestToken(rawGuestToken),
      totalAmount: '25.00',
      status: OrderStatus.NEW,
    });
    mockPaymentRepo.findOne.mockResolvedValue({
      id: paymentId,
      orderId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.PENDING,
      amount: '25.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValue({
      id: attemptId,
      paymentId,
      status: PaymentAttemptStatus.PENDING,
      redirectUrl: null,
      expiresAt: null,
    });

    const result = await controller.getStatus(
      orderId,
      { user: null },
      rawGuestToken,
    );

    expect(result.uiStatus).toBe('PENDING');
    expect(result.linkStatus).toBe('GENERATING');
    expect(result.paymentUrl).toBeNull();
  });

  it('rechaza por IDOR a otro usuario autenticado, invitado sin token o con token inválido', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: orderId,
      customerId,
      guestOrderAccessTokenHash: null,
    });

    await expect(
      service.getOrderPaymentStatus(orderId, { userId: 'otro-usuario-id' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.getOrderPaymentStatus(orderId, { userId: null }),
    ).rejects.toThrow(ForbiddenException);

    mockOrderRepo.findOne.mockResolvedValue({
      id: orderId,
      customerId: null,
      guestOrderAccessTokenHash: hashGuestToken('token-real'),
    });

    await expect(
      service.getOrderPaymentStatus(orderId, { guestAccessToken: '' }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.getOrderPaymentStatus(orderId, {
        guestAccessToken: 'token-falso',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rechaza orden inexistente y orden cuyo método no es CUBO', async () => {
    mockOrderRepo.findOne.mockResolvedValueOnce(null);
    await expect(
      service.getOrderPaymentStatus(orderId, { userId: customerId }),
    ).rejects.toThrow(NotFoundException);

    mockOrderRepo.findOne.mockResolvedValueOnce({
      id: orderId,
      customerId,
    });
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: paymentId,
      orderId,
      paymentMethod: PaymentMethod.PAY_AT_STORE,
    });
    await expect(
      service.getOrderPaymentStatus(orderId, { userId: customerId }),
    ).rejects.toThrow(BadRequestException);
  });

  it('mapea correctamente APPROVED, REJECTED, IN_REVIEW y lanza 410 PAYMENT_LINK_EXPIRED si expiró', async () => {
    mockOrderRepo.findOne.mockResolvedValue({
      id: orderId,
      orderNumber: 'ORD99999',
      customerId,
      totalAmount: '50.00',
    });

    // APPROVED
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: paymentId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.APPROVED,
      amount: '50.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValueOnce({
      id: attemptId,
      status: PaymentAttemptStatus.SUCCEEDED,
      redirectUrl: 'https://checkout.cubopago.com/pay/tok_done',
    });
    const approved = await service.getOrderPaymentStatus(orderId, {
      userId: customerId,
    });
    expect(approved.uiStatus).toBe('APPROVED');
    expect(approved.paymentUrl).toBeNull();
    expect(approved.linkStatus).toBe('UNAVAILABLE');

    // REJECTED
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: paymentId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.FAILED,
      amount: '50.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValueOnce({
      id: attemptId,
      status: PaymentAttemptStatus.REJECTED,
    });
    const rejected = await service.getOrderPaymentStatus(orderId, {
      userId: customerId,
    });
    expect(rejected.uiStatus).toBe('REJECTED');
    expect(rejected.paymentUrl).toBeNull();

    // IN_REVIEW
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: paymentId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.PENDING,
      amount: '50.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValueOnce({
      id: attemptId,
      status: PaymentAttemptStatus.UNCERTAIN,
    });
    const inReview = await service.getOrderPaymentStatus(orderId, {
      userId: customerId,
    });
    expect(inReview.uiStatus).toBe('IN_REVIEW');
    expect(inReview.paymentUrl).toBeNull();

    // EXPIRED
    mockPaymentRepo.findOne.mockResolvedValueOnce({
      id: paymentId,
      paymentMethod: PaymentMethod.CUBO,
      status: PaymentStatus.PENDING,
      amount: '50.00',
      currency: 'USD',
    });
    mockAttemptRepo.findOne.mockResolvedValueOnce({
      id: attemptId,
      status: PaymentAttemptStatus.ACTIVE,
      redirectUrl: 'https://checkout.cubopago.com/pay/tok_exp',
      expiresAt: new Date(Date.now() - 60_000),
    });
    await expect(
      service.getOrderPaymentStatus(orderId, { userId: customerId }),
    ).rejects.toThrow(GoneException);
  });
});
