import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Payment } from './payment.entity';
import { PaymentAttempt } from './payment-attempt.entity';

@Entity({ name: 'payment_events' })
export class PaymentEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid', name: 'attempt_id', nullable: true })
  attemptId?: string | null;

  @ManyToOne(() => PaymentAttempt, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'attempt_id' })
  attempt?: PaymentAttempt | null;

  @Index()
  @Column({ type: 'uuid', name: 'payment_id', nullable: true })
  paymentId?: string | null;

  @ManyToOne(() => Payment, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'payment_id' })
  payment?: Payment | null;

  @Index('UQ_payment_events_event_key', { unique: true })
  @Column({
    type: 'varchar',
    length: 255,
    name: 'event_key',
    nullable: false,
  })
  eventKey!: string;

  @Column({
    type: 'varchar',
    length: 100,
    name: 'event_type',
    nullable: false,
  })
  eventType!: string;

  @Column({
    type: 'varchar',
    length: 50,
    name: 'status',
    nullable: false,
  })
  status!: string;

  /** Payload JSONB sanitizado sin PAN, CVV ni cabeceras secretas. */
  @Column({
    type: 'jsonb',
    name: 'raw_payload',
    nullable: true,
  })
  rawPayload?: Record<string, unknown> | null;

  @Column({
    type: 'timestamp with time zone',
    nullable: true,
    name: 'processed_at',
  })
  processedAt?: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
