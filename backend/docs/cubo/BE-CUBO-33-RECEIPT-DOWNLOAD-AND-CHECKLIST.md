# BE-CUBO-33: Consulta, Descarga Segura de Comprobantes y Checklist de Cierre

## 1. Contrato de Comprobantes para Frontend
### `GET /api/v1/orders/:orderId/receipt`
- **Autorización:** JWT de cliente dueño (`order.customerId === req.user.id`), cabecera `X-Guest-Access-Token` para invitados (`order.customerId == null`) o JWT administrativo/soporte autorizado.
- **Respuesta `200 OK` (`OrderReceiptDto`):**
  - `orderId`, `orderNumber`, `receiptStatus` (`PENDING | AVAILABLE | ERROR`), `receiptType` (`OFFICIAL | INTERNAL` — `INTERNAL` indica comprobante de pago no fiscal emitido por COCOA), `receiptNumber`, `referenceId`, `amount`, `currency`, `issuedAt`, `processedAt`, `downloadAvailable`.
  - Nunca expone `storageKey`, `checksumSha256`, `CUBO_API_KEY`, PAN ni CVV.
- **Errores:**
  - `403`/`404` (`RECEIPT_ACCESS_FORBIDDEN`): acceso cruzado o token inválido.
  - `409` (`RECEIPT_NOT_AVAILABLE_PAYMENT_UNAPPROVED`): pago `PENDING` o `REJECTED`.

### `GET /api/v1/orders/:orderId/receipt/download`
- **Respuesta `200 OK`:** Stream binario directo desde almacenamiento privado con:
  - `Content-Type`: `application/pdf`, `image/png`, `image/jpeg` o `application/json`.
  - `Content-Disposition: attachment; filename="comprobante-<orderNumber>.<ext>"`.
  - `Cache-Control: private, no-store, no-cache, must-revalidate`.
- **Errores:** `409` (`RECEIPT_NOT_DOWNLOADABLE`) si `receiptStatus !== AVAILABLE` (sin alterar `Payment` ni inventario); `404` (`RECEIPT_FILE_NOT_FOUND`) si el archivo no existe en storage.

### Seguimiento (`GET /api/v1/payments/cubo/status/:orderId`)
- Incluye `receiptStatus`, `receiptType` y `receiptAvailable` para habilitar el botón de descarga cuando el pago está `APPROVED` y el comprobante `AVAILABLE`.

---

## 2. Checklist Final de Regresión y Cierre — 17 de diciembre de 2026
- [ ] **Checkout E-commerce exclusivo Cubo (`BE-CUBO-11..15`):** Rechaza `CARD` y `PAY_AT_STORE`, persiste orden + reserva por variante + `Payment` `PENDING` + `PaymentAttempt` antes de llamar a Cubo, idempotencia por `Idempotency-Key` UUID.
- [ ] **Webhooks, Verificación y Confirmación Atómica (`BE-CUBO-16..18`):** Recepción `POST /payments/cubo/webhook` con `429` + `Retry-After`, verificación autoritativa con `X-API-KEY`, confirmación atómica (`Payment` -> `APPROVED`, consumo de reservas, métricas y limpieza quirúrgica de carrito).
- [ ] **Reintentos, Cancelaciones y Conciliación (`BE-CUBO-19..23`):** Bloqueo de reemisión/cancelación con link `ACTIVE` o `UNCERTAIN`, `POST_CANCELLATION_CHARGE_DETECTED`, separación `CANCELLED` vs `REFUND_PENDING`, conciliador periódico sin recrear links.
- [ ] **Comprobantes (`BE-CUBO-31..33`):** Emisión idempotente `OFFICIAL`/`INTERNAL` aislada de errores de descarga, consulta y descarga anti-IDOR con stream privado sin exponer `storageKey`.
- [ ] **Outbox, Observabilidad y Seguridad (`BE-CUBO-24..25`):** Deduplicación en `order_outbox`, sanitización PCI-DSS/PII en logs/errores, allowlist HTTPS (`CUBO_ALLOWED_HOSTS`) y runbook operativo.
- [ ] **No Regresión POS:** `src/module/sales/` intacto y suite `src/module/sales` en verde.
