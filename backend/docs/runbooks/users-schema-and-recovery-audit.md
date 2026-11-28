# Auditoría de Esquema, Migraciones y Protocolo de Recuperación de Usuarios

**Estado:** VALIDADO EN POSTGRESQL  
**Dictamen de Migración:** **NO se requiere nueva migración incremental.** Las 44 migraciones registradas (hasta `AddUniqueUsernameToUsers1795300000003`) se encuentran aplicadas y el esquema físico en PostgreSQL coincide exactamente con las entidades TypeORM (`User`, `Role`, `UserModulePermission`, `RefreshToken`).

---

## 1. Evidencia de `typeorm migration:show` y Configuración

- `src/database/data-source.ts`: `synchronize: false`, `migrations: [join(__dirname, 'migrations/*{.ts,.js}')]`.
- Últimas migraciones de usuarios aplicadas (`[X]`):
  - `[X] 41 AddUserPhoneAndModulePermissions1795300000000`
  - `[X] 44 AddUniqueUsernameToUsers1795300000003` (backfill determinístico por `LOWER(email)` sin modificar `password_hash`, `username VARCHAR(50) NOT NULL`, índice único `UQ_users_username_lower` sobre `LOWER(username)`).

---

## 2. Verificación de Esquema y Constraints en PostgreSQL

| Tabla | Columnas / Tipos Clave | Índices y Constraints Verificados |
| :--- | :--- | :--- |
| **`users`** | `id uuid NOT NULL`, `username varchar(50) NOT NULL`, `email varchar(150) NOT NULL`, `phone varchar(25) NULL`, `password_hash varchar(255) NOT NULL`, `must_change_password boolean NOT NULL`, `token_version integer NOT NULL`, `is_active boolean NOT NULL`, `deleted_at timestamptz NULL`, `isBlocked boolean NOT NULL`, `locked_until timestamptz NULL`, `failed_login_attempts smallint NOT NULL` | `PK_a3ffb1c0c8416b9fc6f907b7433`, `UQ_97672ac88f789774dd47f7c8be3` (`UNIQUE (email)`), `UQ_users_username_lower` (`UNIQUE (LOWER(username))`) |
| **`user_roles`** | `user_id uuid NOT NULL`, `role_id uuid NOT NULL` | `PK_23ed6f04fe43066df08379fd034` (`(user_id, role_id)`), `FK_87b8888186ca9769c960e926870` (`users(id)`), `FK_b23c65e50a758245a33ee35fda1` (`roles(id)`) |
| **`user_module_permissions`** | `id uuid NOT NULL`, `user_id uuid NOT NULL`, `module_code varchar(50) NOT NULL` | `PK_user_module_permissions`, `UQ_user_module_permissions_user_module` (`UNIQUE (user_id, module_code)`), `CHK_user_module_permissions_module_code`, `FK_user_module_permissions_user_id` |
| **`refresh_tokens`** | `id uuid NOT NULL`, `user_id uuid NOT NULL`, `token_hash varchar(255) NOT NULL`, `revoked boolean NOT NULL`, `expires_at timestamptz NOT NULL` | `PK_7d8bee0204106019488c4c50ffa`, `IDX_b85ba602ae65eb5813f09e3cec` (`(user_id, revoked)`), `FK_3ddc983c5f7bcf132fd8732c3f4` (`ON DELETE CASCADE`) |

**Brecha detectada y corregida en Seeder (`src/module/seeders/03-users.seed.ts`):**
- `seedUsers()` no asignaba `username` al crear cuentas iniciales, lo cual fallaba ante `username NOT NULL` en bases limpias. Se corrigió para derivar/normalizar `username`, verificar colisiones `LOWER(username)` y `LOWER(email)` con `withDeleted()` y mantener idempotencia estricta sin alterar `password_hash` existentes.

---

## 3. Consultas SQL Diagnósticas de Solo Lectura (Sin Secretos)

