# BE-CUBO-19: Política de Rechazo, Expiración Segura y Reintento de Pago Cubo

## 1. Política de Links de Uso Único de Cubo Pago
- Cada invocación a `POST /api/v1/links/one-use` genera un enlace independiente (`paymentIntentToken`).
- **Generar un nuevo enlace NO cancela automáticamente el enlace anterior en Cubo Pago.**
- Por seguridad financiera, COCOA bloquea (`409 Conflict`, código `CUBO_RETRY_BLOCKED_ACTIVE_OR_UNCERTAIN`) cualquier solicitud de reintento mientras exista un `PaymentAttempt` en estado:
  - `ACTIVE` (el enlace previo podría seguir pagable por el cliente),
  - `PENDING` (emisión en tránsito), o
  - `UNCERTAIN` (resultado incierto pendiente de consulta/conciliación).

## 2. Manejo de Rechazo Confirmado (`REJECTED`)
- Solo un rechazo confirmado mediante consulta autoritativa transiciona el `PaymentAttempt` a `REJECTED`, registrando `failedAt` y un código interno sanitizado (`failureReason`, sin PII ni secretos).
- Si el `Payment` ya se encuentra en `APPROVED`, cualquier `REJECTED` tardío se ignora de forma idempotente sin revertir la aprobación ni liberar inventario.
- Si el rechazo es definitivo sobre el intento pero la `InventoryReservation` y `paymentDeadline` de la orden siguen vigentes, el `Payment` permanece en `PENDING` para permitir `POST /api/v1/payments/cubo/retry/:orderId` creando un **nuevo** `PaymentAttempt` (UUID nuevo) sobre el **mismo** `Payment`.

## 3. Expiración Local Segura y Éxito Tardío
- La expiración local solo libera `InventoryReservation` de forma idempotente cuando:
  1. `Payment.status !== 'APPROVED'`,
  2. No existe ningún intento `UNCERTAIN` o `ACTIVE` no vencido, y
  3. El plazo `expiresAt` / `paymentDeadline` está efectivamente vencido.
- Si tras expirar y liberar la reserva llega una confirmación autoritativa `SUCCEEDED`, no se aprueba automáticamente ni se descuenta stock negativo; el intento y evento se derivan a revisión manual (`UNCERTAIN` / `LATE_PAYMENT_RESERVATION_MISSING`).
