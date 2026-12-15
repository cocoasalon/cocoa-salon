import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePaymentReceiptsTable1795500000000
  implements MigrationInterface
{
  name = 'CreatePaymentReceiptsTable1795500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typname = 'payments_provider_enum' AND n.nspname = 'public'
        ) THEN
          CREATE TYPE "public"."payments_provider_enum" AS ENUM ('INTERNAL', 'STORE', 'CUBO');
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typname = 'payment_receipts_receipt_type_enum' AND n.nspname = 'public'
        ) THEN
          CREATE TYPE "public"."payment_receipts_receipt_type_enum" AS ENUM ('OFFICIAL', 'INTERNAL');
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typname = 'payment_receipts_receipt_status_enum' AND n.nspname = 'public'
        ) THEN
          CREATE TYPE "public"."payment_receipts_receipt_status_enum" AS ENUM ('PENDING', 'AVAILABLE', 'ERROR');
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_receipts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "payment_id" uuid NOT NULL,
        "payment_attempt_id" uuid NOT NULL,
        "provider" "public"."payments_provider_enum" NOT NULL DEFAULT 'CUBO',
        "receipt_type" "public"."payment_receipts_receipt_type_enum" NOT NULL,
        "receipt_number" character varying(100) NOT NULL,
        "reference_id" character varying(255),
        "authorization_code" character varying(100),
        "processed_at" TIMESTAMP WITH TIME ZONE,
        "amount_cents" integer NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'USD',
        "payment_intent_token" character varying(255),
        "receipt_data" jsonb NOT NULL,
        "storage_key" character varying(500),
        "content_type" character varying(100),
        "checksum_sha256" character varying(64),
        "file_size_bytes" integer,
        "receipt_status" "public"."payment_receipts_receipt_status_enum" NOT NULL DEFAULT 'PENDING',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_receipts_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_payment_receipts_attempt_type" UNIQUE ("payment_attempt_id", "receipt_type"),
        CONSTRAINT "UQ_payment_receipts_receipt_number" UNIQUE ("receipt_number"),
        CONSTRAINT "payment_receipts_amount_cents_positive" CHECK ("amount_cents" > 0),
        CONSTRAINT "payment_receipts_file_size_bytes_non_negative" CHECK ("file_size_bytes" IS NULL OR "file_size_bytes" >= 0),
        CONSTRAINT "FK_payment_receipts_payment_id" FOREIGN KEY ("payment_id")
          REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
        CONSTRAINT "FK_payment_receipts_payment_attempt_id" FOREIGN KEY ("payment_attempt_id")
          REFERENCES "payment_attempts"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_receipts_payment_id"
      ON "payment_receipts" ("payment_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_receipts_status"
      ON "payment_receipts" ("receipt_status")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_receipts_reference_id"
      ON "payment_receipts" ("reference_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_receipts_reference_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_receipts_status"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_receipts_payment_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_receipts"`);
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."payment_receipts_receipt_status_enum"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."payment_receipts_receipt_type_enum"`,
    );
  }
}
