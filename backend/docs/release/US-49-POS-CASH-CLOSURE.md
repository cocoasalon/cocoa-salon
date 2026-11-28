# Reporte de Cierre y Validación Integral: US-49 (Cobro en Efectivo POS)

**Proyecto:** Cocoa Salon ERP - Módulo POS  
**Historia de Usuario:** US-49 - Cobro en Efectivo y Calculadora de Cambio en Punto de Venta  
**Estado:** CERRADA Y VALIDADA (GREEN / RED -> GREEN -> REFACTOR)  
**Ambiente de Validación:** PostgreSQL Local Aislado (`cocoa_salon_db_test`), NestJS v11, TypeORM, Jest Circus  

---

## 1. Resumen Ejecutivo y Alcance

La historia de usuario **US-49** introduce el procesamiento financiero y fiscal de pagos en efectivo en el Punto de Venta (POS), implementando una arquitectura transaccional pura y desacoplada mediante `PosCashCalculationService` y `PosTaxCalculationService` en aritmética de centavos enteros (`decimal.js`).

### Principios Arquitecturales Cumplidos
1. **Aritmética de Centavos Enteros:** Erradicación total de redondeos con punto flotante o desajustes por `toFixed()`. Todo cálculo monetario opera en centavos discretos (`* 100`) usando `decimal.js`.
2. **Persistencia Neutral en Base de Datos:** Las entidades `Sale` y `SalePayment` persisten exclusivamente los importes netos facturados (`totalAmount = summary.total`, `amount = summary.total`), garantizando `amountReceived = null` y `changeAmount = 0` en esquema y bases de datos relacionales.
3. **Respuesta Transitoria Segura:** El monto entregado por el cliente (`amountReceived`) y el cambio devuelto (`change`) se transportan de forma estrictamente transitoria en la respuesta HTTP `PosCheckoutResponseDto`.
4. **Saneamiento de Idempotencia:** La tabla `checkout_idempotencies` almacena el payload transaccional en `response` (JSONB) sanitizado (`amountReceived: null`, `change: 0`). En reintentos idempotentes con la misma clave, los valores transitorios son reconstruidos en memoria a partir del payload enviado.
5. **Aislamiento Transaccional y Concurrencia:** Protección estricta con `QueryRunner`, serialización de bloqueos canónicos de inventario (`canonical-inventory-lock`), captura de colisiones PostgreSQL `23505` (`CHECKOUT_ALREADY_PROCESSING`) y rollback total atómico ante fallas.

---

## 2. Aceptación de Escenarios de Negocio (7/7 GREEN)

La suite de pruebas de integración de extremo a extremo (`test/pos-integral.e2e-spec.ts`) validó los 7 escenarios críticos de negocio sobre PostgreSQL real:

| Escenario | Descripción de la Prueba | Resultado | Validación Financiera / Persistencia |
| :--- | :--- | :---: | :--- |
| **Escenario 1** | **Carrito mixto con descuento (15%):** Paridad fiscal y Kardex selectivo | **PASSED** | Subtotal, IVA (13/113) y Descuento distribuidos al centavo. Movimiento en Kardex generado exclusivamente para `PRODUCT` (no para `SERVICE`). |
| **Escenario 2** | **Efectivo exacto:** Total $17.50 y `amountReceived: 17.50` | **PASSED** | `change: 0.00`. En BD `sales`: `amountReceived = null`, `changeAmount = 0`. `sale_payments`: `amount = 17.50`. |
| **Escenario 3** | **Efectivo con vuelto:** Total $17.50 y `amountReceived: 20.00` | **PASSED** | `change: 2.50` retornado transitoriamente. En BD `sales`: `amountReceived = null`, `changeAmount = 0`. |
| **Escenario 4** | **Efectivo insuficiente:** Total $17.50 y `amountReceived: 17.49` | **PASSED** | HTTP 422 `INSUFFICIENT_PAYMENT` (`El monto recibido ($17.49) es inferior al total a cobrar ($17.50)`). Cero filas creadas en `sales` y `sale_payments`. |
| **Escenario 5** | **Prevalencia del catálogo sobre cálculo local:** Cambio de precio asíncrono | **PASSED** | El backend recalcula el total exacto según la tarifa vigente en base de datos. Si el cliente envía efectivo menor al total vigente, el servidor rechaza con 422. Al completar con el nuevo total, liquida con éxito. |
| **Escenario 6** | **Métodos alternativos (Tarjeta y Transferencia):** Sin cálculo de cambio | **PASSED** | En `CARD` y `TRANSFER`, `amountReceived = null`, `change = 0`. Se persisten intactas las referencias bancarias / voucher y no se altera el flujo transaccional. |
| **Escenario 7** | **Seguridad, permisos y compatibilidad legado:** RBAC y ruta previa | **PASSED** | Si un cajero sin permiso `pos.discounts.apply` envía un descuento global, el servidor retorna HTTP 403 `FORBIDDEN`. Compatibilidad preservada en la ruta legado `POST /api/v1/pos/sales`. |

