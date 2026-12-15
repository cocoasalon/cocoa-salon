import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReconciliationColumnsToPaymentAttempts1795800000000
  implements MigrationInterface
{
  name = 'AddReconciliationColumnsToPaymentAttempts1795800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payment_attempts"
        ADD COLUMN IF NOT EXISTS "reconciliation_attempts" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "next_reconciliation_at" timestamp with time zone,
        ADD COLUMN IF NOT EXISTS "reconciliation_lease_until" timestamp with time zone;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_attempts_reconciliation_queue"
        ON "payment_attempts" ("status", "next_reconciliation_at");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_payment_attempts_reconciliation_queue";
    `);

    await queryRunner.query(`
      ALTER TABLE "payment_attempts"
        DROP COLUMN IF EXISTS "reconciliation_lease_until",
        DROP COLUMN IF EXISTS "next_reconciliation_at",
        DROP COLUMN IF EXISTS "reconciliation_attempts";
    `);
  }
}
