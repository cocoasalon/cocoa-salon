# Runbook: Transición a Autenticación ERP por Username

## 1. Contexto y Objetivos
Este documento define el contrato técnico y el plan de migración para la adopción de `username` como credencial de identidad única e insensible a mayúsculas (`LOWER("username")`) en el portal ERP administrativo, preservando intactos los `password_hash`, `tokenVersion` y el acceso de todos los colaboradores existentes sin mezclar sesiones con `Customer` / E-commerce.

---

## 2. Contrato Frontend y DTOs

### `LoginDto` (`POST /api/v1/auth/login`)
- **`username`**: `string` (requerido, 3 a 50 caracteres alfanuméricos, punto, guion o guion bajo). Se normaliza automáticamente con `trim().toLowerCase()`.
  > *Nota de compatibilidad transitoria:* Si el colaborador ingresa su correo electrónico (`contiene '@'`), el backend resuelve el colaborador tanto por `username` como por `email` para garantizar cero disrupción durante el despliegue.
- **`password`**: `string` (requerido, mínimo 6 caracteres).

### `UserResponseDto` (`GET /api/v1/auth/me`, `GET /api/v1/users`, `POST /api/v1/users`)
- Incluye el atributo `username: string` junto con `email`, `firstName`, `lastName`, `mustChangePassword`, `roles` y `modulePermissions`.
- **Garantía de seguridad:** `passwordHash` y cualquier secreto temporal se omiten permanentemente de la respuesta.

---

## 3. Estrategia de Migración de Base de Datos (Expand-Backfill-Contract)

Archivo de migración versionada: `src/database/migrations/1795300000003-AddUniqueUsernameToUsers.ts`.

1. **Expandir (Expand):**
   ```sql
   ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "username" VARCHAR(50);
   ```

2. **Rellenar (Deterministic Backfill):**
   ```sql
   DO $$
   DECLARE
     u_rec RECORD;
     base_user TEXT;
     candidate TEXT;
     suffix INT;
     user_exists BOOLEAN;
   BEGIN
     FOR u_rec IN SELECT "id", "email" FROM "users" WHERE "username" IS NULL ORDER BY "created_at" ASC, "id" ASC LOOP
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
   ```

3. **Restringir (Contract):**
   ```sql
   ALTER TABLE "users" ALTER COLUMN "username" SET NOT NULL;
   CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_username_lower" ON "users" (LOWER("username"));
   ```

---

## 4. Consultas SQL de Verificación y Diagnóstico

### A. Verificar que no existan valores nulos ni colisiones:
```sql
SELECT LOWER(username) AS normalized_username, COUNT(*)
FROM users
GROUP BY LOWER(username)
HAVING COUNT(*) > 1;
```

### B. Verificar colaboradores y usernames asignados:
```sql
SELECT id, email, username, is_active, must_change_password
FROM users
ORDER BY created_at ASC;
```

---

## 5. Plan de Rollback
En caso de requerir reversión inmediata:
```sql
DROP INDEX IF EXISTS "UQ_users_username_lower";
ALTER TABLE "users" DROP COLUMN IF EXISTS "username";
```
*Impacto del rollback:* No afecta contraseñas, correos, roles ni datos transaccionales de los usuarios.
