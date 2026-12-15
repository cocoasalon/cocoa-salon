# BE-CUBO-08 · Protocolo de Recuperación Operativa ante Intentos `UNCERTAIN`

## 1. Escenario
Ocurre cuando `CuboService.generateOneUseLink()` persistió el `PaymentAttempt` en estado `PENDING`, ejecutó `POST /api/v1/links/one-use` con `x-idempotency-key = attemptId`, pero la respuesta se perdió (timeout, `429`, `5xx`, corte de red) o falló la validación/persistencia local. El intento queda en `UNCERTAIN` y `CuboService` bloquea cualquier reemisión automática (`409 CUBO_UNCERTAIN_ATTEMPT_EXISTS`).

## 2. Regla Inquebrantable
- **Nunca** emitir un segundo link de pago ni cobrar manualmente mientras exista un `PaymentAttempt` en estado `UNCERTAIN` para ese `paymentId`.

## 3. Procedimiento de Diagnóstico y Reconciliación

1. **Identificar el intento local (solo lectura, sin secretos):**
   ```sql
   SELECT id AS attempt_id, payment_id, expected_amount_cents, currency, status, payment_intent_token, created_at
   FROM payment_attempts
   WHERE status = 'UNCERTAIN'
   ORDER BY created_at DESC;
   ```
2. **Consultar en Cubo Pago por `attemptId` (`x-idempotency-key`) o `paymentIntentToken`:**
   - Usar `CuboHttpAdapter.getTransaction(...)` o el panel administrativo de Cubo filtrando por `metadata.attemptId` / `x-idempotency-key`.
3. **Aplicar resolución determinista:**
   - **Caso A — Link creado y pagado en Cubo (`SUCCEEDED`):** registrar evento idempotente en `payment_events`, actualizar `PaymentAttempt` a `SUCCEEDED` (`referenceId`, `authorizationCode`, `confirmedAt`) y aprobar `Payment` + confirmar `Order` dentro de transacción corta.
   - **Caso B — Link creado pero aún no pagado (`ACTIVE`):** si la ventana de checkout sigue vigente, actualizar `PaymentAttempt` a `ACTIVE` (`paymentIntentToken`, `redirectUrl`) para reanudar con el mismo link; si venció, marcar `REJECTED` y liberar/expirar reserva si aplica.
   - **Caso C — Cubo confirma que el link nunca se creó:** marcar `PaymentAttempt` como `REJECTED` para habilitar de forma segura un nuevo intento controlado.