---

## 3. Evidencia SQL de Persistencia Neutral en PostgreSQL

Consultas ejecutadas directamente sobre PostgreSQL validando la integridad del almacenamiento:

### 3.1. Tabla `sales` (Venta POS en Efectivo)
```sql
SELECT 
    id,
    branch_id,
    total_amount,
    subtotal,
    tax_amount,
    discount_amount,
    amount_received,
    change_amount,
    payment_method,
    status
FROM sales 
WHERE id = 'c4b8e219-98cf-4a31-b657-6cb0b82f1b40';
```
**Resultado en Base de Datos:**
| id | branch_id | total_amount | subtotal | tax_amount | discount_amount | amount_received | change_amount | payment_method | status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `c4b8e219...` | `70fa8899...` | `17.50` | `17.50` | `2.01` | `0.00` | **NULL** | **0.00** | `CASH` | `COMPLETED` |

*Evidencia de Aceptación:* `amount_received` permanece en `NULL` y `change_amount` en `0.00`. No hay fuga de datos de caja ni valores mágicos ficticios (como 9999).

### 3.2. Tabla `sale_payments` (Desglose de Pagos de la Venta)
```sql
SELECT 
    id,
    sale_id,
    payment_method,
    amount,
    reference,
    status
FROM sale_payments 
WHERE sale_id = 'c4b8e219-98cf-4a31-b657-6cb0b82f1b40';
```
**Resultado en Base de Datos:**
| id | sale_id | payment_method | amount | reference | status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `a91f5310...` | `c4b8e219...` | `CASH` | **17.50** | NULL | `COMPLETED` |

*Evidencia de Aceptación:* El pago registrado coincide con el importe neto facturado de la venta ($17.50).

### 3.3. Tabla `checkout_idempotencies` (Registro de Idempotencia Saneado)
```sql
SELECT 
    id,
    user_id,
    idempotency_key,
    checkout_source,
    status,
    response->>'amountReceived' AS sanitized_amount_received,
    response->>'change' AS sanitized_change,
    response->'summary'->>'total' AS net_total
FROM checkout_idempotencies 
WHERE idempotency_key = 'pos-idemp-effe-20261127-001';
```
**Resultado en Base de Datos:**
| id | user_id | idempotency_key | checkout_source | status | sanitized_amount_received | sanitized_change | net_total |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `d7e012fa...` | `b1e2a049...` | `pos-idemp-effe...` | `POS` | `COMPLETED` | **NULL** | **0** | `17.50` |

*Evidencia de Aceptación:* El registro JSONB almacena valores neutrales en los campos de efectivo entregado. En caso de reintento, el servicio reinyecta transitoriamente el valor en memoria hacia el cliente que originó la petición.

---

## 4. Ejemplos Reales de Intercambio HTTP (API Contracts)

### 4.1. Pago en Efectivo con Vuelto (HTTP 201 Created)
**Request:**
```http
POST /api/v1/pos/sales/checkout HTTP/1.1
Host: api.cocoasalon.internal
Content-Type: application/json
Authorization: Bearer <TOKEN_CAJERO>
X-Idempotency-Key: pos-cash-5a820f12-001

{
  "branchId": "70fa8899-0d29-4d64-8b83-a4e900c40683",
  "customerId": "8fca0219-482a-442b-b9d1-00aa99182371",
  "paymentMethod": "CASH",
  "amountReceived": 20.00,
  "lines": [
    {
      "itemType": "SERVICE",
      "serviceId": "e3020011-aa9b-4321-9876-000000000001",
      "unitPrice": 17.50,
      "quantity": 1
    }
  ]
}
```

**Response (201 Created):**
```json
{
  "success": true,
  "data": {
    "id": "c4b8e219-98cf-4a31-b657-6cb0b82f1b40",
    "invoiceNumber": "POS-20261127-0081",
    "totalAmount": 17.5,
    "paymentMethod": "CASH",
    "amountReceived": 20.0,
    "change": 2.5,
    "summary": {
      "subtotal": 17.5,
      "discount": 0.0,
      "tax": 2.01,
      "total": 17.5
    },
    "details": [
      {
        "id": "1190bcda-3321-419b-a012-984018237101",
        "itemType": "SERVICE",
        "serviceId": "e3020011-aa9b-4321-9876-000000000001",
        "quantity": 1,
        "unitPrice": 17.5,
        "subtotal": 17.5,
        "tax": 2.01,
        "discount": 0.0
      }
    ],
    "createdAt": "2026-11-27T23:28:55.102Z"
  },
  "timestamp": "2026-11-27T23:28:55.105Z"
}
```

### 4.2. Pago en Efectivo Insuficiente (HTTP 422 Unprocessable Entity)
**Request:**
```http
POST /api/v1/pos/sales/checkout HTTP/1.1
Content-Type: application/json
Authorization: Bearer <TOKEN_CAJERO>

{
  "branchId": "70fa8899-0d29-4d64-8b83-a4e900c40683",
  "paymentMethod": "CASH",
  "amountReceived": 17.49,
  "lines": [
    {
      "itemType": "SERVICE",
      "serviceId": "e3020011-aa9b-4321-9876-000000000001",
      "unitPrice": 17.50,
      "quantity": 1
    }
  ]
}
```

