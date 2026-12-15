# BE-CUBO-30: Arquitectura End-to-End y Runbook de Despliegue Controlado (Cubo Pago)

## 1. Arquitectura y Flujo End-to-End (E-commerce Exclusivo · POS Aislado)
```mermaid
sequenceDiagram
  autonumber
  participant FE as Frontend E-commerce
  participant ORD as OrdersController / OrdersService
  participant DB as PostgreSQL (TypeORM)
  participant CUBO as Cubo Pago API (HTTPS)
  participant WH as CuboWebhookController / Verification
  participant REC as PaymentReceiptService / S3 Privado

  FE->>ORD: POST /api/v1/ecommerce/checkout/preview (CUBO)
  ORD-->>FE: Totales autoritativos (USD)
  FE->>ORD: POST /api/v1/orders/checkout + Idempotency-Key
  ORD->>DB: TX atómica (Order NEW + Payment PENDING + InventoryReservation ACTIVE + PaymentAttempt PENDING + Outbox)
  ORD->>CUBO: POST /api/v1/links/one-use (X-API-KEY + x-idempotency-key, fuera de TX)
  CUBO-->>ORD: paymentIntentToken + cuboRedirectUri
  ORD->>DB: PaymentAttempt -> ACTIVE
  ORD-->>FE: orderId, attemptId, linkStatus=AVAILABLE, paymentUrl
  FE->>ORD: GET /api/v1/payments/cubo/status/:orderId (polling / retorno)
  CUBO->>WH: POST /api/v1/payments/cubo/webhook (SUCCEEDED | REJECTED)
  WH->>DB: Persistir PaymentEvent (eventKey único) -> 200 OK
  WH->>CUBO: GET /api/v2/transactions/:token (consulta autoritativa X-API-KEY)
  CUBO-->>WH: Evidencia verificada (amountCents, USD, referenceId, authorizationCode)
  WH->>DB: TX atómica (Payment APPROVED + consumeOrderReservations + Customer metrics + Cart cleanup + OrderOutbox)
  WH->>REC: Emisión idempotente de PaymentReceipt (OFFICIAL/INTERNAL) en S3 privado
  FE->>REC: GET /api/v1/orders/:orderId/receipt & /download (anti-IDOR, stream privado)
```

---

## 2. Seguridad, Autorización, Correlación y Aislamiento POS
- **Anti-IDOR:** `GET /payments/cubo/status/:orderId`, `POST /payments/cubo/retry/:orderId`, `GET /orders/:orderId/receipt` y `/download` validan `order.customerId === req.user.id` o `X-Guest-Access-Token` (`crypto.timingSafeEqual` contra hash) o rol administrativo autorizado (`403`/`404` sin filtrar existencia).
- **Correlación estricta:** Todo webhook se correlaciona exclusivamente por `PaymentAttempt.paymentIntentToken === webhook.identifier` (tratando `metadata` solo como pista).
- **Allowlist & PCI-DSS:** `CUBO_API_URL` y `CUBO_RETURN_URL` restringidas a HTTPS y `CUBO_ALLOWED_HOSTS`; `CuboLogSanitizer` redacta `X-API-KEY`, enmascara tokens (`***1234`), omite PII y bloquea PAN/CVV.
- **Aislamiento POS:** `src/module/sales/` (`PosCheckoutDto`, `PosPaymentMethod`, caja/arqueo/reportes) permanece 100% independiente.

---

## 3. Alta del Webhook en Cubo Admin
- **URL productiva:** `https://<api-dominio-cocoa>/api/v1/payments/cubo/webhook` (TLS/HTTPS obligatorio en `NODE_ENV=production`).
- **Eventos suscritos:** `SUCCEEDED` y `REJECTED`.
- **Política de acuses:** `200 OK` únicamente tras persistencia duradera en `payment_events`; `503` ante error temporal de BD; `429 Too Many Requests` con `Retry-After` si se excede el límite (`CUBO_WEBHOOK_RATE_LIMIT_MAX`, máx. payload `32 KB`).
- **Autenticación/Firma:** Verificador `CUBO_WEBHOOK_VERIFIER` disponible si Cubo habilita cabecera/firma oficial; independientemente, toda transición requiere consulta autoritativa `GET` con `X-API-KEY`.

---

## 4. Procedimiento de Despliegue Controlado (Staging -> Producción)
> **Nota:** No ejecutar migraciones desde entornos de desarrollo local sin respaldo previo.

1. **Respaldo obligatorio de PostgreSQL:**
   ```bash
   pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" > "backup_pre_cubo_$(date +%Y%m%d_%H%M%S).dump"
   ```
2. **Migraciones en Staging:**
   ```bash
   NODE_ENV=staging pnpm migration:run
   ```
3. **Verificación de esquema e índices:** Confirmar tablas `payment_attempts`, `payment_events`, `payment_receipts`, enum `CUBO` en `payments` / `orders`, y FKs `ON DELETE RESTRICT`.
4. **Despliegue Backend (Staging):** Configurar variables de `.env.example` (Sandbox) con `ECOMMERCE_CUBO_ENABLED=true`.
5. **Smoke Test en Staging:** Ejecutar `preview`, `checkout` (`CART`/`BUY_NOW`), `GET /payments/cubo/status/:orderId`, descarga `/orders/:orderId/receipt/download` y verificar `GET /api/v1/docs` (`200`).
6. **Coordinación Frontend:** Confirmar lectura de `uiStatus`, `receiptAvailable` y eliminación de formularios de tarjeta en Frontend.
7. **Ventana nocturna acordada para Producción:** Repetir respaldo `pg_dump`, aplicar migraciones, desplegar backend con credenciales de producción cargadas por responsable autorizado y validar smoke test controlado.

---

## 5. Plan de Contingencia, Rollback y Kill-Switch
- **Kill-Switch operativo:** Fijar `ECOMMERCE_CUBO_ENABLED=false` y reiniciar/recargar configuración. Bloquea nuevas compras E-commerce Cubo sin activar jamás modos simulados (`simulateSuccess`) ni métodos legados (`CARD`/`PAY_AT_STORE`); el módulo POS continúa operando normalmente.
- **Rollback de código:** Revertir al artefacto/commit previo de Backend **sin** revertir migraciones destructivas ni alterar registros históricos: todos los `Payment` `APPROVED`, reservas `CONSUMED` y `PaymentReceipt` emitidos se preservan intactos.
- **Manejo de `PaymentAttempt` `ACTIVE` / `UNCERTAIN` durante rollback:** Mantener activo `CuboReconciliationService` (`CUBO_RECONCILIATION_ENABLED=true`) en modo solo cierre/resolución hasta liquidar todos los cobros en tránsito sin emitir nuevos enlaces.

---

## 6. Consolidado de Pruebas, Estado Sandbox y Fuera de Alcance
- **Pruebas Unitarias y Regresión (`BE-CUBO-26`, `BE-CUBO-29`):** `97 passed, 97 total` suites (`873 passed, 873 total` tests) cubriendo `payments`, `orders`, `inventory`, `sales` (POS) y `purchases`.
- **Integración Aislada (`BE-CUBO-27`):** `test/cubo-checkout-webhooks.e2e-spec.ts` sobre `cocoa_cubo_test` (`5/5` tests en verde).
- **Validación Sandbox (`BE-CUBO-28`):** **`BLOCKED`** en espera de credenciales de Sandbox y evidencia en vivo (`SANDBOX_CREDENTIALS_NOT_CONFIGURED`).
- **Fuera de alcance:** Reembolsos automatizados vía API de Cubo (gestionados manualmente vía `REFUND_PENDING`) y cambios en repositorios externos de Frontend.
