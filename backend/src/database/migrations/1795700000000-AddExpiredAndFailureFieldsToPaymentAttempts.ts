import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddExpiredAndFailureFieldsToPaymentAttempts1795700000000
  implements MigrationInterface
{
  name = 'AddExpiredAndFailureFieldsToPaymentAttempts1795700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_type WHERE typname = 'payment_attempts_status_enum'
        ) THEN
          ALTER TYPE "public"."payment_attempts_status_enum"
            ADD VALUE IF NOT EXISTS 'EXPIRED';
        END IF;
      END
      $$;
    `);

    await queryRunner.query(`
      ALTER TABLE "payment_attempts"
        ADD COLUMN IF NOT EXISTS "failed_at" timestamp with time zone,
        ADD COLUMN IF NOT EXISTS "failure_reason" character varying(120);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payment_attempts"
        DROP COLUMN IF EXISTS "failure_reason",
        DROP COLUMN IF EXISTS "failed_at";
    `);
  }
}
