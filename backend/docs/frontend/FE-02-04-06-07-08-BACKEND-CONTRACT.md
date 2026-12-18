# Contrato Backend para Frontend: Seguridad ERP, FE-02, FE-04, FE-06, FE-07 y FE-08

## 0. Seguridad (P0) — Exclusión de credenciales de cliente en detalles ERP/Unificado
- **`GET /admin/orders/:orderNumber`** (`findOneForAdmin`) y **`GET /admin/orders/unified-sales/ECOMMERCE/:id`** (`findOneUnifiedSale`) proyectan explícitamente los campos permitidos de `customer` (`id`, `fullName`, `email`, `phone`, `dui`, `isActive`, `createdAt`).
- **`customer.passwordHash`**, **`customer.credentialVersion`** y **`guestOrderAccessTokenHash`** quedan estrictamente excluidos de toda respuesta HTTP y logs.

## 1. FE-02 — Proveedores (`/api/v1/suppliers`)
- **Validaciones (`CreateSupplierDto` / `UpdateSupplierDto`):**
  - `name` (`2..150`) y `contactName` (`2..150`): **obligatorios y no vacíos** al crear; aceptan letras, espacios, tildes y `ñ`/`Ñ` (`^[A-Za-zÁÉÍÓÚáéíóúÜüÑñ\s]+$`). En `PATCH` parcial son opcionales para conservar nombres históricos existentes sin exigir renombrado al editar otros campos.
  - `phone`: **obligatorio y no vacío** al crear; 8 dígitos de El Salvador con o sin `+503` (normalizado a `+503XXXXXXXX`).
  - `email`: **obligatorio y no vacío** al crear; formato correo válido y **`@MaxLength(150)`**.
  - `address`: **obligatoria y no vacía** al crear; máximo **`100`** caracteres.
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
  - Valida contraseña actual (`401 INVALID_CURRENT_PASSWORD` si falla).
  - **Transacción atómica única:** desactivación/soft-delete, revocación de sesiones/refresh tokens (`EcommerceAuthSession`), purga de favoritos e incremento de `credentialVersion + 1` junto con anonimización de PII (`deleted+<id>@anonymized.local`) corren bajo un único `EntityManager` transaccional (rollback total ante cualquier fallo).
  - **Correos tras la baja:** Ante cambios de estado de pedidos previos/en curso (`order.status_changed`), el listener despacha correo usando el correo histórico del snapshot del pedido (`order.customerEmail` / `contactSnapshot.email`) mediante el transporte configurado (`MAILGUN_*` / `RESEND_*`), aislando fallos de red/correo para no afectar la transición del pedido.

## 4. FE-07 — Cancelar Pedidos (`PATCH /api/v1/orders/:id/status`, `PATCH /admin/orders/:orderNumber/status`, `PATCH /admin/orders/:orderNumber/cancel-pickup`)
- **Propagación de actor y sin elevación indebida:** Todos los endpoints propagan el actor completo (`id`, `roles`, `permissions`, `branchId`). Contar con el permiso `orders:update` o pasar un ID en texto **no** eleva el rol a `ADMIN`.
- **Orden estricto de validación:** Propiedad (`customerId`), sucursal (`branchId`) y rol se validan **antes** del retorno idempotente por estado repetido.
- **Ruta heredada `cancel-pickup`:** Exige motivo (`notes`, `400 CANCELLATION_REASON_REQUIRED`), valida permisos/sucursal y delega en `OrderCancellationCoordinatorService` para pagos `CUBO` (bloqueando intentos `ACTIVE` / `UNCERTAIN`).
- **`canCancel` centralizado (`evaluateCanCancel`):** Calculado con la misma regla que la transición efectiva (actor, estado permitido, sucursal y bloqueo ante intento Cubo `ACTIVE` o `UNCERTAIN`).
- **Fin de reembolsos simulados:** En pagos `APPROVED` no Cubo sin confirmación real de pasarela, el pago permanece en **`REFUND_PENDING`** (jamás `REFUNDED` ni referencias ficticias `gw_rf_*`).

## 5. FE-08 — Consulta Unificada de Ventas (`/api/v1/admin/orders/unified-sales`)
- **Listado (`GET /admin/orders/unified-sales`):** Filtros `channel` (`ECOMMERCE | POS`), `deliveryType`, `search`, `status`, `page`, `limit` aplicados **antes de paginar**. Retorna `{ items, summary, meta }` con `uniqueKey: "<CHANNEL>:<id>"`.
- **Normalización histórica `PICKUP -> STORE_PICKUP`:** Pedidos históricos con `deliveryMethod = 'PICKUP'` se normalizan a `deliveryType = 'STORE_PICKUP'` antes de filtrar, contar en `summary`/`meta` y paginar.
- **Cliente real en ventas POS:** Si `sale.customerId` está presente, se resuelve y expone al cliente real en listado, búsqueda (`search`) y detalle (`GET /admin/orders/unified-sales/POS/:id`). Solo cuando `customerId` es `null` se usa `"Cliente Mostrador POS"`.
- **Normalización POS:** Ventas POS `COMPLETED` se exponen con `status: "Entregado"` y `deliveryType: "No aplica"`; anulaciones reales se conservan como `CANCELLED`.
