# Runbook: Protocolo de Idempotencia y Recuperación de Red en Checkout POS

## 1. Propósito y Alcance
Este documento define el contrato operativo y de integración para clientes Frontend (SPA/PWA del Punto de Venta) y servicios backend ante la ejecución de cobros y checkout en el endpoint:
`POST /api/v1/pos/sales/checkout`

---

## 2. Contrato de Encabezados de Idempotencia

| Encabezado | Tipo | Formato | Obligatoriedad | Descripción |
|---|---|---|---|---|
| `Idempotency-Key` | String | `UUIDv4` canónico | Recomendado en checkout | Clave única generada por intento lógico de venta. |
| `X-Idempotency-Key` | String | `UUIDv4` canónico | Opcional (Alias) | Alias alternativo soportado por retrocompatibilidad. |

### Reglas de Validación de Encabezados
1. **Unicidad y Coherencia:** Si el cliente envía simultáneamente `Idempotency-Key` y `X-Idempotency-Key`, ambos valores deben coincidir exactamente. Valores contradictorios son rechazados con `400 Bad Request` (`code: INVALID_IDEMPOTENCY_HEADERS`).
2. **Formato Estricto:** La clave debe ser un `UUIDv4` RFC 4122 válido (`/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i`). Cadenas malformadas son rechazadas con `400 Bad Request` (`code: INVALID_IDEMPOTENCY_KEY`) antes de interactuar con la base de datos.

---

## 3. Huella Digital Determinista (`requestHash`)
El backend genera un hash determinista SHA-256 en hexadecimal sobre el DTO validado y el contexto de autenticación:
- `actorId`: Identificador del usuario/cajero autenticado (`userId`).
- `branchId`: Identificador de la sucursal.
- `customerId`: Identificador del cliente (o `null`).
- `paymentMethod`: Método de pago (`CASH`, `CARD`, `TRANSFER`).
- `amountReceived`: Monto entregado por el cliente (solo para hash, **nunca persistido en claro en DB**).
- `discountPercentage`: Porcentaje de descuento aplicado.
- `dteType`: Tipo de Documento Tributario Electrónico.
- `items`: Arreglo canónico ordenado por identificadores de producto, variante y servicio.

---

## 4. Comportamiento y Ciclo de Vida (Ventana de 24 Horas)

```
[Frontend]                              [Backend / PostgreSQL]
    |                                              |
    |-- POST /checkout (Key: K, Hash: H1) -------->|
    |                                              |-- Tx: INSERT (Key: K, PROCESSING, TTL 24h)
    |                                              |-- Locks, Stock, Sale, SalePayment
    |                                              |-- UPDATE (Key: K, COMPLETED, response sanitized)
    |<-- 201 Created (Venta generada) -------------|-- COMMIT
    |                                              |
    |-- Reintento (Key: K, Hash: H1) ------------->|
    |                                              |-- Lookup en cache: COMPLETED dentro de 24h
    |                                              |-- Reconstrucción en memoria (efectivo/vuelto)
    |<-- 200/201 (Misma venta, 0 mutaciones) ------|-- (Sin tx ni alteración de Kardex)
    |                                              |
    |-- Reintento Modificado (Key: K, Hash: H2) -->|
    |                                              |-- Lookup: requestHash divergente
    |<-- 409 Conflict (IDEMPOTENCY_CONFLICT) ------|
    |                                              |
    |-- Solicitud Concurrente (Key: K, H1) ------->|
    |                                              |-- Captura 23505 (En proceso)
    |<-- 409 Conflict (CHECKOUT_ALREADY_PROCESSING)|
```

### Respuestas de Idempotencia y Códigos de Error

| Escenario | Código HTTP | Código Error | Acción Requerida en Frontend |
|---|---|---|---|
| **Primera ejecución exitosa** | `201 Created` | - | Mostrar recibo y finalizar transacción. |
| **Reintento idéntico (Replay)** | `200/201` | - | Retorna la venta original sin recalcular stock ni duplicar cobros. Reconstruye `amountReceived` y `change` en memoria. |
| **Payload modificado con misma Key** | `409 Conflict` | `IDEMPOTENCY_CONFLICT` | **Prohibido:** No reusar claves para ventas distintas. Generar un nuevo UUIDv4 para una venta diferente. |
| **Solicitud concurrente en proceso** | `409 Conflict` | `CHECKOUT_ALREADY_PROCESSING` | Reintentar con retroceso exponencial (*exponential backoff* de 1 a 3 segundos) conservando la misma clave. |
| **Fallo interno o rollback** | `4xx / 5xx` | Variable | La transacción se revierte por completo sin dejar registros `PROCESSING` huérfanos. Se puede reintentar con la misma clave. |

---

## 5. Protocolo de Recuperación ante Pérdida de Red o Timeout

1. **Conservación de Clave:** Ante un fallo de red, corte de conexión o `HTTP 504 Gateway Timeout`, el Frontend **DEBE conservar exactamente la misma `Idempotency-Key`** y reenviar la misma solicitud.
2. **Reintento Seguro:** Al recibir el reintento idéntico, el backend detectará el estado `COMPLETED` y responderá inmediatamente con la venta ya creada, garantizando:
   - Cero duplicación de inventario (`InventoryMovement.OUT`).
   - Cero duplicación de cobro (`Sale` y `SalePayment`).
   - Saneamiento de datos fiscales y montos en efectivo.
3. **Expiración de Clave (> 24 horas):**
   - Transcurridas 24 horas, la clave de idempotencia expira y el registro se purga.
   - **Regla Crítica:** Ante fallos pendientes tras 24 horas, el Frontend **NO debe asumir ausencia de venta**. Debe consultar el historial de ventas del cajero/sucursal (`GET /api/v1/pos/sales`) o conciliar el arqueo de caja antes de intentar generar una nueva venta.
