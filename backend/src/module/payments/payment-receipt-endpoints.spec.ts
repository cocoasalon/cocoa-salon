import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { hashGuestToken } from '../../common/utils/security.util';
import { Order } from '../orders/entities/order.entity';
import { OrderStatus } from '../orders/enums/order-status.enum';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from './entities/payment-attempt.entity';
import {
  PaymentReceipt,
  PaymentReceiptStatus,
  PaymentReceiptType,
} from './entities/payment-receipt.entity';
import { Payment } from './entities/payment.entity';
import { PaymentMethod } from './enums/payment-method.enum';
import { PaymentProvider } from './enums/payment-provider.enum';
import { PaymentStatus } from './enums/payment-status.enum';
import { PaymentReceiptController } from './payment-receipt.controller';
import {
  PaymentReceiptService,
  PrivateStoragePort,
} from './payment-receipt.service';
import { CuboStatusService } from './providers/cubo/cubo-status.service';

describe('BE-CUBO-33: Consulta y descarga segura de comprobantes', () => {
  const ORDER_ID = '11111111-1111-4111-8111-111111111111';
  const GUEST_TOKEN = 'guest_secret_token_valid_123';

  function buildContext(overrides?: {
    order?: Partial<Order> | null;
    payment?: Partial<Payment> | null;
    receipts?: Array<Partial<PaymentReceipt>>;
    storedBuffer?: Buffer | null;
  }) {
    const order: Partial<Order> | null =
      overrides?.order === null
        ? null
        : {
            id: ORDER_ID,
            orderNumber: 'ORD-REC-001',
            customerId: 'cust-owner-1',
            guestOrderAccessTokenHash: null,
            channel: 'ECOMMERCE' as any,
            status: OrderStatus.PENDING,
            ...(overrides?.order || {}),
          };

    const payment: Partial<Payment> | null =
      overrides?.payment === null
        ? null
        : {
            id: 'pay-rec-1',
            orderId: ORDER_ID,
            paymentMethod: PaymentMethod.CUBO,
            provider: PaymentProvider.CUBO,
            status: PaymentStatus.APPROVED,
            amount: '50.00',
            currency: 'USD',
            ...(overrides?.payment || {}),
          };

    const receipts: Array<Partial<PaymentReceipt>> = overrides?.receipts ?? [
      {
        id: 'rec-1',
        paymentId: 'pay-rec-1',
        paymentAttemptId: 'att-1',
        receiptType: PaymentReceiptType.OFFICIAL,
        receiptStatus: PaymentReceiptStatus.AVAILABLE,
        receiptNumber: 'REC-ORD-REC-001-OF-att1',
        referenceId: 'ref-cubo-123',
        amountCents: 5000,
        currency: 'USD',
        contentType: 'application/pdf',
        storageKey: 'receipts/cubo/ord-rec-001/official.pdf',
        processedAt: new Date('2026-12-15T18:00:00.000Z'),
        createdAt: new Date('2026-12-15T18:00:00.000Z'),
        receiptData: {
          schemaVersion: 1,
          processedAt: '2026-12-15T18:00:00.000Z',
        },
      },
    ];

    const orderRepo = {
      findOne: jest.fn(async () => order),
    } as unknown as Repository<Order>;
    const paymentRepo = {
      findOne: jest.fn(async () => payment),
    } as unknown as Repository<Payment>;
    const receiptRepo = {
      find: jest.fn(async () => receipts),
    } as unknown as Repository<PaymentReceipt>;
    const attemptRepo = {
      findOne: jest.fn(async () => ({
        id: 'att-1',
        paymentId: 'pay-rec-1',
        status: PaymentAttemptStatus.SUCCEEDED,
      })),
    } as unknown as Repository<PaymentAttempt>;

    const privateStorage: PrivateStoragePort = {
      putObject: jest.fn(),
      getObject: jest.fn(async () =>
        overrides?.storedBuffer === null
          ? null
          : {
              buffer: overrides?.storedBuffer ?? Buffer.from('%PDF-1.4-mock'),
              contentType: 'application/pdf',
            },
      ),
    };

    const service = new PaymentReceiptService(
      receiptRepo,
      paymentRepo,
      attemptRepo,
      privateStorage,
      undefined,
      undefined,
      undefined,
      orderRepo,
    );
    const controller = new PaymentReceiptController(service);

    return {
      order,
      payment,
      receipts,
      service,
      controller,
      orderRepo,
      paymentRepo,
      receiptRepo,
      attemptRepo,
    };
  }

  it('1. Permite consulta y descarga segura con cabeceras anti-caché a cliente dueño, invitado válido y admin autorizado sin exponer storageKey', async () => {
    // A. Cliente dueño
    const ownerCtx = buildContext();
    const dto = await ownerCtx.controller.getReceipt(ORDER_ID, {
      user: { id: 'cust-owner-1', type: 'CUSTOMER' },
    });

    expect(dto.orderId).toBe(ORDER_ID);
    expect(dto.orderNumber).toBe('ORD-REC-001');
    expect(dto.receiptStatus).toBe(PaymentReceiptStatus.AVAILABLE);
    expect(dto.receiptType).toBe(PaymentReceiptType.OFFICIAL);
    expect(dto.amount).toBe('50.00');
    expect(dto.currency).toBe('USD');
    expect(dto.downloadAvailable).toBe(true);
    expect((dto as any).storageKey).toBeUndefined();

    const headersSet: Record<string, string> = {};
    const mockRes = {
      setHeader: jest.fn((k: string, v: string) => {
        headersSet[k] = v;
      }),
    };
    const file = await ownerCtx.controller.downloadReceipt(
      ORDER_ID,
      { user: { id: 'cust-owner-1', type: 'CUSTOMER' } },
      mockRes,
    );
    expect(file).toBeInstanceOf(StreamableFile);
    expect(headersSet['Content-Type']).toBe('application/pdf');
    expect(headersSet['Content-Disposition']).toBe(
      'attachment; filename="comprobante-ORD-REC-001.pdf"',
    );
    expect(headersSet['Cache-Control']).toBe(
      'private, no-store, no-cache, must-revalidate',
    );

    // B. Invitado con token válido
    const guestCtx = buildContext({
      order: {
        customerId: null,
        guestOrderAccessTokenHash: hashGuestToken(GUEST_TOKEN),
      },
    });
    const guestDto = await guestCtx.controller.getReceipt(
      ORDER_ID,
      { user: null },
      GUEST_TOKEN,
    );
    expect(guestDto.receiptNumber).toBe('REC-ORD-REC-001-OF-att1');

    // C. Admin/soporte autorizado
    const adminDto = await ownerCtx.controller.getReceipt(ORDER_ID, {
      user: {
        id: 'admin-1',
        roles: [{ name: 'ADMIN' }],
        permissions: ['orders:read'],
      },
    });
    expect(adminDto.downloadAvailable).toBe(true);
  });

  it('2. Rechaza acceso IDOR de otro cliente, invitado sin token/token inválido y admin de otro comercio', async () => {
    const ownerCtx = buildContext();
    await expect(
      ownerCtx.controller.getReceipt(ORDER_ID, {
        user: { id: 'cust-intruder-999', type: 'CUSTOMER' },
      }),
    ).rejects.toThrow(ForbiddenException);

    const guestCtx = buildContext({
      order: {
        customerId: null,
        guestOrderAccessTokenHash: hashGuestToken(GUEST_TOKEN),
      },
    });
    await expect(
      guestCtx.controller.getReceipt(ORDER_ID, { user: null }, 'wrong-token'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guestCtx.controller.downloadReceipt(
        ORDER_ID,
        { user: null },
        { setHeader: jest.fn() },
        undefined,
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      ownerCtx.controller.getReceipt(ORDER_ID, {
        user: {
          id: 'admin-other',
          roles: [{ name: 'ADMIN' }],
          merchantScope: 'OTHER_MERCHANT',
        },
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('3. Maneja PENDING/ERROR sin alterar Payment ni inventario, rechaza pago REJECTED, archivo faltante y path traversal', async () => {
    // PENDING -> consulta ok, descarga 409, Payment sigue APPROVED
    const pendingCtx = buildContext({
      receipts: [
        {
          id: 'rec-pend',
          paymentId: 'pay-rec-1',
          receiptType: PaymentReceiptType.INTERNAL,
          receiptStatus: PaymentReceiptStatus.PENDING,
          receiptNumber: 'REC-PEND-1',
          amountCents: 5000,
          currency: 'USD',
        },
      ],
    });
    const pendingDto = await pendingCtx.controller.getReceipt(ORDER_ID, {
      user: { id: 'cust-owner-1', type: 'CUSTOMER' },
    });
    expect(pendingDto.receiptStatus).toBe(PaymentReceiptStatus.PENDING);
    expect(pendingDto.downloadAvailable).toBe(false);

    await expect(
      pendingCtx.controller.downloadReceipt(
        ORDER_ID,
        { user: { id: 'cust-owner-1', type: 'CUSTOMER' } },
        { setHeader: jest.fn() },
      ),
    ).rejects.toThrow(ConflictException);
    expect(pendingCtx.payment?.status).toBe(PaymentStatus.APPROVED);

    // Pago REJECTED -> 409 RECEIPT_NOT_AVAILABLE_PAYMENT_UNAPPROVED
    const rejectedCtx = buildContext({
      payment: { status: PaymentStatus.REJECTED },
    });
    await expect(
      rejectedCtx.controller.getReceipt(ORDER_ID, {
        user: { id: 'cust-owner-1', type: 'CUSTOMER' },
      }),
    ).rejects.toThrow(ConflictException);

    // Falta archivo en storage -> 404 RECEIPT_FILE_NOT_FOUND
    const missingFileCtx = buildContext({ storedBuffer: null });
    await expect(
      missingFileCtx.controller.downloadReceipt(
        ORDER_ID,
        { user: { id: 'cust-owner-1', type: 'CUSTOMER' } },
        { setHeader: jest.fn() },
      ),
    ).rejects.toThrow(NotFoundException);

    // Path traversal en storageKey -> 400 INVALID_RECEIPT_STORAGE_KEY
    const traversalCtx = buildContext({
      receipts: [
        {
          id: 'rec-trav',
          paymentId: 'pay-rec-1',
          receiptType: PaymentReceiptType.OFFICIAL,
          receiptStatus: PaymentReceiptStatus.AVAILABLE,
          receiptNumber: 'REC-TRAV',
          amountCents: 5000,
          currency: 'USD',
          storageKey: '../../etc/passwd',
        },
      ],
    });
    await expect(
      traversalCtx.controller.downloadReceipt(
        ORDER_ID,
        { user: { id: 'cust-owner-1', type: 'CUSTOMER' } },
        { setHeader: jest.fn() },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('4. Enriquece GET /payments/cubo/status/:orderId con disponibilidad del comprobante', async () => {
    const ctx = buildContext();
    const statusService = new CuboStatusService(
      ctx.orderRepo,
      ctx.paymentRepo,
      ctx.attemptRepo,
      ctx.receiptRepo,
    );

    const status = await statusService.getOrderPaymentStatus(ORDER_ID, {
      userId: 'cust-owner-1',
    });

    expect(status.uiStatus).toBe('APPROVED');
    expect(status.receiptStatus).toBe(PaymentReceiptStatus.AVAILABLE);
    expect(status.receiptType).toBe(PaymentReceiptType.OFFICIAL);
    expect(status.receiptAvailable).toBe(true);
  });
});
