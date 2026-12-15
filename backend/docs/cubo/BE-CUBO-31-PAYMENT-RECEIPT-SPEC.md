# BE-CUBO-31 · Especificación de Comprobantes de Pago (`PaymentReceipt`)

## 1. Tipos de Comprobante (`OFFICIAL` vs `INTERNAL`)

| Tipo (`PaymentReceiptType`) | Origen y Condición de Emisión | Contenido Base |
|---|---|---|
| `OFFICIAL` | Comprobante oficial externo descargable/referenciado si Cubo expone URL o ticket oficial tras consulta verificada de transacción/intento. | `referenceId`, `authorizationCode`, `paymentIntentToken`, `processedAt`, `amountCents`, `currency`, `storageKey` (interno), `contentType`, `checksumSha256`, `fileSizeBytes`. |
| `INTERNAL` | Comprobante interno emitido por COCOA a partir de los campos verificados de la transacción confirmada (`PaymentAttempt` `SUCCEEDED`). | `receiptNumber`, `referenceId`, `authorizationCode`, `paymentIntentToken`, `processedAt`, `amountCents`, `currency`, `receiptData` (`schemaVersion: 1`). |

## 2. Esquema Permitido en `receiptData` (`jsonb`) y Reglas PCI-DSS

- **Versión obligatoria:** `schemaVersion` (entero positivo, actual `1`).
- **Campos permitidos en `receiptData`:**
  - `schemaVersion`: número de versión del esquema (`1`).
  - `receiptNumber`: folio único del comprobante.
  - `provider`: discriminador del proveedor (`CUBO`).
  - `orderNumber` / `orderId`: identificador del pedido E-commerce.
  - `referenceId`, `authorizationCode`, `paymentIntentToken`: referencias verificadas por pasarela.
  - `amountCents` (entero positivo en centavos) y `currency` (`USD`).
  - `processedAt`: marca temporal ISO-8601 UTC.
  - `merchantName` / `channel`: metadatos comerciales (`COCOA`, `ECOMMERCE`).
  - `cardBrand` / `cardLastFour` (opcionales, máximo 4 dígitos finales enmascarados).
- **Prohibición estricta PCI-DSS:** Queda prohibido almacenar PAN completo (13–19 dígitos), CVV/CVC, fecha de expiración de tarjeta, `CUBO_API_KEY`, `X-API-KEY` o tokens de sesión en `PaymentReceipt` o `receiptData`. `sanitizePaymentReceiptData()` rechaza/elimina cualquier clave prohibida antes de persistir.

## 3. Política de Retención Histórica y Contable

- **Integridad referencial:** Todas las claves foráneas (`paymentId` -> `payments.id`, `paymentAttemptId` -> `payment_attempts.id`) usan **`ON DELETE RESTRICT`**; prohibido `ON DELETE CASCADE`.
- **Retención:** Los registros `PaymentReceipt` (`AVAILABLE` / `ERROR` / `PENDING`) se conservan de forma inmutable durante el ciclo contable y fiscal del comercio (mínimo 5–10 años según normativa local), sin borrado físico automático.

## 4. Matriz de Permisos de Lectura y Descarga

| Actor | Permiso de Lectura / Descarga | Restricciones de Seguridad |
|---|---|---|
| Cliente E-commerce autenticado (dueño del pedido) | Lectura y descarga del comprobante asociado exclusivamente a sus propias órdenes (`order.customerId === currentCustomer.id`). | Anti-IDOR (`404` si pertenece a otro cliente). `storageKey` interno **siempre oculto** (`@Exclude()`). |
| Invitado no autenticado | Denegado por defecto (o solo mediante token de acceso de orden verificado si se habilita explícitamente). | Nunca exponer `storageKey` ni listados. |
| `ADMIN` / `SUPERADMIN` del comercio | Lectura y descarga para soporte, conciliación y auditoría financiera. | `storageKey` interno oculto en respuestas HTTP estándar. |
| Operador POS (`sales`) | **Sin acceso** (módulo POS `sales` / `sale_payments` completamente excluido). | Aislamiento estricto E-commerce vs POS. |
