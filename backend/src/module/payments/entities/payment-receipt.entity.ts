import { Exclude } from 'class-transformer';
import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { PaymentProvider } from '../enums/payment-provider.enum';
import { Payment } from './payment.entity';
import { PaymentAttempt } from './payment-attempt.entity';

export enum PaymentReceiptType {
  OFFICIAL = 'OFFICIAL',
  INTERNAL = 'INTERNAL',
}

export enum PaymentReceiptStatus {
  PENDING = 'PENDING',
  AVAILABLE = 'AVAILABLE',
  ERROR = 'ERROR',
}

const PROHIBITED_RECEIPT_KEYS = new Set([
  'pan',
  'cardnumber',
  'card_number',
  'cvv',
  'cvc',
  'cardexpiry',
  'card_expiry',
  'expirationdate',
  'expiration_date',
  'cubo_api_key',
  'apikey',
  'api_key',
  'x-api-key',
  'rawcard',
  'raw_card',
]);

const ALLOWED_RECEIPT_DATA_KEYS = new Set([
  'schemaVersion',
  'receiptNumber',
  'provider',
  'orderId',
  'orderNumber',
  'referenceId',
  'authorizationCode',
  'paymentIntentToken',
  'amountCents',
  'currency',
  'processedAt',
  'merchantName',
  'channel',
  'cardBrand',
  'cardLastFour',
]);

export function assertPositiveAmountCents(amountCents: number): number {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new Error(
      'amountCents debe ser un entero positivo en centavos mayor que cero.',
    );
  }
  return amountCents;
}

/**
 * Valida y sanitiza receiptData JSONB garantizando cumplimiento PCI-DSS
 * (prohibido PAN completo, CVV, expiración de tarjeta o API keys).
 */
export function sanitizePaymentReceiptData(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('receiptData debe ser un objeto JSON válido.');
  }

  for (const [key, value] of Object.entries(raw)) {
    const normalized = key.trim().toLowerCase();
    if (PROHIBITED_RECEIPT_KEYS.has(normalized)) {
      throw new Error(
        `Campo PCI/secreto prohibido en receiptData: ${key}`,
      );
    }
    if (
      typeof value === 'string' &&
      /\b(?:\d[ -]*?){13,19}\b/.test(value)
    ) {
      throw new Error(
        `Posible PAN detectado en receiptData.${key}; prohibido por PCI-DSS.`,
      );
    }
  }

  const sanitized: Record<string, unknown> = {
    schemaVersion:
      typeof raw.schemaVersion === 'number' &&
      Number.isInteger(raw.schemaVersion) &&
      raw.schemaVersion > 0
        ? raw.schemaVersion
        : 1,
  };

  for (const [key, value] of Object.entries(raw)) {
    if (key === 'schemaVersion') continue;
    if (ALLOWED_RECEIPT_DATA_KEYS.has(key) && value !== undefined) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

@Entity({ name: 'payment_receipts' })
@Unique('UQ_payment_receipts_attempt_type', ['paymentAttemptId', 'receiptType'])
@Unique('UQ_payment_receipts_receipt_number', ['receiptNumber'])
@Check('payment_receipts_amount_cents_positive', '"amount_cents" > 0')
@Index('IDX_payment_receipts_payment_id', ['paymentId'])
@Index('IDX_payment_receipts_status', ['receiptStatus'])
@Index('IDX_payment_receipts_reference_id', ['referenceId'])
export class PaymentReceipt {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'payment_id', nullable: false })
  paymentId!: string;

  @ManyToOne(() => Payment, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_id' })
  payment!: Payment;

  @Column({ type: 'uuid', name: 'payment_attempt_id', nullable: false })
  paymentAttemptId!: string;

  @ManyToOne(() => PaymentAttempt, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_attempt_id' })
  paymentAttempt!: PaymentAttempt;

  @Column({
    type: 'enum',
    enum: PaymentProvider,
    default: PaymentProvider.CUBO,
    name: 'provider',
  })
  provider!: PaymentProvider;

  @Column({
    type: 'enum',
    enum: PaymentReceiptType,
    name: 'receipt_type',
    nullable: false,
  })
  receiptType!: PaymentReceiptType;

  @Column({
    type: 'varchar',
    length: 100,
    name: 'receipt_number',
    nullable: false,
  })
  receiptNumber!: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'reference_id',
  })
  referenceId?: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'authorization_code',
  })
  authorizationCode?: string | null;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'processed_at',
  })
  processedAt?: Date | null;

  @Column({
    type: 'int',
    name: 'amount_cents',
    nullable: false,
  })
  amountCents!: number;

  @Column({
    type: 'varchar',
    length: 3,
    default: 'USD',
    name: 'currency',
  })
  currency!: string;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'payment_intent_token',
  })
  paymentIntentToken?: string | null;

  @Column({
    type: 'jsonb',
    name: 'receipt_data',
    nullable: false,
  })
  receiptData!: Record<string, unknown>;

  @Exclude()
  @Column({
    type: 'varchar',
    length: 500,
    nullable: true,
    name: 'storage_key',
  })
  storageKey?: string | null;

  @Column({
    type: 'varchar',
    length: 100,
    nullable: true,
    name: 'content_type',
  })
  contentType?: string | null;

  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    name: 'checksum_sha256',
  })
  checksumSha256?: string | null;

  @Column({
    type: 'int',
    nullable: true,
    name: 'file_size_bytes',
  })
  fileSizeBytes?: number | null;

  @Column({
    type: 'enum',
    enum: PaymentReceiptStatus,
    default: PaymentReceiptStatus.PENDING,
    name: 'receipt_status',
  })
  receiptStatus!: PaymentReceiptStatus;

  @CreateDateColumn({ type: 'timestamp with time zone', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamp with time zone', name: 'updated_at' })
  updatedAt!: Date;
}
