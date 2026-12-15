# BE-CUBO-21 · Runbook de Conciliación de Pagos Cubo

## 1. Variables de Entorno y Control de Despliegue
- `CUBO_RECONCILIATION_ENABLED`: `true` | `false` (por defecto `false` en `test`).
- `CUBO_RECONCILIATION_BATCH_SIZE`: tamaño máximo de lote por ejecución (default `20`, rango `1..100`).
- `CUBO_RECONCILIATION_CONCURRENCY`: trabajadores concurrentes máximos por lote (default `3`, rango `1..10`).
- `reconciliationLeaseUntil`: lease temporal de `60s` adquirido atómicamente en BD para evitar que múltiples instancias procesen el mismo `PaymentAttempt`.

## 2. Política de Backoff y Fallos Temporales
- Ante `429 Too Many Requests`, `5xx`, timeouts o errores de red:
  - **Nunca** se marca el intento como `REJECTED` ni se recrean enlaces (`POST /api/v1/links/one-use`).
  - Se incrementa `reconciliationAttempts` y se programa `nextReconciliationAt` con backoff exponencial (`30s`, `60s`, `120s`, ..., tope `1h`), respetando `Retry-After` cuando exista.

## 3. Procedimiento Operativo de Soporte
- **Intento sin `paymentIntentToken` (`MANUAL_REVIEW_REQUIRED`):** verificar en el panel de Cubo si existió transacción; si no existe, orientar al cliente a usar `POST /api/v1/payments/cubo/retry/:orderId` mientras la reserva siga vigente.
- **Pago tardío (`LATE_PAYMENT_RESERVATION_MISSING` / `REVIEW_REQUIRED`):** no forzar stock negativo; validar inventario físico en bodega antes de confirmar manualmente o gestionar devolución controlada.