> **Nota de seguridad:** Prohibido seleccionar `password_hash`, `token_hash` o secretos en auditorías.

### 3.1. Integridad de `username`, roles y módulos
```sql
-- 1) Usuarios sin username o con colisión case-insensitive (debe retornar 0 filas)
SELECT LOWER(username) AS normalized_username, COUNT(*) AS total
FROM users
GROUP BY LOWER(username)
HAVING COUNT(*) > 1 OR LOWER(username) IS NULL;

-- 2) Usuarios activos sin ningún rol asignado (debe retornar 0 filas en cuentas operativas)
SELECT u.id, u.username, u.email, u.is_active, u.created_at
FROM users u
LEFT JOIN user_roles ur ON ur.user_id = u.id
WHERE u.deleted_at IS NULL AND ur.role_id IS NULL;

-- 3) Códigos de módulo fuera del catálogo canónico (debe retornar 0 filas)
SELECT ump.id, ump.user_id, ump.module_code
FROM user_module_permissions ump
WHERE ump.module_code NOT IN (
  'dashboard', 'suppliers', 'purchases', 'products', 'inventory',
  'customers', 'pos', 'orders', 'sales', 'team', 'cms'
);
```
*Nota: Un usuario ordinario con 0 filas en `user_module_permissions` es un estado válido (sin módulos operativos asignados), distinto de una inconsistencia.*

### 3.2. Detección de cuentas creadas por fallos previos de entrega
```sql
SELECT
  u.id,
  u.username,
  u.email,
  u.created_at,
  u.is_active,
  u.must_change_password,
  COALESCE(ARRAY_AGG(DISTINCT r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles,
  COALESCE(ARRAY_AGG(DISTINCT ump.module_code) FILTER (WHERE ump.module_code IS NOT NULL), '{}') AS module_permissions
FROM users u
LEFT JOIN user_roles ur ON ur.user_id = u.id
LEFT JOIN roles r ON r.id = ur.role_id
LEFT JOIN user_module_permissions ump ON ump.user_id = u.id
WHERE u.deleted_at IS NULL
  AND u.must_change_password = true
GROUP BY u.id, u.username, u.email, u.created_at, u.is_active, u.must_change_password
ORDER BY u.created_at DESC;
```

---

## 4. Protocolo Operativo de Recuperación de Altas Parciales

Cuando un colaborador fue persistido durante un fallo previo de entrega de correo y no recibió su contraseña temporal:

1. **Verificación de identidad:** Confirmar con el administrador solicitante el `id`, `username` y `email` de la cuenta mediante las consultas de solo lectura anteriores.
2. **Prohibición de borrado o duplicación:** **NO** eliminar la fila de `users` ni crear una segunda cuenta paralela para evitar pérdida de historial o conflictos `23505`.
3. **Regeneración autorizada:** Ejecutar `POST /api/v1/users/:id/generate-temporary-password` con token `ADMIN` o `SUPERADMIN` (exclusivo `SUPERADMIN` si el objetivo es `SUPERADMIN`):
   - Rota criptográficamente una contraseña de 16 caracteres (`crypto.randomInt`).
   - Incrementa `token_version` y revoca cualquier `RefreshToken` o `PasswordResetToken` previo.
   - Entrega `temporaryPassword` una única vez bajo `Cache-Control: no-store`.
4. **Primer acceso:** El colaborador inicia sesión con `username` + `temporaryPassword` y completa el cambio obligatorio en `POST /api/v1/auth/change-password`.

---

## 5. Riesgos de Despliegue

- **Variables de entorno en arranque:** Asegurar `JWT_SECRET`, `JWT_REFRESH_SECRET` y `DB_SSL` alineados antes de ejecutar `pnpm migration:run` en despliegue.
- **Orden de despliegue:** Ejecutar `pnpm migration:run` antes de levantar nuevas réplicas de la aplicación; nunca habilitar `synchronize: true` en producción.
