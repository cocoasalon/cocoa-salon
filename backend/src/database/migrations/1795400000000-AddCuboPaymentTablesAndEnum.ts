import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCuboPaymentTablesAndEnum1795400000000
  implements MigrationInterface
{
  name = 'AddCuboPaymentTablesAndEnum1795400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Extender enum de método de pago E-commerce (sin tocar pos_payment_method_enum)
    await queryRunner.query(
      `ALTER TYPE "public"."payments_payment_method_enum" ADD VALUE IF NOT EXISTS 'CUBO'`,
    );

    // 2. Crear enum discriminador de proveedor en payments y agregar columna retrocompatible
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
      ALTER TABLE "payments"
      ADD COLUMN IF NOT EXISTS "provider" "public"."payments_provider_enum" NOT NULL DEFAULT 'INTERNAL'
    `);

    // 3. Crear enum de estado para payment_attempts
    await queryRunner.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_type t
          JOIN pg_namespace n ON n.oid = t.typnamespace
          WHERE t.typname = 'payment_attempts_status_enum' AND n.nspname = 'public'
        ) THEN
          CREATE TYPE "public"."payment_attempts_status_enum" AS ENUM (
            'PENDING',
            'ACTIVE',
            'UNCERTAIN',
            'REJECTED',
            'SUCCEEDED'
          );
        END IF;
      END $$;
    `);

    // 4. Crear tabla payment_attempts
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_attempts" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "payment_id" uuid NOT NULL,
        "payment_intent_token" character varying(255),
        "reference_id" character varying(255),
        "authorization_code" character varying(100),
        "redirect_url" text,
        "expected_amount_cents" integer NOT NULL,
        "currency" character varying(3) NOT NULL DEFAULT 'USD',
        "status" "public"."payment_attempts_status_enum" NOT NULL DEFAULT 'PENDING',
        "confirmed_at" TIMESTAMP WITH TIME ZONE,
        "expires_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_attempts_id" PRIMARY KEY ("id"),
        CONSTRAINT "payment_attempts_expected_amount_cents_positive" CHECK ("expected_amount_cents" > 0),
        CONSTRAINT "FK_payment_attempts_payment_id" FOREIGN KEY ("payment_id")
          REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_attempts_payment_id"
      ON "payment_attempts" ("payment_id")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_payment_attempts_payment_intent_token"
      ON "payment_attempts" ("payment_intent_token")
      WHERE "payment_intent_token" IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_payment_attempts_succeeded_per_payment"
      ON "payment_attempts" ("payment_id")
      WHERE "status" = 'SUCCEEDED'
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_payment_attempts_confirmed_reference_id"
      ON "payment_attempts" ("reference_id")
      WHERE "reference_id" IS NOT NULL AND "status" = 'SUCCEEDED'
    `);

    // 5. Crear tabla payment_events
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "payment_events" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "attempt_id" uuid,
        "payment_id" uuid,
        "event_key" character varying(255) NOT NULL,
        "event_type" character varying(100) NOT NULL,
        "status" character varying(50) NOT NULL,
        "raw_payload" jsonb,
        "processed_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_events_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_events_attempt_id" FOREIGN KEY ("attempt_id")
          REFERENCES "payment_attempts"("id") ON DELETE SET NULL ON UPDATE NO ACTION,
        CONSTRAINT "FK_payment_events_payment_id" FOREIGN KEY ("payment_id")
          REFERENCES "payments"("id") ON DELETE SET NULL ON UPDATE NO ACTION
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_events_attempt_id"
      ON "payment_events" ("attempt_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_payment_events_payment_id"
      ON "payment_events" ("payment_id")
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_payment_events_event_key"
      ON "payment_events" ("event_key")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."UQ_payment_events_event_key"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_events_payment_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_events_attempt_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_events"`);

    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."UQ_payment_attempts_confirmed_reference_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."UQ_payment_attempts_succeeded_per_payment"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."UQ_payment_attempts_payment_intent_token"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_payment_attempts_payment_id"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "payment_attempts"`);

    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."payment_attempts_status_enum"`,
    );

    await queryRunner.query(
      `ALTER TABLE "payments" DROP COLUMN IF EXISTS "provider"`,
    );
    await queryRunner.query(
      `DROP TYPE IF EXISTS "public"."payments_provider_enum"`,
    );

    // Nota PostgreSQL: ALTER TYPE ... DROP VALUE no está soportado directamente sin recrear el tipo.
    // El valor 'CUBO' en "public"."payments_payment_method_enum" se conserva de forma inocua para no afectar pagos históricos.
  }
}
