import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as crypto from 'node:crypto';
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
import { PaymentStatus } from './enums/payment-status.enum';
import {
  CUBO_RECEIPT_DOWNLOADER,
  PaymentReceiptService,
  PRIVATE_STORAGE_PORT,
  RECEIPT_BACKOFF_SLEEP,
} from './payment-receipt.service';

describe('BE-CUBO-32: PaymentReceiptService (Recuperación y almacenamiento seguro)', () => {
  let service: PaymentReceiptService;
  let receiptsStore: Map<string, PaymentReceipt>;
  let storageObjects: Map<string, { buffer: Buffer; contentType: string }>;
  let mockReceiptRepo: any;
  let mockPaymentRepo: any;
  let mockAttemptRepo: any;
  let mockPrivateStorage: { putObject: jest.Mock };
  let mockDownloader: jest.Mock;
  let sleepCalls: number[];

  const paymentId = 'a1111111-b111-4111-8111-c11111111111';
  const paymentAttemptId = 'd2222222-e222-4222-8222-f22222222222';
  const orderId = 'a3333333-b333-4333-8333-c33333333333';

  const makeKey = (attemptId: string, type: PaymentReceiptType) =>
    `${attemptId}:${type}`;

  beforeEach(async () => {
    receiptsStore = new Map();
    storageObjects = new Map();
    sleepCalls = [];

    mockReceiptRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }: any) => {
        return (
          receiptsStore.get(
            makeKey(where.paymentAttemptId, where.receiptType),
          ) ?? null
        );
      }),
      create: jest.fn((dto: any) => ({
        id: `rec-${receiptsStore.size + 1}`,
        ...dto,
      })),
      save: jest.fn().mockImplementation(async (entity: PaymentReceipt) => {
        receiptsStore.set(
          makeKey(entity.paymentAttemptId, entity.receiptType),
          entity,
        );
        return entity;
      }),
    };

    mockPaymentRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: paymentId,
        status: PaymentStatus.APPROVED,
      }),
    };

    mockAttemptRepo = {
      findOne: jest.fn().mockResolvedValue({
        id: paymentAttemptId,
        paymentId,
        status: PaymentAttemptStatus.SUCCEEDED,
      }),
    };

    mockPrivateStorage = {
      putObject: jest.fn().mockImplementation(async ({ key, buffer, contentType }) => {
        storageObjects.set(key, { buffer, contentType });
      }),
    };

    mockDownloader = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentReceiptService,
        {
          provide: getRepositoryToken(PaymentReceipt),
          useValue: mockReceiptRepo,
        },
        { provide: getRepositoryToken(Payment), useValue: mockPaymentRepo },
        {
          provide: getRepositoryToken(PaymentAttempt),
          useValue: mockAttemptRepo,
        },
        { provide: PRIVATE_STORAGE_PORT, useValue: mockPrivateStorage },
        { provide: CUBO_RECEIPT_DOWNLOADER, useValue: mockDownloader },
        {
          provide: RECEIPT_BACKOFF_SLEEP,
          useValue: async (ms: number) => {
            sleepCalls.push(ms);
          },
        },
      ],
    }).compile();

    service = module.get(PaymentReceiptService);
  });

  const baseInput = () => ({
    paymentId,
    paymentAttemptId,
    orderId,
    orderNumber: 'ORD32001',
    referenceId: 'cubo_ref_32001',
    authorizationCode: 'AUTH32',
    paymentIntentToken: 'pi_cubo_32001',
    amountCents: 5000,
    currency: 'USD',
    processedAt: new Date('2026-12-15T16:20:00.000Z'),
  });

  it('descarga ticket OFFICIAL de dominio autorizado Cubo, valida PDF/SHA-256, guarda en almacenamiento privado y pasa a AVAILABLE', async () => {
    const pdfBuffer = Buffer.from('%PDF-1.4\nCocoaReceiptContent', 'ascii');
    const expectedSha = crypto
      .createHash('sha256')
      .update(pdfBuffer)
      .digest('hex');

    mockDownloader.mockResolvedValueOnce({
      status: 200,
      redirected: false,
      contentType: 'application/pdf',
      buffer: pdfBuffer,
    });

    const receipt = await service.issueAndStoreReceipt({
      ...baseInput(),
      officialReceiptUrl: 'https://tickets.cubopago.com/r/tok_32001.pdf',
      apiKey: 'cubo_secret_key_never_log',
    });

    expect(receipt.receiptType).toBe(PaymentReceiptType.OFFICIAL);
    expect(receipt.receiptStatus).toBe(PaymentReceiptStatus.AVAILABLE);
    expect(receipt.contentType).toBe('application/pdf');
    expect(receipt.checksumSha256).toBe(expectedSha);
    expect(receipt.fileSizeBytes).toBe(pdfBuffer.length);
    expect(receipt.storageKey).toBe(
      `invoices/receipts/${orderId}/${paymentAttemptId}-official.pdf`,
    );
    expect(storageObjects.has(receipt.storageKey!)).toBe(true);
  });

  it.each([
    'http://tickets.cubopago.com/r/insecure.pdf',
    'https://evil.example.com/r/phish.pdf',
    'https://user:pass@tickets.cubopago.com/r/creds.pdf',
  ])(
    'rechaza origen no autorizado o inseguro (%s) y marca PaymentReceipt en ERROR sin afectar el pago',
    async (badUrl) => {
      const receipt = await service.issueAndStoreReceipt({
        ...baseInput(),
        officialReceiptUrl: badUrl,
      });

      expect(receipt.receiptStatus).toBe(PaymentReceiptStatus.ERROR);
      expect(mockDownloader).not.toHaveBeenCalled();
      expect(mockPrivateStorage.putObject).not.toHaveBeenCalled();
    },
  );

  it('rechaza redirecciones, MIME prohibido y archivos > 5 MB en ticket OFFICIAL marcando ERROR', async () => {
    // 1. Redirección
    mockDownloader.mockResolvedValueOnce({
      status: 302,
      redirected: true,
      contentType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4'),
    });
    const r1 = await service.issueAndStoreReceipt({
      ...baseInput(),
      officialReceiptUrl: 'https://tickets.cubopago.com/r/redir',
    });
    expect(r1.receiptStatus).toBe(PaymentReceiptStatus.ERROR);

    // Reset para siguiente prueba
    receiptsStore.clear();

    // 2. MIME prohibido
    mockDownloader.mockResolvedValueOnce({
      status: 200,
      contentType: 'text/html',
      buffer: Buffer.from('<html>not allowed</html>'),
    });
    const r2 = await service.issueAndStoreReceipt({
      ...baseInput(),
      officialReceiptUrl: 'https://tickets.cubopago.com/r/html',
    });
    expect(r2.receiptStatus).toBe(PaymentReceiptStatus.ERROR);

    receiptsStore.clear();

    // 3. Archivo > 5 MB
    mockDownloader.mockResolvedValueOnce({
      status: 200,
      contentType: 'application/pdf',
      buffer: Buffer.alloc(PaymentReceiptService.MAX_FILE_SIZE_BYTES + 10, 0x25),
    });
    const r3 = await service.issueAndStoreReceipt({
      ...baseInput(),
      officialReceiptUrl: 'https://tickets.cubopago.com/r/huge.pdf',
    });
    expect(r3.receiptStatus).toBe(PaymentReceiptStatus.ERROR);
  });

  it('genera comprobante INTERNAL no fiscal cuando no existe endpoint oficial y lo almacena en repositorio privado', async () => {
    const receipt = await service.issueAndStoreReceipt({
      ...baseInput(),
      items: [{ name: 'Crema COCOA', quantity: 2, unitPrice: '25.00' }],
    });

    expect(receipt.receiptType).toBe(PaymentReceiptType.INTERNAL);
    expect(receipt.receiptStatus).toBe(PaymentReceiptStatus.AVAILABLE);
    expect(receipt.contentType).toBe('application/json');
    expect(receipt.checksumSha256).toHaveLength(64);
    expect(receipt.storageKey).toBe(
      `invoices/receipts/${orderId}/${paymentAttemptId}-internal.json`,
    );

    const stored = storageObjects.get(receipt.storageKey!)!;
    const parsedJson = JSON.parse(stored.buffer.toString('utf8'));
    expect(parsedJson.isFiscalDocument).toBe(false);
    expect(parsedJson.documentNotice).toContain('no fiscal');
    expect(parsedJson.merchantName).toBe('COCOA');
    expect(parsedJson.orderNumber).toBe('ORD32001');
    expect(parsedJson.referenceId).toBe('cubo_ref_32001');
    expect(parsedJson.amountFormatted).toBe('50.00');
  });

  it('es idempotente ante llamadas repetidas sin duplicar filas ni sobrescribir comprobantes AVAILABLE', async () => {
    const first = await service.issueAndStoreReceipt(baseInput());
    expect(first.receiptStatus).toBe(PaymentReceiptStatus.AVAILABLE);

    mockPrivateStorage.putObject.mockClear();
    const second = await service.issueAndStoreReceipt(baseInput());

    expect(second.id).toBe(first.id);
    expect(mockPrivateStorage.putObject).not.toHaveBeenCalled();
  });

  it('reintenta almacenamiento privado con backoff acotado, marca ERROR si falla y no expone secretos en logs', async () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    mockPrivateStorage.putObject.mockRejectedValue(
      new Error('S3_STORAGE_UNAVAILABLE'),
    );

    const receipt = await service.issueAndStoreReceipt({
      ...baseInput(),
      apiKey: 'cubo_super_secret_key_xyz',
    });

    expect(mockPrivateStorage.putObject).toHaveBeenCalledTimes(3);
    expect(sleepCalls).toEqual([150, 300]);
    expect(receipt.receiptStatus).toBe(PaymentReceiptStatus.ERROR);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const logMsg = String(warnSpy.mock.calls[0][0]);
    expect(logMsg).not.toContain('cubo_super_secret_key_xyz');
    expect(logMsg).not.toContain('invoices/receipts/');
    warnSpy.mockRestore();
  });
});
