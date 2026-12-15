# BE-CUBO-28: Validación en Sandbox, Riesgos Operativos y Compuerta de Salida (`Release Gate`)

> **ESTADO ACTUAL DEL RELEASE GATE:** **`BLOCKED` (Salida a Producción Bloqueada)**  
> **Motivo:** Ejecución diagnóstica de `scripts/verify-cubo-sandbox.ts` reportó `SANDBOX_CREDENTIALS_NOT_CONFIGURED` (`hasBaseUrl: false`, `hasApiKey: false`, `hasReturnUrl: false`). Ninguna garantía crítica cuenta aún con evidencia en vivo contra Sandbox de Cubo Pago.

---

## 1. Matriz de 20 Puntos de Control — Validación Sandbox y Riesgos

### A. Gobernanza y Entorno (Puntos 1–7)
| # | Punto de Control | Estado | Evidencia / Guarda en Código |
|---|---|---|---|
| 1 | Disponibilidad de entorno Sandbox confirmada con Cubo | **BLOCKED** | Pendiente de confirmación oficial y credenciales de Sandbox |
| 2 | Solicitud y carga de credenciales en `.env` local (no rastreado) por responsable COCOA | **BLOCKED** | `scripts/verify-cubo-sandbox.ts` -> `SANDBOX_CREDENTIALS_NOT_CONFIGURED` |
| 3 | Uso exclusivo de medios/tarjetas de prueba autorizadas (sin tarjetas reales) | **BLOCKED** | Pendiente de ejecución en vivo en Sandbox |
| 4 | Verificación de host base Sandbox (`CUBO_BASE_URL` / `CUBO_API_URL`) | **BLOCKED** | `validateCuboApiUrl` + `isAuthorizedSandboxHost` bloquea `api.cubopago.com` |
| 5 | Validación del endpoint `POST /api/v1/links/one-use` | **BLOCKED** | Cubierto en mocks (`cubo.service.spec.ts`); pendiente Sandbox real |
| 6 | Validación de URL de checkout devuelta (`cuboRedirectUri`) en dominio Cubo | **BLOCKED** | `parseAndValidateCuboPaymentResponse` bloquea dominios externos |
| 7 | Validación de dominio real de retorno (`CUBO_RETURN_URL` / `CUBO_ALLOWED_HOSTS`) | **BLOCKED** | `validateCuboReturnUrl` exige HTTPS y allowlist |

### B. Validación Funcional de Checkout (Puntos 8–12)
| # | Punto de Control | Estado | Evidencia / Guarda en Código |
|---|---|---|---|
| 8 | Creación de orden sintética sin clientes reales (`cliente.prueba@cocoa.local`) | **BLOCKED** | Implementado en `scripts/verify-cubo-sandbox.ts` |
| 9 | Precarga de contacto ficticio y detalle de ítems en link Cubo | **BLOCKED** | Cubierto en `cubo-payment-payload.builder.spec.ts` |
| 10 | Coincidencia exacta de importe en centavos (`USD`, sin error binario) | **BLOCKED** | Cubierto en `cubo.service.spec.ts` (BE-CUBO-26) |
| 11 | Flujo `SUCCEEDED` con medio de prueba oficial en Sandbox | **BLOCKED** | Cubierto con mock en `cubo-checkout-webhooks.e2e-spec.ts` |
| 12 | Flujo `REJECTED` con medio de prueba oficial en Sandbox | **BLOCKED** | Cubierto con mock en `cubo-checkout-webhooks.e2e-spec.ts` |

### C. Contratos Críticos a Confirmar con Evidencia Real (Puntos 13–20)
| # | Garantía Crítica | Estado | Guarda Defensiva Activa en Código |
|---|---|---|---|
| 13 | **Estructura exacta de respuesta de creación de enlace** | **BLOCKED** | `parseAndValidateCuboPaymentResponse` exige `paymentIntentToken`, `amount`, `currency.iso === 'USD'`, `cuboRedirectUri` HTTPS |
| 14 | **Correspondencia exacta `webhook.identifier === paymentIntentToken`** | **BLOCKED** | `CuboWebhookVerificationService` correlaciona exclusivamente por `paymentIntentToken` (nunca `metadata.orderId`) |
| 15 | **Consulta autoritativa (`GET`) y presencia/formato de `currency.iso` y `amount`** | **BLOCKED** | `CuboTransactionNormalizer` rechaza aprobación si falla contrato o monto/moneda |
| 16 | **Política oficial de firma/autenticación de webhook** | **BLOCKED** | `CUBO_WEBHOOK_VERIFIER` opcional + consulta autoritativa obligatoria con `X-API-KEY` |
| 17 | **Política de reintentos y códigos de acuse HTTP (`2xx` vs `4xx`/`5xx`/`429`)** | **BLOCKED** | `CuboWebhookController` responde `200` tras persistir y `429` + `Retry-After` ante exceso |
| 18 | **Semántica exacta y zona horaria de `startingDate` y `endingDate`** | **BLOCKED** | Conservados como metadatos opacos sin expiración propia derivada |
| 19 | **Expiración real, cancelación/invalidación y garantía `one-use`** | **BLOCKED** | Cancelación bloqueada (`CUBO_CANCELLATION_BLOCKED_ACTIVE_LINK`) mientras exista link `ACTIVE` o `UNCERTAIN` |
| 20 | **Comportamiento real ante timeout/red (`x-idempotency-key` y no doble cobro)** | **BLOCKED** | Cero reintentos automáticos en `POST`; intento pasa a `UNCERTAIN` y bloquea reemisión |

---

## 2. Regla de Compuerta de Salida (`RELEASE GATE`)
El despliegue a producción permanece **`BLOCKED`** hasta que:
1. Un responsable autorizado cargue credenciales de **Sandbox** en `.env` local (no rastreado en git) y ejecute `pnpm exec ts-node -r tsconfig-paths/register scripts/verify-cubo-sandbox.ts`.
2. Se adjunte evidencia sanitizada (`***REDACTED***`) para los 8 contratos críticos (puntos 13–20), especialmente: correlación `identifier <-> paymentIntentToken`, unicidad de cobro (`one-use`), autenticación de webhook, expiración/cancelación y comportamiento ante timeout.
3. Se apruebe explícitamente la transición de `BLOCKED` a `APPROVED` por Ingeniería y Seguridad.