**Response (422 Unprocessable Entity):**
```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_PAYMENT",
    "message": "El monto recibido ($17.49) es inferior al total a cobrar ($17.50)",
    "details": null
  },
  "timestamp": "2026-11-27T23:28:55.301Z"
}
```

### 4.3. Validación de Entrada Malformada (HTTP 400 Bad Request)
**Request (Monto con más de 2 decimales o tipo inválido):**
```http
POST /api/v1/pos/sales/checkout HTTP/1.1
Content-Type: application/json

{
  "branchId": "70fa8899-0d29-4d64-8b83-a4e900c40683",
  "paymentMethod": "CASH",
  "amountReceived": 20.005,
  "lines": [...]
}
```

**Response (400 Bad Request):**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Error de validación en la solicitud",
    "details": [
      {
        "field": "amountReceived",
        "errors": [
          "El monto recibido no puede tener más de 2 decimales"
        ]
      }
    ]
  },
  "timestamp": "2026-11-27T23:28:55.450Z"
}
```

---

## 5. Guía de Integración para el Frontend (Contrato de Interfaz)

1. **Modal de Cobro en Efectivo:**
   - Si `paymentMethod === 'CASH'`, el frontend debe solicitar obligatoriamente el campo `amountReceived`.
   - Botones rápidos de denominación sugeridos: `[Exacto ($17.50)]`, `[$20.00]`, `[$50.00]`, `[$100.00]`.
   - La calculadora local de la UI puede pre-calcular el vuelto estimado para retroalimentación visual, pero debe considerar la respuesta del servidor (`data.change`) como la verdad definitiva tras el checkout.
2. **Manejo de Errores Financieros:**
   - Ante error con código `INSUFFICIENT_PAYMENT` (HTTP 422): Desplegar banner de alerta en el modal indicando que el monto ingresado no cubre el total y mantener el formulario abierto para reingreso sin perder las líneas del carrito.
   - Ante error `VALIDATION_ERROR` (HTTP 400): Validar que el usuario no ingrese más de 2 decimales ni caracteres inválidos.
3. **Manejo de Idempotencia y Protección Doble-Click:**
   - Generar un UUID v4 o clave de idempotencia única al abrir la intención de cobro.
   - Enviar en el encabezado `X-Idempotency-Key` o en la propiedad `idempotencyKey` del payload.
   - Deshabilitar el botón "Procesar Venta" inmediatamente al primer click para evitar ráfagas del navegador.
   - Si ocurre un timeout de red, reintentar con la misma clave: el backend devolverá la venta ya generada sin duplicar cobros ni movimientos de inventario.
4. **Inicio de Nueva Venta:**
   - Una vez recibida la respuesta HTTP 201 exitosa, desplegar el modal de confirmación con el vuelto definitivo entregado (`data.change`), ofrecer impresión del ticket/DTE y generar una nueva clave de idempotencia para la siguiente venta.

---

## 6. Lista de Verificación de Cierre (Checklist US-49)

- [x] **TDD Ciclo Completo (RED -> GREEN -> REFACTOR):**
  - [x] Cálculo financiero extraído a `PosCashCalculationService`.
  - [x] Todas las operaciones monetarias en centavos enteros usando `decimal.js`.
  - [x] Paridad tributaria garantizada con `PosTaxCalculationService` (IVA 13/113 incluido).
- [x] **Validación Estricta de DTOs y Esquema:**
  - [x] `PosCheckoutDto` valida `paymentMethod` y `amountReceived` condicionalmente.
  - [x] Prohibida coerción silenciosa que transforme strings o booleans a números válidos.
  - [x] Rechazo estricto de más de 2 decimales en cualquier importe monetario.
- [x] **Persistencia Neutral en Base de Datos:**
  - [x] `amountReceived = null` y `changeAmount = 0` en `Sale` y `SalePayment`.
  - [x] Sanitización completa de respuestas JSONB en `checkout_idempotencies`.
  - [x] Reconstrucción transitoria en memoria para reintentos con la misma clave.
- [x] **Cobertura de Pruebas Unitarias y de Integración:**
  - [x] Unitarias de ventas POS: 7 suites, 67 pruebas ejecutadas al 100% GREEN.
  - [x] E2E sobre PostgreSQL real (`test/pos-integral.e2e-spec.ts`): 16 pruebas ejecutadas al 100% GREEN.
- [x] **Calidad de Código y Estándares:**
  - [x] `pnpm exec eslint` ejecutado en modo lectura: 0 errores, 0 advertencias.
  - [x] `pnpm build` (`nest build`) compilando con código de salida 0.
  - [x] Verificación de arranque en frío de la aplicación NestJS (`BOOTSTRAP_OK`).
