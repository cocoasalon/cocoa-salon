# BE-CUBO-29: Reporte de Regresión ERP, POS e Integridad de Datos

## 1. Compilación y Suites de Regresión Ejecutadas
- **Build (`pnpm.cmd build`):** `nest build` completado con `exit code 0` (cero errores de tipado o compilación TypeScript).
- **Jest (`pnpm.cmd exec jest src/module/payments src/module/orders src/module/inventory src/module/sales src/module/purchases --runInBand`):**
  - **Resultado:** **`97 passed, 97 total` suites | `873 passed, 873 total` tests** (`48.272 s`).
  - **Pagos y Cubo (`src/module/payments/`):** `payments.service.spec.ts`, `cubo-erp-security-isolation.spec.ts`, `payment-receipt.service.spec.ts`, `payment-receipt-endpoints.spec.ts`, y las 13 suites de `providers/cubo/` (`cubo.service.spec.ts`, `cubo-http.adapter.spec.ts`, `cubo-payment-confirmation.spec.ts`, `cubo-webhook*.spec.ts`, `cubo-reconciliation.spec.ts`, `cubo-status.service.spec.ts`, `cubo-retry-expiration.spec.ts`, `cubo-observability-security.spec.ts`, etc.).
  - **Órdenes E-commerce (`src/module/orders/`):** `checkout-idempotency.service.spec.ts`, `order-inventory-coordinator.service.spec.ts`, `order-cancellation-coordinator.service.spec.ts`, `order-pricing.service.spec.ts`, `order-state-machine.service.spec.ts`, `orders.service.spec.ts`, `ecommerce-checkout.controller.spec.ts`, `checkout-cubo-*.spec.ts`, `order-cubo-*.spec.ts`, `order-pickup-consumption.spec.ts`.
  - **Inventario (`src/module/inventory/`):** `inventory.service.spec.ts`, `inventory-availability.service.spec.ts`, `inventory-availability-concurrency.spec.ts`, `inventory-reservation-reconciliation.spec.ts`, `inventory-net-availability-cross-module.spec.ts`.
  - **POS, Caja y Reportes (`src/module/sales/`):** `pos-checkout.dto.spec.ts`, `sales.service.spec.ts`, `pos-sales.controller.spec.ts`, `pos-sales-idempotency.spec.ts`, `pos-sales-net-persistence.spec.ts`, `pos-tax-calculation.service.spec.ts`, `pos-cash-calculation.service.spec.ts` (efectivo, tarjeta, transferencia, caja/arqueo/reportes y totales sin contaminación de órdenes `CUBO` pendientes).
  - **Compras y Reabastecimiento (`src/module/purchases/`):** `purchases.controller.spec.ts`, `purchases.service.spec.ts`, `purchase-reversal-security.spec.ts`.

## 2. Integridad de Datos, Índices y Aislamiento
- **Sin doble descuento de inventario:** Confirmado en `order-inventory-coordinator.service.spec.ts`, `cubo-payment-confirmation.spec.ts` y `cubo-checkout-webhooks.e2e-spec.ts` ante reintentos idempotentes, webhooks duplicados y conciliación concurrente.
- **Órdenes históricas y entrega Cubo:** Lectura histórica de `CARD` y `PAY_AT_STORE` intacta; entrega/retiro permitida solo en `CUBO` `APPROVED` y bloqueada en `PENDING`/`UNCERTAIN`.
- **Índices únicos/compuestos y FKs verificados:**
  - `InventoryReservation`: índice por `orderId` y `inventoryDetailId`, bloqueo `pessimistic_write` ordenado por `id ASC`.
  - `PaymentAttempt`: `UQ_payment_attempts_payment_intent_token`, `UQ_payment_attempts_succeeded_per_payment`, `UQ_payment_attempts_confirmed_reference_id`, FK `payment_id` con `ON DELETE RESTRICT`.
  - `PaymentEvent`: clave única `eventKey` (`UQ_payment_events_event_key`), FK con `ON DELETE RESTRICT`.
  - `PaymentReceipt`: `UQ_payment_receipts_attempt_type`, `UQ_payment_receipts_receipt_number`, FKs `payment_id` y `payment_attempt_id` con `ON DELETE RESTRICT`.
- **Auditoría `git diff`:** `git diff src/module/sales src/module/purchases` vacío; cero migraciones creadas o ejecutadas.
