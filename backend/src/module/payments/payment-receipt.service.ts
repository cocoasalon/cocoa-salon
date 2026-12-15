import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as crypto from 'node:crypto';
import { EntityManager, Repository } from 'typeorm';
import { hashGuestToken } from '../../common/utils/security.util';
import { Order } from '../orders/entities/order.entity';
import { NeonStorageService } from '../storage/neon-storage.service';
import { OrderReceiptDto } from './dto/order-receipt.dto';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from './entities/payment-attempt.entity';
import {
  assertPositiveAmountCents,
  PaymentReceipt,
  PaymentReceiptStatus,
  PaymentReceiptType,
  sanitizePaymentReceiptData,
} from './entities/payment-receipt.entity';
import { Payment } from './entities/payment.entity';
import { PaymentProvider } from './enums/payment-provider.enum';
import { PaymentStatus } from './enums/payment-status.enum';

export const PRIVATE_STORAGE_PORT = Symbol('PRIVATE_STORAGE_PORT');
export const CUBO_RECEIPT_DOWNLOADER = Symbol('CUBO_RECEIPT_DOWNLOADER');
export const RECEIPT_BACKOFF_SLEEP = Symbol('RECEIPT_BACKOFF_SLEEP');

export interface PrivateStoragePort {
  putObject(input: {
    key: string;
    buffer: Buffer;
    contentType: string;
  }): Promise<void>;
  getObject?(key: string): Promise<{
    buffer: Buffer;
    contentType?: string;
  } | null>;
  getSignedDownloadUrl?(
    key: string,
    expiresInSeconds: number,
  ): Promise<string>;
}

export interface ReceiptAccessActor {
  userId?: string | null;
  guestAccessToken?: string | null;
  isAdminOrSupport?: boolean;
  merchantScope?: string | null;
}

export interface ReceiptDownloadResult {
  buffer: Buffer;
  contentType: string;
  fileName: string;
  signedUrl?: string;
}

export interface DownloadedReceiptBinary {
  status: number;
  redirected?: boolean;
  contentType?: string;
  buffer: Buffer;
}

export type ReceiptDownloaderFn = (
  url: string,
  options: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<DownloadedReceiptBinary>;

export interface RegisterPendingReceiptInput {
  paymentId: string;
  paymentAttemptId: string;
  orderId: string;
  orderNumber?: string;
  referenceId?: string | null;
  authorizationCode?: string | null;
  paymentIntentToken?: string | null;
  amountCents: number;
  currency?: string;
  processedAt?: Date | null;
  receiptType?: PaymentReceiptType;
}

export interface IssueReceiptInput extends RegisterPendingReceiptInput {
  officialReceiptUrl?: string | null;
  apiKey?: string | null;
  items?: Array<{ name: string; quantity: number; unitPrice?: string }>;
}

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
]);

@Injectable()
export class PaymentReceiptService {
  static readonly MAX_DOWNLOAD_TIMEOUT_MS = 8000;
  static readonly MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
  static readonly MAX_RETRIES = 3;
  static readonly BASE_BACKOFF_MS = 150;

  private readonly logger = new Logger(PaymentReceiptService.name);

  constructor(
    @InjectRepository(PaymentReceipt)
    private readonly receiptRepository: Repository<PaymentReceipt>,
    @Optional()
    @InjectRepository(Payment)
    private readonly paymentRepository?: Repository<Payment>,
    @Optional()
    @InjectRepository(PaymentAttempt)
    private readonly attemptRepository?: Repository<PaymentAttempt>,
    @Optional()
    @Inject(PRIVATE_STORAGE_PORT)
    private readonly privateStorage?: PrivateStoragePort,
    @Optional()
    private readonly neonStorage?: NeonStorageService,
    @Optional()
    @Inject(CUBO_RECEIPT_DOWNLOADER)
    private readonly downloader?: ReceiptDownloaderFn,
    @Optional()
    @Inject(RECEIPT_BACKOFF_SLEEP)
    private readonly sleepFn?: (ms: number) => Promise<void>,
    @Optional()
    @InjectRepository(Order)
    private readonly orderRepository?: Repository<Order>,
  ) {}

