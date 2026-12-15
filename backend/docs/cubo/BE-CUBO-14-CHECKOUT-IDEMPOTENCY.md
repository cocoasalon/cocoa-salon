# BE-CUBO-14: Idempotencia de Checkout y Emisión del Enlace Único

## 1. Estados de Idempotencia (`CheckoutIdempotencyStatus`)

| Estado | Significado | Respuesta ante reintento concurrente |
| --- | --- | --- |
| `PROCESSING` | Transacción local en curso (`Order`, `InventoryReservation`, `Payment`, `PaymentAttempt`). | `409 Conflict` (`CHECKOUT_ALREADY_PROCESSING`) |
| `LINK_PENDING` | Transacción local confirmada (`commit`); enlace Cubo pendiente de emisión o persistencia fuera de bloqueos de inventario. | `409 Conflict` (`CHECKOUT_IN_PROGRESS`) si está en vuelo; `409 Conflict` (`PAYMENT_ATTEMPT_UNCERTAIN`) si el intento quedó `UNCERTAIN`; reutiliza enlace si `PaymentAttempt` ya está `ACTIVE`; o reanuda con el mismo `attemptId` si hubo caída post-commit (`updatedAt` vencido). |
| `COMPLETED` | `PaymentAttempt` en estado `ACTIVE` y URL de pago persistida. | Devuelve la respuesta sanitizada almacenada **sin** volver a invocar `POST /api/v1/links/one-use`. |

## 2. Vinculación de Identidad y Hash Canónico

- Cada `Idempotency-Key` (UUIDv4) se vincula a `actorScope`:
  - Cliente registrado: `user:<customerId>`
  - Invitado con token de carrito: `guest_token:<sha256(x-cart-token)>`
  - Invitado sin token de carrito: `guest_email:<email normalizado>`
- Reutilizar la misma clave desde otro actor retorna `409 Conflict` (`IDEMPOTENCY_KEY_ACTOR_MISMATCH`).
- Reutilizar la misma clave con payload distinto (SHA-256 canónico) retorna `400 Bad Request` (`IDEMPOTENCY_KEY_REUSED`).

## 3. Seguridad y Recuperación

- **Sin bloqueos de inventario durante red:** la llamada HTTP a Cubo se ejecuta estrictamente después del `commit` de la transacción local.
- **Protección de credenciales de invitado:** `guestOrderAccessToken` se entrega únicamente en la respuesta inicial de creación y **nunca** se persiste en `checkout_idempotencies.response`.
- **Incertidumbre (`UNCERTAIN`):** ante timeout o error de red entre la respuesta de Cubo y la persistencia local, el `PaymentAttempt` pasa a `UNCERTAIN` y se bloquea cualquier reemisión automática hasta conciliación/consulta previa.

## 4. Dependencia Contractual Externa (Cubo Pago)

> **Nota contractual:** La garantía de idempotencia del lado del proveedor en `POST /api/v1/links/one-use` depende de la validación contractual del encabezado `x-idempotency-key` (enviado con el UUID estable `attemptId`) en los ambientes Sandbox y Producción de Cubo Pago.
