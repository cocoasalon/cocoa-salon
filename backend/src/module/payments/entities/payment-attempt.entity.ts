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
  UpdateDateColumn,
} from 'typeorm';
import { Payment } from './payment.entity';

export enum PaymentAttemptStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  UNCERTAIN = 'UNCERTAIN',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
  SUCCEEDED = 'SUCCEEDED',
}

@Entity({ name: 'payment_attempts' })
@Check(
  'payment_attempts_expected_amount_cents_positive',
  '"expected_amount_cents" > 0',
)
@Index('UQ_payment_attempts_payment_intent_token', ['paymentIntentToken'], {
  unique: true,
  where: '"payment_intent_token" IS NOT NULL',
})
@Index('UQ_payment_attempts_succeeded_per_payment', ['paymentId'], {
  unique: true,
  where: `"status" = 'SUCCEEDED'`,
})
@Index('UQ_payment_attempts_confirmed_reference_id', ['referenceId'], {
  unique: true,
  where: `"reference_id" IS NOT NULL AND "status" = 'SUCCEEDED'`,
})
export class PaymentAttempt {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid', name: 'payment_id', nullable: false })
  paymentId!: string;

  @ManyToOne(() => Payment, { onDelete: 'RESTRICT', nullable: false })
  @JoinColumn({ name: 'payment_id' })
  payment!: Payment;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'payment_intent_token',
  })
  paymentIntentToken?: string | null;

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

  @Exclude()
  @Column({
    type: 'text',
    nullable: true,
    name: 'redirect_url',
  })
  redirectUrl?: string | null;

  @Column({
    type: 'int',
    name: 'expected_amount_cents',
    nullable: false,
  })
  expectedAmountCents!: number;

  @Column({
    type: 'varchar',
    length: 3,
    default: 'USD',
    name: 'currency',
  })
  currency!: string;

  @Column({
    type: 'enum',
    enum: PaymentAttemptStatus,
    default: PaymentAttemptStatus.PENDING,
    name: 'status',
  })
  status!: PaymentAttemptStatus;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'confirmed_at',
  })
  confirmedAt?: Date | null;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'expires_at',
  })
  expiresAt?: Date | null;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'failed_at',
  })
  failedAt?: Date | null;

  @Column({
    type: 'varchar',
    length: 120,
    nullable: true,
    name: 'failure_reason',
  })
  failureReason?: string | null;

  @Column({
    type: 'int',
    default: 0,
    name: 'reconciliation_attempts',
  })
  reconciliationAttempts!: number;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'next_reconciliation_at',
  })
  nextReconciliationAt?: Date | null;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'reconciliation_lease_until',
  })
  reconciliationLeaseUntil?: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