  async registerPendingReceiptInTx(
    tx: EntityManager,
    input: RegisterPendingReceiptInput,
  ): Promise<PaymentReceipt> {
    assertPositiveAmountCents(input.amountCents);
    const receiptType = input.receiptType ?? PaymentReceiptType.INTERNAL;
    const currency = (input.currency || 'USD').trim().toUpperCase();

    const existing = await tx.findOne(PaymentReceipt, {
      where: {
        paymentAttemptId: input.paymentAttemptId,
        receiptType,
      },
    });
    if (existing) {
      return existing;
    }

    const receiptNumber = this.buildReceiptNumber(
      input.orderNumber || input.orderId.slice(0, 8),
      receiptType,
      input.paymentAttemptId,
    );

    const receiptData = sanitizePaymentReceiptData({
      schemaVersion: 1,
      receiptNumber,
      provider: PaymentProvider.CUBO,
      orderId: input.orderId,
      orderNumber: input.orderNumber,
      referenceId: input.referenceId ?? undefined,
      authorizationCode: input.authorizationCode ?? undefined,
      paymentIntentToken: input.paymentIntentToken ?? undefined,
      amountCents: input.amountCents,
      currency,
      processedAt: (input.processedAt ?? new Date()).toISOString(),
      merchantName: 'COCOA',
      channel: 'ECOMMERCE',
    });

    const entity = tx.create(PaymentReceipt, {
      paymentId: input.paymentId,
      paymentAttemptId: input.paymentAttemptId,
      provider: PaymentProvider.CUBO,
      receiptType,
      receiptNumber,
      referenceId: input.referenceId ?? null,
      authorizationCode: input.authorizationCode ?? null,
      processedAt: input.processedAt ?? new Date(),
      amountCents: input.amountCents,
      currency,
      paymentIntentToken: input.paymentIntentToken ?? null,
      receiptData,
      receiptStatus: PaymentReceiptStatus.PENDING,
    });

    return tx.save(PaymentReceipt, entity);
  }

