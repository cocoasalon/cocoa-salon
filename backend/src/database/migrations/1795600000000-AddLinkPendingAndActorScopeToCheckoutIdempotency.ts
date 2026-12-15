import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLinkPendingAndActorScopeToCheckoutIdempotency1795600000000
  implements MigrationInterface
{
  name = 'AddLinkPendingAndActorScopeToCheckoutIdempotency1795600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_type WHERE typname = 'checkout_idempotencies_status_enum'
        ) THEN
          ALTER TYPE "public"."checkout_idempotencies_status_enum"
            ADD VALUE IF NOT EXISTS 'LINK_PENDING';
        END IF;
      END
      $$;
    `);

    await queryRunner.query(`
      ALTER TABLE "checkout_idempotencies"
        ADD COLUMN IF NOT EXISTS "actor_scope" character varying(128),
        ADD COLUMN IF NOT EXISTS "attempt_id" uuid;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_checkout_idempotencies_actor_scope"
        ON "checkout_idempotencies" ("actor_scope");
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_checkout_idempotencies_attempt_id"
        ON "checkout_idempotencies" ("attempt_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_checkout_idempotencies_attempt_id";
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_checkout_idempotencies_actor_scope";
    `);
    await queryRunner.query(`
      ALTER TABLE "checkout_idempotencies"
        DROP COLUMN IF EXISTS "attempt_id",
        DROP COLUMN IF EXISTS "actor_scope";
    `);
  }
}
