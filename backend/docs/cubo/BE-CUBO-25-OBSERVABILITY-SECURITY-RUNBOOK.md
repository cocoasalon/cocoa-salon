# BE-CUBO-25: Observabilidad, Protección de Datos y Runbook Operativo

## 1. Correlación, Telemetría y Sanitización
- **`correlationId` transversal:** Propagado desde `OrdersService.checkout()` hacia `CuboService`, `CuboHttpAdapter`, `PaymentAttempt`, `PaymentEvent` y `CuboReconciliationService`.
- **Métricas (`CuboTelemetryService`):**
  - Latencia de generación de enlace (`POST /api/v1/links/one-use`).
  - Latencia y resultado (`SUCCEEDED`, `REJECTED`, `PENDING`, `ERROR`) de verificación autoritativa externa.
  - Conteo de intentos `UNCERTAIN`, `PaymentEvent` pendientes de conciliación, `amountMismatch`, `currencyMismatch`, `webhookDeduplicated`, `alreadyApplied` y alertas de pagos antiguos (`CUBO_STALE_PAYMENT_THRESHOLD_MINUTES`, default `30` min).
- **Sanitización PCI-DSS y PII (`CuboLogSanitizer`):**
  - Redacta `X-API-KEY`, `Authorization`, `CUBO_API_KEY`, `X-Guest-Access-Token`.
  - Enmascara tokens (`***1234` máximo 4 caracteres finales).
  - Bloquea/redacta campos de tarjeta (`pan`, `cardNumber`, `cvv`, `cvc`, `expiry`) y PII innecesaria (`email`, `phone`, `fullName`, `dui`).

## 2. Allowlist de Hosts y Rate Limiting en Webhook
- **Allowlist (`CUBO_ALLOWED_HOSTS` / `*.cubopago.com`):** Rechaza esquemas no HTTPS, credenciales embebidas, fragmentos y hosts fuera de allowlist.
- **Rate Limiting (`POST /payments/cubo/webhook`):** Límite de `60 req/min` (configurable con `CUBO_WEBHOOK_RATE_LIMIT_MAX` / `CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS`) y tamaño máximo `32 KB`. Ante exceso responde **`429 Too Many Requests`** con cabecera **`Retry-After`** (nunca `2xx` silencioso).

## 3. Política de Retención y Purga de `PaymentEvent`
- **`PaymentEvent` procesados (`PROCESSED`):** Retención activa en BD por **90 días** para auditoría operativa; posteriormente elegibles para archivado/purga acotada por lotes (`DELETE ... LIMIT 1000`), conservando los `Payment` y `PaymentReceipt` fiscales/financieros con `ON DELETE RESTRICT`.
- **`PaymentEvent` en `REVIEW_REQUIRED` / `PENDING_RECONCILIATION`:** No se purgan mientras no pasen a estado terminal resuelto.

## 4. Runbook de Contingencia ante Caída o Degradación de Cubo
1. **Detección:** Alerta por incremento de `ERROR` en verificación autoritativa, `UNCERTAIN` > 5% o `cubo_stale_payment_alert` (`> CUBO_STALE_PAYMENT_THRESHOLD_MINUTES`).
2. **Contención inmediata:** Si Cubo presenta indisponibilidad total, deshabilitar nuevos checkouts con `ECOMMERCE_CUBO_ENABLED=false` (prohibido hacer fallback a aprobación simulada; POS permanece 100% operativo).
3. **Conciliación diferida:** Mantener `CuboReconciliationService` activo para resolver intentos `ACTIVE` / `UNCERTAIN` y `PaymentEvent` en `PENDING_RECONCILIATION` con backoff exponencial.
4. **Soporte a clientes:** Consultar estado real vía `GET /payments/cubo/status/:orderId` o panel ERP (`admin/orders`); ante cobros posteriores a cancelación (`POST_CANCELLATION_CHARGE_DETECTED`), gestionar devolución manual controlada (`REFUND_PENDING`).
