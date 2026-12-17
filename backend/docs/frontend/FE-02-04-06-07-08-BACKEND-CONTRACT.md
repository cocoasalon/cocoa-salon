# Contrato Backend para Frontend: FE-02, FE-04, FE-06, FE-07 y FE-08

## 1. FE-02 — Proveedores (`/api/v1/suppliers`)
- **Validaciones (`CreateSupplierDto` / `UpdateSupplierDto`):**
  - `name` (`2..150`): obligatorio al crear; opcional al editar para conservar nombres históricos existentes.
  - `phone`: 8 dígitos de El Salvador con o sin `+503` (normalizado a `+503XXXXXXXX`).
  - `address`: máximo `100` caracteres.
  - `nrc` (opcional, `^\d{1,12}(-\d)?$`), `taxpayerType` (opcional, catálogo: `GRAN_CONTRIBUYENTE | MEDIANO_CONTRIBUYENTE | PEQUENO_CONTRIBUYENTE | OTRO`), `nit` (opcional, 14 dígitos con o sin guiones `0614-123456-101-2`), `economicActivity` (opcional, máx. `150` caracteres).
- **Limpieza fiscal en `PATCH`/`PUT`:** Enviar `null` o `""` en `nrc`, `taxpayerType`, `nit` o `economicActivity` normaliza a `null` y persiste `NULL` en BD.

## 2. FE-04 — Publicaciones Duplicadas (`/api/v1/inventory` & `/api/v1/products`)
- **`canPublish` (boolean):** Expuesto en listado (`GET /inventory`) y detalle (`GET /inventory/:id`).
  - `canPublish = false` si existe **cualquier** publicación asociada (`deleted_at IS NULL`), sea **activa o inactiva/descontinuada**.
  - Únicamente vuelve a ser `canPublish = true` cuando la publicación asociada es **eliminada o desvinculada** (`deleted_at IS NOT NULL` o `inventory_id = NULL`), nunca al solo desactivarla.
- **Concurrencia (`23505`):** Ante publicación simultánea sobre el mismo `inventoryId`, `POST /products` responde **`409 Conflict`** con `code: "INVENTORY_ALREADY_PUBLISHED"`.

## 3. FE-06 — Eliminar Cuenta (`/api/v1/customers/me`)
- **`GET /api/v1/customers/me/pending-orders`:** Retorna `{ pendingOrdersCount, hasPendingOrders, pendingOrders }` antes de confirmar la baja.
- **`DELETE /api/v1/customers/me`:** Requiere `{ password, reason?, confirmWithPendingOrders? }`.
  - Valida contraseña actual (`401 INVALID_CURRENT_PASSWORD` si falla), revoca sesiones/refresh tokens e invalida JWT (`credentialVersion + 1`).
  - **Política de PII y Re-registro:** Anonimiza PII en la fila dada de baja (`deleted+<id>@anonymized.local`), preservando íntegros los pedidos previos y en curso (con su `customerEmail`/`contactSnapshot` para notificaciones) y permitiendo un nuevo registro con el mismo correo sin colisión ni mezcla de historiales.

## 4. FE-07 — Cancelar Pedidos (`PATCH /api/v1/orders/:id/status`)
- **`canCancel`:** Expuesto en historial/detalle de cliente (`true` solo en `NEW` / `PENDING`) y en detalle administrativo ERP (`true` en `NEW`, `PENDING`, `READY_FOR_PICKUP`, `ON_ROUTE`).
- **Payload:** `{ "status": "CANCELLED", "notes": "Motivo de cancelación" }` (`notes` obligatorio: `400 CANCELLATION_REASON_REQUIRED`).
- **Matriz:** `CLIENTE` solo sus propios pedidos en `NEW`/`PENDING` (`403` en `ON_ROUTE`); `ADMIN` autorizado incluyendo `ON_ROUTE` y `READY_FOR_PICKUP`; `CAJERO` en `READY_FOR_PICKUP` dentro de su sucursal (`403 FORBIDDEN_BRANCH_MISMATCH`).
- Concurrencia protegida con bloqueo pesimista y delegación en `OrderCancellationCoordinatorService` (sin reembolsos simulados Cubo y respetando bloqueo de link activo/incierto).

## 5. FE-08 — Consulta Unificada de Ventas (`/api/v1/admin/orders/unified-sales`)
- **Listado (`GET /admin/orders/unified-sales`):** Filtros `channel` (`ECOMMERCE | POS`), `deliveryType`, `search`, `status`, `page`, `limit` aplicados **antes de paginar**. Retorna `{ items, summary, meta }` con `uniqueKey: "<CHANNEL>:<id>"`.
- **Detalle (`GET /admin/orders/unified-sales/:channel/:id`):** Detalle unificado por canal.
- **Normalización POS:** Ventas POS `COMPLETED` se exponen con `status: "Entregado"` y `deliveryType: "No aplica"`; anulaciones reales se conservan como `CANCELLED`.