  async issueAndStoreReceipt(
    input: IssueReceiptInput,
  ): Promise<PaymentReceipt> {
    assertPositiveAmountCents(input.amountCents);

    if (this.paymentRepository && this.attemptRepository) {
      const payment = await this.paymentRepository.findOne({
        where: { id: input.paymentId },
      });
      const attempt = await this.attemptRepository.findOne({
        where: { id: input.paymentAttemptId },
      });
      if (
        !payment ||
        payment.status !== PaymentStatus.APPROVED ||
        !attempt ||
        attempt.status !== PaymentAttemptStatus.SUCCEEDED
      ) {
        throw new BadRequestException({
          code: 'RECEIPT_REQUIRES_APPROVED_PAYMENT',
          message:
            'Solo se pueden emitir comprobantes para pagos APPROVED con intento SUCCEEDED.',
        });
      }
    }

    const receiptType = input.officialReceiptUrl
      ? PaymentReceiptType.OFFICIAL
      : PaymentReceiptType.INTERNAL;
    const currency = (input.currency || 'USD').trim().toUpperCase();

    let receipt = await this.receiptRepository.findOne({
      where: {
        paymentAttemptId: input.paymentAttemptId,
        receiptType,
      },
    });

    if (receipt?.receiptStatus === PaymentReceiptStatus.AVAILABLE) {
      return receipt;
    }

    if (!receipt) {
      const receiptNumber = this.buildReceiptNumber(
        input.orderNumber || input.orderId.slice(0, 8),
        receiptType,
        input.paymentAttemptId,
      );
      const initialData = sanitizePaymentReceiptData({
        schemaVersion: 1,
        receiptNumber,
        provider: PaymentProvider.CUBO,
        orderId: input.orderId,
        orderNumber: input.orderNumber,
        referenceId: input.referenceId ?? undefined,
        authorizationCode: input.authorizationCode ?? undefined,
        paymentIntentToken: input.paymentIntentToken ?? undefined,
        amountCents: input.amountCents,
        currency,
        processedAt: (input.processedAt ?? new Date()).toISOString(),
        merchantName: 'COCOA',
        channel: 'ECOMMERCE',
      });

      receipt = this.receiptRepository.create({
        paymentId: input.paymentId,
        paymentAttemptId: input.paymentAttemptId,
        provider: PaymentProvider.CUBO,
        receiptType,
        receiptNumber,
        referenceId: input.referenceId ?? null,
        authorizationCode: input.authorizationCode ?? null,
        processedAt: input.processedAt ?? new Date(),
        amountCents: input.amountCents,
        currency,
        paymentIntentToken: input.paymentIntentToken ?? null,
        receiptData: initialData,
        receiptStatus: PaymentReceiptStatus.PENDING,
      });
      try {
        receipt = await this.receiptRepository.save(receipt);
      } catch (err: any) {
        if (err?.code === '23505') {
          const raceExisting = await this.receiptRepository.findOne({
            where: {
              paymentAttemptId: input.paymentAttemptId,
              receiptType,
            },
          });
          if (raceExisting) {
            if (raceExisting.receiptStatus === PaymentReceiptStatus.AVAILABLE) {
              return raceExisting;
            }
            receipt = raceExisting;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
    }

    try {
      let buffer: Buffer;
      let contentType: string;
      let ext: string;

      if (receiptType === PaymentReceiptType.OFFICIAL) {
        const downloaded = await this.downloadOfficialTicketWithRetry(
          input.officialReceiptUrl!,
          input.apiKey,
        );
        buffer = downloaded.buffer;
        contentType = downloaded.contentType;
        ext =
          contentType === 'application/pdf'
            ? 'pdf'
            : contentType === 'image/png'
              ? 'png'
              : 'jpg';
      } else {
        const internalPayload = {
          schemaVersion: 1,
          receiptType: PaymentReceiptType.INTERNAL,
          isFiscalDocument: false,
          documentNotice: 'Comprobante de pago electrónico no fiscal',
          merchantName: 'COCOA',
          channel: 'ECOMMERCE',
          receiptNumber: receipt.receiptNumber,
          orderId: input.orderId,
          orderNumber: input.orderNumber ?? null,
          amountCents: input.amountCents,
          amountFormatted: (input.amountCents / 100).toFixed(2),
          currency,
          provider: PaymentProvider.CUBO,
          referenceId: input.referenceId ?? null,
          authorizationCode: input.authorizationCode ?? null,
          paymentIntentToken: input.paymentIntentToken ?? null,
          processedAt: (input.processedAt ?? new Date()).toISOString(),
          items: input.items ?? [],
        };
        buffer = Buffer.from(JSON.stringify(internalPayload, null, 2), 'utf8');
        contentType = 'application/json';
        ext = 'json';
      }

      const checksumSha256 = crypto
        .createHash('sha256')
        .update(buffer)
        .digest('hex');
      const storageKey = `invoices/receipts/${input.orderId}/${input.paymentAttemptId}-${receiptType.toLowerCase()}.${ext}`;

      await this.storeBinaryWithRetry({
        key: storageKey,
        buffer,
        contentType,
      });

      receipt.storageKey = storageKey;
      receipt.contentType = contentType;
      receipt.checksumSha256 = checksumSha256;
      receipt.fileSizeBytes = buffer.length;
      receipt.receiptStatus = PaymentReceiptStatus.AVAILABLE;

      return await this.receiptRepository.save(receipt);
    } catch (err: any) {
      receipt.receiptStatus = PaymentReceiptStatus.ERROR;
      await this.receiptRepository.save(receipt);
      this.logger.warn(
        `payment_receipt_failed receiptId=${receipt.id} type=${receiptType} reason=${err?.code || err?.name || 'RECEIPT_ERROR'}`,
      );
      return receipt;
    }
  }

  private async downloadOfficialTicketWithRetry(
    rawUrl: string,
    apiKey?: string | null,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const validatedUrl = this.validateOfficialCuboUrl(rawUrl);
    const sleep =
      this.sleepFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    let lastError: any;
    for (
      let attempt = 1;
      attempt <= PaymentReceiptService.MAX_RETRIES;
      attempt++
    ) {
      try {
        return await this.downloadSingleAttempt(validatedUrl, apiKey);
      } catch (err: any) {
        lastError = err;
        const isValidationRejection = err?.nonRetryable === true;
        if (
          isValidationRejection ||
          attempt >= PaymentReceiptService.MAX_RETRIES
        ) {
          throw err;
        }
        await sleep(
          PaymentReceiptService.BASE_BACKOFF_MS * Math.pow(2, attempt - 1),
        );
      }
    }
    throw lastError;
  }

  private async downloadSingleAttempt(
    url: URL,
    apiKey?: string | null,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      PaymentReceiptService.MAX_DOWNLOAD_TIMEOUT_MS,
    );

    const headers: Record<string, string> = {
      Accept: 'application/pdf, image/png, image/jpeg',
    };
    if (apiKey?.trim()) {
      headers['X-API-KEY'] = apiKey.trim();
    }

    try {
      let res: DownloadedReceiptBinary;
      if (this.downloader) {
        res = await this.downloader(url.toString(), {
          signal: controller.signal,
          headers,
        });
      } else {
        const fetchRes = await fetch(url.toString(), {
          method: 'GET',
          headers,
          redirect: 'error',
          signal: controller.signal,
        });
        const arrayBuf = await fetchRes.arrayBuffer();
        res = {
          status: fetchRes.status,
          redirected: fetchRes.redirected,
          contentType: fetchRes.headers.get('content-type') || '',
          buffer: Buffer.from(arrayBuf),
        };
      }

      if (res.redirected || (res.status >= 300 && res.status < 400)) {
        const err: any = new Error('CUBO_RECEIPT_REDIRECT_BLOCKED');
        err.code = 'CUBO_RECEIPT_REDIRECT_BLOCKED';
        err.nonRetryable = true;
        throw err;
      }

      if (res.status < 200 || res.status >= 300) {
        const err: any = new Error(`CUBO_RECEIPT_HTTP_${res.status}`);
        err.code = `CUBO_RECEIPT_HTTP_${res.status}`;
        err.nonRetryable = res.status >= 400 && res.status < 500 && res.status !== 429;
        throw err;
      }

      const mime = String(res.contentType || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(mime)) {
        const err: any = new Error('CUBO_RECEIPT_INVALID_MIME');
        err.code = 'CUBO_RECEIPT_INVALID_MIME';
        err.nonRetryable = true;
        throw err;
      }

      if (
        !res.buffer ||
        res.buffer.length === 0 ||
        res.buffer.length > PaymentReceiptService.MAX_FILE_SIZE_BYTES
      ) {
        const err: any = new Error('CUBO_RECEIPT_INVALID_SIZE');
        err.code = 'CUBO_RECEIPT_INVALID_SIZE';
        err.nonRetryable = true;
        throw err;
      }

      if (!this.hasValidMagicBytes(res.buffer, mime)) {
        const err: any = new Error('CUBO_RECEIPT_CORRUPT_BINARY');
        err.code = 'CUBO_RECEIPT_CORRUPT_BINARY';
        err.nonRetryable = true;
        throw err;
      }

      return { buffer: res.buffer, contentType: mime };
    } finally {
      clearTimeout(timer);
    }
  }

  private validateOfficialCuboUrl(rawUrl: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      const err: any = new Error('CUBO_RECEIPT_INVALID_URL');
      err.code = 'CUBO_RECEIPT_INVALID_URL';
      err.nonRetryable = true;
      throw err;
    }

    const host = parsed.hostname.toLowerCase();
    const isAuthorizedDomain =
      host === 'cubopago.com' || host.endsWith('.cubopago.com');

    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.hash ||
      !isAuthorizedDomain
    ) {
      const err: any = new Error('CUBO_RECEIPT_UNTRUSTED_ORIGIN');
      err.code = 'CUBO_RECEIPT_UNTRUSTED_ORIGIN';
      err.nonRetryable = true;
      throw err;
    }

    return parsed;
  }

