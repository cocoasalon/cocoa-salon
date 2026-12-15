# BE-CUBO-09 · Contrato de Consulta y Normalización de Transacciones

## 1. Ruta de Consulta y Relación `paymentIntentToken` <-> `identifier`

- **Endpoint saliente:** `GET {CUBO_API_URL}/api/v2/transactions/{encodeURIComponent(paymentIntentToken)}`
- **Cabeceras obligatorias:** `X-API-KEY` (servidor), `Accept: application/json`, `redirect: 'error'`.
- **Correlación externa:** El `paymentIntentToken` devuelto al crear el link (`POST /api/v1/links/one-use`) corresponde al campo `identifier` / `paymentIntentToken` recibido en webhooks y consultas de estado.
- **Seguridad de propiedad (anti-abuso):** `CuboService.queryTransactionByToken()` verifica primero en PostgreSQL que el token pertenezca a un `PaymentAttempt` vinculado a una `Order` del E-commerce COCOA antes de emitir cualquier petición HTTP hacia Cubo.

## 2. Reglas de Normalización y Validación Financiera

| Estado Cubo (`status`) | Condiciones de Evidencia | Estado Normalizado | Acción sobre `PaymentAttempt` |
|---|---|---|---|
| `SUCCEEDED` | `referenceId` no vacío, `currency === 'USD'`, `amountCents === attempt.expectedAmountCents`, token coincidente | `'APPROVED'` (`contractValidated: true`) | Actualiza a `SUCCEEDED` con `referenceId`, `authorizationCode` y `confirmedAt`. |
| `SUCCEEDED` | Cualquier discrepancia en monto, moneda, referencia o token | `'PENDING'` (`contractValidated: false`) | **Bloquea confirmación automática** y registra `mismatchReason` sanitizado. |
| `REJECTED` / `FAILED` / `DECLINED` | — | `'REJECTED'` (`contractValidated: true`) | Marca el intento como `REJECTED` (permite reintento controlado sin finalizar `Payment`). |
| `PENDING` / `PROCESSING` / desconocido | — | `'PENDING'` | Mantiene estado actual sin aprobar ni rechazar definitivamente. |

## 3. Manejo de HTTP `404` y Errores de Transporte

- **HTTP `404` (`CUBO_NOT_FOUND`):** No se interpreta como rechazo definitivo (`REJECTED`). Se retorna estado `'PENDING'` con `inconclusive: true` para conciliación posterior.
- **`401` / `403` (`CUBO_AUTH_ERROR`):** Error de configuración/autenticación del comercio (`BadGatewayException`), sin corromper el estado del intento.
- **`408` / `429` / `5xx` / timeout / red:** Indisponibilidad temporal (`ServiceUnavailableException`), preservando intacto el intento local.
