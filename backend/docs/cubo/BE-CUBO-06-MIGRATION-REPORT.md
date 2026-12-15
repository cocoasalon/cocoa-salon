# BE-CUBO-06 · Reporte de Migración PostgreSQL y Compatibilidad Histórica

## 1. Inspección de Esquema Efectivo (Pre-Migración)

- **Tablas e-commerce:** `orders` (sin columna `payment_method`), `payments` (`payment_method` de tipo `"public"."payments_payment_method_enum"`).
- **Aislamiento POS:** `sale_payments` / `sales` utilizan `"public"."pos_payment_method_enum"` (`CASH`, `CARD`, `TRANSFER`), completamente independiente de `payments_payment_method_enum`.
- **Última migración previa:** `AddUniqueUsernameToUsers1795300000003` (`44` migraciones aplicadas).

## 2. Migración Incremental Aplicada

- **Archivo:** `src/database/migrations/1795400000000-AddCuboPaymentTablesAndEnum.ts` (`AddCuboPaymentTablesAndEnum1795400000000`).
- **Cambios aplicados:**
  1. `ALTER TYPE "public"."payments_payment_method_enum" ADD VALUE IF NOT EXISTS 'CUBO'`.
  2. Creación de `"public"."payments_provider_enum"` (`INTERNAL`, `STORE`, `CUBO`) y columna `payments.provider` (`NOT NULL DEFAULT 'INTERNAL'`) retrocompatible.
  3. Creación de `"public"."payment_attempts_status_enum"` (`PENDING`, `ACTIVE`, `UNCERTAIN`, `REJECTED`, `SUCCEEDED`) y tabla `payment_attempts` con `CHECK ("expected_amount_cents" > 0)`, FK `ON DELETE RESTRICT` hacia `payments(id)`, e índices únicos parciales:
     - `UQ_payment_attempts_payment_intent_token` (`WHERE "payment_intent_token" IS NOT NULL`)
     - `UQ_payment_attempts_succeeded_per_payment` (`WHERE "status" = 'SUCCEEDED'`)
     - `UQ_payment_attempts_confirmed_reference_id` (`WHERE "reference_id" IS NOT NULL AND "status" = 'SUCCEEDED'`)
  4. Creación de tabla `payment_events` con `UQ_payment_events_event_key` único y FKs `ON DELETE SET NULL` hacia `payment_attempts(id)` y `payments(id)`.

## 3. Salida Sanitizada de `pnpm migration:run`

```text
44 migrations are already loaded in the database.
45 migrations were found in the source code.
AddUniqueUsernameToUsers1795300000003 is the last executed migration.
1 migrations are new migrations must be executed.
Migration AddCuboPaymentTablesAndEnum1795400000000 has been executed successfully.
```

## 4. Conteos Históricos y Pruebas Controladas de Constraints

| Verificación | Antes | Después | Resultado |
|---|---:|---:|---|
| `orders` total | 55 | 55 | Íntegro |
| `payments` total | 5 | 5 | Íntegro |
| `payments` (`CARD`) | 1 | 1 | Íntegro |
| `payments` (`PAY_AT_STORE`) | 4 | 4 | Íntegro |
| `pos_payment_method_enum` | `CASH, CARD, TRANSFER` | `CASH, CARD, TRANSFER` | Sin cambios (POS excluido) |
| `payments_payment_method_enum` | `CARD, PAY_AT_STORE` | `CARD, PAY_AT_STORE, CUBO` | Extendido |
| `payment_attempts` `CHECK` (`expected_amount_cents <= 0`) | — | Rechazo `SQLSTATE 23514` | Verificado (rollback limpio) |
| `payment_attempts` índice único parcial `payment_intent_token` | — | Rechazo `SQLSTATE 23505` | Verificado (rollback limpio) |
| Moneda por defecto (`currency`) | — | `'USD'` | Verificado (rollback limpio) |

## 5. Nota de Reversión (`down`) sobre `ENUM` en PostgreSQL

- `down()` elimina `payment_events`, `payment_attempts`, `payment_attempts_status_enum`, `payments.provider` y `payments_provider_enum` **sin eliminar pagos reales históricos**.
- **Limitación nativa de PostgreSQL:** `ALTER TYPE ... DROP VALUE` no está soportado directamente en PostgreSQL sin recrear el tipo `ENUM` y reasignar columnas dependientes. Por seguridad de los registros históricos, el valor `'CUBO'` en `"public"."payments_payment_method_enum"` se conserva de forma inocua al revertir `down()`.