  private hasValidMagicBytes(buffer: Buffer, mime: string): boolean {
    if (mime === 'application/pdf') {
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    }
    if (mime === 'image/png') {
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    }
    if (mime === 'image/jpeg') {
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    }
    return false;
  }

  private async storeBinaryWithRetry(input: {
    key: string;
    buffer: Buffer;
    contentType: string;
  }): Promise<void> {
    const sleep =
      this.sleepFn ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

    let lastErr: any;
    for (
      let attempt = 1;
      attempt <= PaymentReceiptService.MAX_RETRIES;
      attempt++
    ) {
      try {
        if (this.privateStorage) {
          await this.privateStorage.putObject(input);
          return;
        }
        if (this.neonStorage) {
          await this.neonStorage.upload(
            input.buffer,
            input.key,
            input.contentType,
          );
          return;
        }
        const err: any = new Error('PRIVATE_STORAGE_NOT_CONFIGURED');
        err.code = 'PRIVATE_STORAGE_NOT_CONFIGURED';
        throw err;
      } catch (err: any) {
        lastErr = err;
        if (attempt >= PaymentReceiptService.MAX_RETRIES) {
          throw err;
        }
        await sleep(
          PaymentReceiptService.BASE_BACKOFF_MS * Math.pow(2, attempt - 1),
        );
      }
    }
    throw lastErr;
  }

