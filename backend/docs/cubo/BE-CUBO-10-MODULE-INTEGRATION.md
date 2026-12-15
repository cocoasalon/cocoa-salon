# BE-CUBO-10 · Integración Modular y Base de Pruebas del Proveedor Cubo

## 1. Diagrama de Dependencias (Sin Ciclos ni Acoplamiento POS)

```mermaid
flowchart LR
  OM["OrdersModule"] --> PM["PaymentsModule"]
  PM --> CM["CuboModule"]
  OM -- "registra OrderPaymentCompletionHandler" --> PCD["PaymentCompletionDispatcher (PAYMENT_COMPLETION_PORT)"]
  PM -. "expone puerto desacoplado" .- PCD
  SM["SalesModule (POS Físico)"] x-- "100% Aislado" --x PM
```

- **Acyclic DAG:** `OrdersModule -> PaymentsModule -> CuboModule` (sin `forwardRef` entre órdenes y pagos).
- **Desacoplamiento:** `PaymentsModule` expone `PAYMENT_COMPLETION_PORT` (`PaymentCompletionDispatcher`) y `OrdersModule` registra `OrderPaymentCompletionHandler` en `onModuleInit()`.
- **Encapsulación en `CuboModule`:** Exporta únicamente la interfaz pública (`CUBO_PAYMENT_PROVIDER`, `CuboService`, `CuboPaymentPayloadBuilder`, `CuboTransactionNormalizer`, `CuboProviderService`, `CLOCK_PORT`), ocultando el transporte interno `CUBO_HTTP_CLIENT` (`FetchCuboHttpClient`).

## 2. Base de Pruebas Reutilizable (`src/module/payments/providers/cubo/__testing__/`)

| Archivo | Propósito |
|---|---|
| `cocoa-order.factory.ts` | Factory tipada para órdenes COCOA (`USD`, ítems publicados, contacto `+503`) y sus `Payment`/`PaymentAttempt`. |
| `mock-cubo-http-client.ts` | Mock determinista de `CuboHttpClient` con cola de respuestas, errores y simulación de timeout `AbortController`. |
| `mock-clock.ts` | Reloj inyectable (`CLOCK_PORT`, `SystemClock`, `MockClock`) para pruebas deterministas de timestamps UTC. |
| `cubo-provider.fixtures.ts` | Fixtures sanitizados de links, consultas (`SUCCEEDED`, `REJECTED`, `PENDING`, `404`) y webhooks sin PII real. |

## 3. Puntos de Contrato Cubo Pendientes de Confirmación en Sandbox

1. Endpoint y campos exactos de consulta por `paymentIntentToken` vs `referenceId` en Sandbox.
2. Algoritmo, header y secreto exacto de verificación de firma HMAC de webhooks Cubo.
3. Estructura exacta de respuesta 3DS en dos pasos y ventana de anulación (void) vs reembolso (`refund`).
4. Disponibilidad de URL/ticket oficial externo (`OFFICIAL`) para `PaymentReceipt` en Sandbox.
