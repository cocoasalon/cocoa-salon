import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUniqueUsernameToUsers1795300000003
  implements MigrationInterface
{
  name = 'AddUniqueUsernameToUsers1795300000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Expandir: Agregar columna username como NULLable
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "username" VARCHAR(50);
    `);

    // 2. Rellenar (Backfill determinístico con resolución de colisiones en PostgreSQL)
    // Extraemos la parte local del email, sanitizamos a [a-z0-9._-], aseguramos longitud >= 3 y resolvemos colisiones con numeración determinística
    await queryRunner.query(`
      DO $$
      DECLARE
        u_rec RECORD;
        base_user TEXT;
        candidate TEXT;
        suffix INT;
        user_exists BOOLEAN;
      BEGIN
        FOR u_rec IN SELECT "id", "email" FROM "users" WHERE "username" IS NULL ORDER BY "created_at" ASC, "id" ASC LOOP
          -- Derivar base sanitizada
          base_user := LOWER(REGEXP_REPLACE(SPLIT_PART(u_rec.email, '@', 1), '[^a-z0-9._-]', '', 'g'));
          IF LENGTH(base_user) < 3 THEN
            base_user := RPAD(base_user, 3, '0');
          END IF;
          IF LENGTH(base_user) > 30 THEN
            base_user := SUBSTRING(base_user FROM 1 FOR 30);
          END IF;

          candidate := base_user;
          suffix := 1;

          LOOP
            SELECT EXISTS(
              SELECT 1 FROM "users"
              WHERE "username" IS NOT NULL
                AND LOWER("username") = LOWER(candidate)
                AND "id" <> u_rec.id
            ) INTO user_exists;

            EXIT WHEN NOT user_exists;

            candidate := SUBSTRING(base_user FROM 1 FOR (30 - LENGTH(suffix::TEXT))) || suffix::TEXT;
            suffix := suffix + 1;
          END LOOP;

          UPDATE "users"
          SET "username" = candidate
          WHERE "id" = u_rec.id;
        END LOOP;
      END $$;
    `);

    // 3. Restringir (Contract): NOT NULL e índice único case-insensitive
    await queryRunner.query(`
      ALTER TABLE "users"
      ALTER COLUMN "username" SET NOT NULL;
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_username_lower"
      ON "users" (LOWER("username"));
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_users_username_lower";
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN IF EXISTS "username";
    `);
  }
}