  private buildReceiptNumber(
    orderRef: string,
    type: PaymentReceiptType,
    attemptId: string,
  ): string {
    const prefix = type === PaymentReceiptType.OFFICIAL ? 'OF' : 'IN';
    return `REC-${orderRef}-${prefix}-${attemptId.slice(0, 8)}`.slice(0, 100);
  }

  async getOrderReceipt(
    orderId: string,
    actor: ReceiptAccessActor,
  ): Promise<OrderReceiptDto> {
    const { order, receipt } = await this.resolveAuthorizedReceipt(
      orderId,
      actor,
      'QUERY',
    );

    const isAvailable =
      receipt.receiptStatus === PaymentReceiptStatus.AVAILABLE &&
      Boolean(receipt.storageKey || receipt.receiptData);

    this.logger.log(
      `receipt_query_audit orderId=${order.id} actorType=${this.describeActorType(actor)} status=${receipt.receiptStatus} outcome=SUCCESS`,
    );

    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      receiptStatus: receipt.receiptStatus,
      receiptType: receipt.receiptType,
      receiptNumber: receipt.receiptNumber,
      referenceId: receipt.referenceId ?? null,
      amount: (Number(receipt.amountCents || 0) / 100).toFixed(2),
      currency: receipt.currency || 'USD',
      issuedAt: receipt.createdAt
        ? new Date(receipt.createdAt).toISOString()
        : receipt.processedAt
          ? new Date(receipt.processedAt).toISOString()
          : null,
      processedAt: receipt.processedAt
        ? new Date(receipt.processedAt).toISOString()
        : receipt.receiptData?.processedAt
          ? String(receipt.receiptData.processedAt)
          : null,
      downloadAvailable: isAvailable,
    };
  }

  async downloadOrderReceipt(
    orderId: string,
    actor: ReceiptAccessActor,
  ): Promise<ReceiptDownloadResult> {
    const { order, receipt } = await this.resolveAuthorizedReceipt(
      orderId,
      actor,
      'DOWNLOAD',
    );

    if (receipt.receiptStatus !== PaymentReceiptStatus.AVAILABLE) {
      this.logger.warn(
        `receipt_download_audit orderId=${order.id} actorType=${this.describeActorType(actor)} status=${receipt.receiptStatus} outcome=NOT_AVAILABLE`,
      );
      throw new ConflictException({
        code: 'RECEIPT_NOT_DOWNLOADABLE',
        message: 'El comprobante aún no está disponible para descarga.',
        receiptStatus: receipt.receiptStatus,
      });
    }

    const safeOrderRef = (order.orderNumber || order.id).replace(
      /[^a-zA-Z0-9_-]/g,
      '',
    );

    let buffer: Buffer | null = null;
    let contentType = receipt.contentType || 'application/pdf';

    if (receipt.storageKey) {
      this.assertSafeStorageKey(receipt.storageKey);
      if (this.privateStorage?.getObject) {
        const stored = await this.privateStorage.getObject(receipt.storageKey);
        if (stored?.buffer) {
          buffer = stored.buffer;
          contentType = stored.contentType || contentType;
        }
      } else if (this.neonStorage) {
        try {
          const obj: any = await this.neonStorage.getObject(receipt.storageKey);
          if (obj?.Body) {
            if (Buffer.isBuffer(obj.Body)) {
              buffer = obj.Body;
            } else if (typeof obj.Body.transformToByteArray === 'function') {
              buffer = Buffer.from(await obj.Body.transformToByteArray());
            }
            contentType = obj.ContentType || contentType;
          }
        } catch {
          buffer = null;
        }
      }
    }

    if (!buffer && receipt.receiptType === PaymentReceiptType.INTERNAL && receipt.receiptData && !receipt.storageKey) {
      buffer = Buffer.from(JSON.stringify(receipt.receiptData, null, 2), 'utf8');
      contentType = 'application/json';
    }

    if (!buffer) {
      this.logger.warn(
        `receipt_download_audit orderId=${order.id} actorType=${this.describeActorType(actor)} outcome=FILE_NOT_FOUND`,
      );
      throw new NotFoundException({
        code: 'RECEIPT_FILE_NOT_FOUND',
        message: 'El archivo del comprobante no se encuentra disponible en almacenamiento.',
      });
    }

    const ext = this.resolveExtensionFromMime(contentType);
    this.logger.log(
      `receipt_download_audit orderId=${order.id} actorType=${this.describeActorType(actor)} type=${receipt.receiptType} outcome=SUCCESS`,
    );

    return {
      buffer,
      contentType,
      fileName: `comprobante-${safeOrderRef}.${ext}`,
    };
  }

  private async resolveAuthorizedReceipt(
    orderId: string,
    actor: ReceiptAccessActor,
    action: 'QUERY' | 'DOWNLOAD',
  ): Promise<{ order: Order; payment: Payment; receipt: PaymentReceipt }> {
    if (!this.orderRepository || !this.paymentRepository) {
      throw new BadRequestException({
        code: 'RECEIPT_QUERY_UNAVAILABLE',
        message: 'Repositorios de consulta de comprobantes no disponibles.',
      });
    }

    const order = await this.orderRepository.findOne({
      where: { id: orderId },
      select: [
        'id',
        'orderNumber',
        'customerId',
        'guestOrderAccessTokenHash',
        'channel',
        'status',
      ],
    });

    if (!order) {
      this.logger.warn(
        `receipt_${action.toLowerCase()}_audit orderId=${orderId} actorType=${this.describeActorType(actor)} outcome=DENIED_NOT_FOUND`,
      );
      throw new NotFoundException({
        code: 'RECEIPT_ACCESS_FORBIDDEN',
        message: 'Orden no encontrada o acceso no autorizado.',
      });
    }

    this.authorizeOrderAccess(order, actor, action);

    const payment = await this.paymentRepository.findOne({
      where: { orderId: order.id },
    });

    if (!payment || payment.status !== PaymentStatus.APPROVED) {
      this.logger.warn(
        `receipt_${action.toLowerCase()}_audit orderId=${order.id} actorType=${this.describeActorType(actor)} outcome=PAYMENT_UNAPPROVED`,
      );
      throw new ConflictException({
        code: 'RECEIPT_NOT_AVAILABLE_PAYMENT_UNAPPROVED',
        message:
          'No existe comprobante emitido porque el pago de la orden no está aprobado.',
      });
    }

    const receipts = await this.receiptRepository.find({
      where: { paymentId: payment.id },
      order: { createdAt: 'DESC' },
    });

    const receipt =
      receipts.find(
        (r) =>
          r.receiptType === PaymentReceiptType.OFFICIAL &&
          r.receiptStatus === PaymentReceiptStatus.AVAILABLE,
      ) ??
      receipts.find((r) => r.receiptStatus === PaymentReceiptStatus.AVAILABLE) ??
      receipts[0];

    if (!receipt) {
      throw new ConflictException({
        code: 'RECEIPT_NOT_ISSUED_YET',
        message: 'El comprobante del pago aún está pendiente de emisión.',
      });
    }

    return { order, payment, receipt };
  }

  private authorizeOrderAccess(
    order: Order,
    actor: ReceiptAccessActor,
    action: 'QUERY' | 'DOWNLOAD',
  ): void {
    if (actor.isAdminOrSupport) {
      if (actor.merchantScope && actor.merchantScope !== 'COCOA_ECOMMERCE') {
        this.logger.warn(
          `receipt_${action.toLowerCase()}_audit orderId=${order.id} actorType=ADMIN outcome=DENIED_MERCHANT_SCOPE`,
        );
        throw new ForbiddenException({
          code: 'RECEIPT_ACCESS_FORBIDDEN',
          message: 'No tiene permisos sobre el comercio de esta orden.',
        });
      }
      return;
    }

    if (order.customerId) {
      if (!actor.userId || actor.userId !== order.customerId) {
        this.logger.warn(
          `receipt_${action.toLowerCase()}_audit orderId=${order.id} actorType=CUSTOMER outcome=DENIED_IDOR`,
        );
        throw new ForbiddenException({
          code: 'RECEIPT_ACCESS_FORBIDDEN',
          message: 'No tiene permiso para acceder al comprobante de esta orden.',
        });
      }
      return;
    }

    const token = actor.guestAccessToken?.trim();
    if (!token || !order.guestOrderAccessTokenHash) {
      this.logger.warn(
        `receipt_${action.toLowerCase()}_audit orderId=${order.id} actorType=GUEST outcome=DENIED_TOKEN`,
      );
      throw new ForbiddenException({
        code: 'RECEIPT_ACCESS_FORBIDDEN',
        message: 'Token de acceso de invitado inválido o ausente.',
      });
    }

    const providedHash = hashGuestToken(token);
    const expectedBuf = Buffer.from(order.guestOrderAccessTokenHash, 'utf8');
    const providedBuf = Buffer.from(providedHash, 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      this.logger.warn(
        `receipt_${action.toLowerCase()}_audit orderId=${order.id} actorType=GUEST outcome=DENIED_TOKEN_MISMATCH`,
      );
      throw new ForbiddenException({
        code: 'RECEIPT_ACCESS_FORBIDDEN',
        message: 'Token de acceso de invitado inválido o ausente.',
      });
    }
  }

  private assertSafeStorageKey(storageKey: string): void {
    if (
      !storageKey ||
      storageKey.includes('..') ||
      storageKey.includes('\\') ||
      storageKey.startsWith('/') ||
      storageKey.includes('\0')
    ) {
      throw new BadRequestException({
        code: 'INVALID_RECEIPT_STORAGE_KEY',
        message: 'Clave interna de almacenamiento inválida.',
      });
    }
  }

  private resolveExtensionFromMime(mimeType: string): string {
    const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
    switch (clean) {
      case 'application/pdf':
        return 'pdf';
      case 'image/png':
        return 'png';
      case 'image/jpeg':
        return 'jpg';
      case 'application/json':
        return 'json';
      default:
        return 'bin';
    }
  }

  private describeActorType(actor: ReceiptAccessActor): string {
    if (actor.isAdminOrSupport) return 'ADMIN';
    if (actor.userId) return 'CUSTOMER';
    return 'GUEST';
  }
}
