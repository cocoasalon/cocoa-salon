# BE-CUBO-27: Reporte de Pruebas de Integración Checkout y Webhooks

## 1. Entorno Aislado y Aislamiento de Datos
- **Base de datos:** PostgreSQL aislada `cocoa_cubo_test` (`NODE_ENV=test`, `DB_NAME=cocoa_cubo_test`) con las 49 migraciones aplicadas exclusivamente sobre la base de pruebas.
- **Proveedor HTTP:** `CUBO_HTTP_CLIENT` sobrescrito de forma determinista (`cubo_test_key_000`, `tok_int_test_001..N`), sin credenciales reales ni tarjetas reales.
- **Limpieza:** `cleanCuboTestTables()` ejecutado antes y después de la suite.
- **Módulo POS (`src/module/sales/`):** Intacto (`git diff src/module/sales` vacío).

## 2. Resultados Reales de la Suite (`test/cubo-checkout-webhooks.e2e-spec.ts`)
- **Comando:** `pnpm.cmd test:e2e -- test/cubo-checkout-webhooks.e2e-spec.ts` (`--runInBand`)
- **Resultado:** `1 passed, 1 total` suite | `5 passed, 5 total` tests (`45.324 s`):
  1. **Preview (`POST /api/v1/ecommerce/checkout/preview`):** Acepta `PaymentMethod.CUBO` (`201`, total autoritativo `25.00`) y rechaza `CARD` (`400`).
  2. **Flujo `CART` + Webhook `SUCCEEDED` + Idempotencia + Anti-IDOR:** Persiste `Order` (`NEW`), `Payment` (`PENDING`, `USD`), `InventoryReservation` (`ACTIVE`, stock físico intacto en `20`), `PaymentAttempt` (`ACTIVE`); bloquea consulta de otro cliente y sin token (`403`); tras webhook `SUCCEEDED`, `Payment` pasa a `APPROVED`, stock baja exactamente a `18`, `Customer.totalOrders=1`, `totalSpent=50.00`, `CartItem` eliminado y `order.payment_approved` en `order_outbox`; reenvío idempotente devuelve `duplicate=true` sin doble descuento.
  3. **Flujo `BUY_NOW` + `REJECTED` + Webhook Falso:** `REJECTED` transiciona `PaymentAttempt` a `REJECTED`; webhook con `amount` manipulado (`100` vs `2500`) se bloquea en `DISCREPANCY_REVIEW` (`PaymentAttempt` -> `UNCERTAIN`) sin aprobar orden ni descontar stock.
  4. **Timeout + Conciliación + Rollback BD:** Timeout en consulta autoritativa marca `PENDING_RECONCILIATION` y `CuboReconciliationService.runReconciliationBatch()` recupera exitosamente a `APPROVED`; fallo inyectado en `OrderOutboxService.enqueue` ejecuta rollback completo (`Payment` permanece `PENDING` y stock intacto).
  5. **Concurrencia (`Promise.all`):** Checkouts paralelos con misma `Idempotency-Key` y webhooks `SUCCEEDED` paralelos garantizan una sola orden, un solo descuento de stock y reservas en `CONSUMED`.
