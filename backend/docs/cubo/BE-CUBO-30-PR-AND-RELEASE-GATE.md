# BE-CUBO-30: Plantilla de Pull Request y Compuerta de Liberación (`Release Gate`)

## 1. Resumen del Pull Request
Integración completa de **Cubo Pago** para el canal **E-commerce** (exclusivo `PaymentMethod.CUBO`), incluyendo:
- Configuración segura (`cubo.config.ts`), adaptador HTTP sin reintentos en `POST` y allowlist HTTPS (`BE-CUBO-02..04`).
- Modelo persistente (`PaymentAttempt`, `PaymentEvent`, `PaymentReceipt`) y migraciones reversibles (`BE-CUBO-05..06`, `BE-CUBO-31`).
- Checkout atómico por variante/sucursal, idempotencia distribuida y seguimiento anti-IDOR (`BE-CUBO-11..15`).
- Webhooks idempotentes con rate limiting (`429` + `Retry-After`), verificación autoritativa, confirmación atómica, conciliación, cancelaciones/vencimientos y descarga segura de comprobantes (`BE-CUBO-16..25`, `BE-CUBO-32..33`).
- Suites unitarias, de integración aislada y regresión ERP/POS (`BE-CUBO-26..29`).

---

## 2. Checklist Técnico y de Seguridad
- [x] `pnpm build` compila con 0 errores.
- [x] `pnpm exec jest src/module/payments src/module/orders src/module/inventory src/module/sales src/module/purchases --runInBand` (`97/97` suites, `873/873` tests en verde).
- [x] `test/cubo-checkout-webhooks.e2e-spec.ts` en verde sobre base aislada `cocoa_cubo_test` (`5/5` tests).
- [x] `git diff src/module/sales` vacío (POS intacto: efectivo, tarjeta, transferencia, caja y reportes).
- [x] Sin secretos reales ni PII en `.env.example`, código, logs o fixtures (`CuboLogSanitizer`).
- [x] Sin almacenamiento de PAN/CVV/expiración (PCI-DSS).
- [x] Swagger actualizado para `preview`, `checkout`, `status`, `webhook`, `retry`, `receipt` y `receipt/download`.
- [x] Kill-switch `ECOMMERCE_CUBO_ENABLED=false` y runbook de rollback documentados.

---

## 3. Compuerta de Liberación (`RELEASE GATE`)
- **Staging:** **READY** (sujeto a carga de credenciales Sandbox en `.env` de Staging y respaldo previo).
- **Producción:** **`BLOCKED` (Condicionado al cierre de `BE-CUBO-28`)** — La autorización de salida a producción queda **estrictamente condicionada** a:
  1. Carga de credenciales Sandbox en entorno controlado y ejecución de `scripts/verify-cubo-sandbox.ts`.
  2. Obtención de evidencia redactada en vivo para los 8 contratos críticos (correlación `identifier <-> paymentIntentToken`, `one-use`, autenticación de webhook, expiración/cancelación, `startingDate`/`endingDate` y manejo de timeout).
  3. Firma de aprobación conjunta de Ingeniería, Seguridad y Operaciones tras ventana nocturna y smoke test en Staging.
