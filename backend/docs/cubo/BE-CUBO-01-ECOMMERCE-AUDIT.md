# BE-CUBO-01 · Auditoría Técnica E-commerce Previa a Integración con Cubo Pago API

> **Alcance:** Auditoría de solo lectura sobre el backend NestJS + TypeORM (`src/`, `test/`, `src/database/migrations/`). **Exclusión estricta:** el módulo físico POS (`src/module/sales/`) queda 100% fuera de la integración con Cubo Pago.

---

## 1. Arquitectura de Módulos y Rutas (`OrdersModule` y `PaymentsModule`)

### 1.1 Módulos, Dependencias e Integración Cruzada

| Módulo | Archivo | Imports | Controllers | Providers / Exports clave |
|---|---|---|---|---|
| `OrdersModule` | `src/module/orders/orders.module.ts` (`L46-107`) | `forwardRef(() => CustomersModule)`, `forwardRef(() => InventoryModule)`, `NotificationsModule`, `LegalModule`, `TypeOrmModule.forFeature([Order, OrderItem, OrderDelivery, GuestCustomer, OrderStatusHistory, Customer, CustomerAddress, Branch, Product, CheckoutIdempotency, Inventory, InventoryReservation, InventoryMovement, ProductVariantConfig, OrderOutbox, User, InventoryDetail])` | `OrdersController`, `EcommerceCheckoutController`, `AdminOrdersController`, `CustomerOrdersController` | `OrdersService`, `CustomerOrdersService`, `OrderEventsPublisherService`, `OrderStatusNotificationListener`, `OrderStatusAuthGuard`, `OrderStateMachineService`, `OrderCancellationCoordinatorService`, `OrderStatusHistorySubscriber`, `OrderOutboxService`, `OrderPricingService`, `OrderInventoryCoordinatorService`, `OrderStateTransitionService` |
| `PaymentsModule` | `src/module/payments/payments.module.ts` (`L9-15`) | `TypeOrmModule.forFeature([Payment, Order])`, `AuthModule` | `PaymentsController` | `PaymentsService` (exportado) |

> **Observación arquitectónica:** `OrdersModule` no importa `PaymentsModule` actualmente (`orders.service.ts` instancia y persiste la entidad `Payment` directamente mediante el `EntityManager` transaccional en `L1707-1720`). Al integrar Cubo Pago, deberá definirse si `OrdersModule` importará `PaymentsModule` (o un `CuboGatewayService` desacoplado) evitando dependencias circulares.

### 1.2 Inventario de Rutas de Checkout y Creación de Órdenes

| Endpoint | Controller / Línea | Guards | Headers | DTO | Responsabilidad |
|---|---|---|---|---|---|
| `POST /api/v1/orders/checkout` | `orders.controller.ts` (`L35-105`) | `OptionalCustomerJwtAuthGuard` | `Idempotency-Key` (UUID v4 obligatorio), `X-Cart-Token` (opcional invitados) | `CheckoutDto` | Checkout definitivo atómico e idempotente (`CART` o `BUY_NOW`), para clientes autenticados o invitados. Crea `Order`, `OrderItem`, `OrderDelivery`, `Payment`, reservas/movimientos de inventario y vacía `CartItem` si aplica. |
| `POST /api/v1/ecommerce/checkout/preview` | `ecommerce-checkout.controller.ts` (`L20-77`) | `OptionalCustomerJwtAuthGuard` | `x-cart-token` (opcional invitados) | `CheckoutDto` | Previsualización sin efectos secundarios ni escritura en BD: calcula `subtotal`, `discountTotal`, `shippingTotal`, `total` (strings decimales con 2 posiciones) y `freeShippingApplied`. |
| `POST /api/v1/orders` | `orders.controller.ts` (`L107-133`) | `OptionalCustomerJwtAuthGuard` | — | `CreateOrderDto` | **Deprecado** (`@ApiOperation({ deprecated: true })`): creación administrativa/histórica con precios derivados internamente y protección contra `customerId` ajeno (`FORBIDDEN_CUSTOMER_MISMATCH`). |

### 1.3 Discriminación `CheckoutSource.CART` vs `CheckoutSource.BUY_NOW` (`src/module/orders/dto/checkout.dto.ts`)

- `source` (`L210-216`): `@IsEnum(CheckoutSource)` (`CART` | `BUY_NOW`).
- `items` (`L218-230`): `@ValidateIf((o) => o.source === CheckoutSource.BUY_NOW)` + `@IsArray()` + `@ArrayNotEmpty()`. En `CART` se leen los ítems persistidos del carrito del usuario o invitado (`X-Cart-Token`); en `BUY_NOW` se validan los `CheckoutItemDto` (`variantId`, `quantity`, `productId?`, `sku?`, `priceAtAdded?`) sin tocar el carrito.
- `saveAddress` (`L268-277`): `@ValidateIf((o) => o.source === CheckoutSource.CART)` (solo aplica en flujo carrito para usuario autenticado con `HOME_DELIVERY`).
- `card` (`L256-266`): `@ValidateIf((o) => o.paymentMethod === PaymentMethod.CARD)` con `CheckoutCardDto`.
- `contact.phone` (`L84-91`): normalizado vía `validateAndNormalizeSalvadoranPhone` a `+503XXXXXXXX`.
- `legalAcceptances` (`L279-288`): requerido para compradores invitados.

---

## 2. Enums, Entidades y Flujo Actual de Pago (`PaymentMethod` vs `PosPaymentMethod`)

### 2.1 Frontera E-commerce vs POS (Exclusión Total del Módulo POS)

| Dominio | Módulo | Entidades | Enum Método de Pago | Valores |
|---|---|---|---|---|
| **E-commerce (ALCANCE CUBO)** | `OrdersModule` / `PaymentsModule` | `Order`, `OrderItem`, `OrderDelivery`, `Payment` (`payments`) | `PaymentMethod` (`src/module/payments/enums/payment-method.enum.ts`) | `CARD`, `PAY_AT_STORE` |
| **POS Físico (EXCLUIDO 100%)** | `SalesModule` (`src/module/sales/sales.module.ts`) | `Sale`, `SaleDetail`, `SalePayment` (`sale_payments`) | `PosPaymentMethod` (`sale.entity.ts`, `sale-payment.entity.ts`, `pos-checkout.dto.ts`) | `CASH`, etc. (ventas de caja física en `PosSalesController`) |

### 2.2 Apariciones de `PaymentMethod.CARD` y `PaymentMethod.PAY_AT_STORE` en `src/`

- `src/module/orders/dto/checkout.dto.ts` (`L251`, `L262`): validación condicional de `card` cuando `paymentMethod === PaymentMethod.CARD`.
- `src/module/orders/orders.service.ts`:
  - `L704`, `L1057`, `L2719`: reglas de envío/retiro y cálculo de `paymentDeadline` (72h) para `PAY_AT_STORE`.
  - `L1540`: en `PAY_AT_STORE` crea `InventoryReservation` atómica; en `CARD` consume stock inmediatamente.
  - `L1687-1704`: evaluación simulada de `CARD` (`card?.simulateSuccess === false`) y asignación de `initialPaymentStatus`.
  - `L4371-4372`: restitución de stock en cancelación según `PaymentMethod.CARD` vs `PAY_AT_STORE`.
- `src/module/orders/services/order-pricing.service.ts` (`L125`): regla de elegibilidad/precios para `PAY_AT_STORE`.
- `src/module/orders/services/order-cancellation-coordinator.service.ts` (`L151-153`): detección de `PAY_AT_STORE` para liberar reservas.
- `src/module/payments/dto/create-payment.dto.ts` (`L16`): ejemplo `PaymentMethod.CARD`.

### 2.3 Flujo Actual de Aprobación Simulada, `Payment`, `approvedAt`, `totalAmount` y Moneda

1. **Aprobación simulada en Checkout (`src/module/orders/orders.service.ts`, `L1686-1720`):**
   - Si `paymentMethod === PaymentMethod.CARD` y `card?.simulateSuccess === false`, lanza `BadRequestException` con `error.code = 'PAYMENT_FAILED'` (`L1687-1699`), provocando `ROLLBACK` de toda la transacción.
   - Si no falla, `initialPaymentStatus` se asigna directamente a `PaymentStatus.APPROVED` para `CARD` (o `PaymentStatus.PENDING` para `PAY_AT_STORE`).
   - Se crea la entidad `Payment` (`L1707-1720`) con `amount: savedOrder.totalAmount`, `status: initialPaymentStatus`, `cardLastFour`, `cardBrand`, `externalReference: checkoutCorrelationId`, `approvedAt: new Date()` (solo si `APPROVED`) y `responseCode: '200'` (o `'PENDING'`).
2. **Montos y Moneda (`src/module/payments/entities/payment.entity.ts`, `L50-67`):**
   - `Payment.amount` es `decimal(12, 2)` leído como `string` con 2 decimales (`Number(value).toFixed(2)`).
   - `Payment.currency` tiene default `'USD'`.
   - **Requerimiento Cubo:** Cubo exige montos enteros en **centavos** (`Math.round(Number(amount) * 100)` o cálculo exacto con `Decimal.mul(100).toNumber()` sin errores de punto flotante).
3. **Procesamiento de Tarjeta en `PaymentsService` (`src/module/payments/payments.service.ts`, `L77-114`):**
   - `processCardPayment(paymentId, dto)` valida `payment.status === PaymentStatus.PENDING` y aprueba si `dto.responseCode ? dto.responseCode === '00' : true` (`markAsApprovedInternal` / `markAsFailedInternal`).

---

## 3. Inventario, Vencimientos, Carrito y Métricas

### 3.1 Ciclo de Vida de `InventoryReservation`

- **Entidad:** `src/module/inventory/entities/inventory-reservation.entity.ts` (`L17-121`). Índices compuestos por `(orderId, status)`, `(inventoryDetailId, status, expiresAt)`, `(branchId, productVariantId, status)`.
- **Configuración (`src/module/inventory/config/reservation.config.ts`, `L12-17`):**
  - `WEB_CHECKOUT_TTL_MINUTES`: `15` minutos (checkout en línea con tarjeta / pasarela externa — **clave para flujo 3DS en dos pasos con Cubo**).
  - `STORE_PICKUP_TTL_HOURS`: `72` horas (`3` días para `PAY_AT_STORE`).
  - `DEFAULT_BATCH_SIZE`: `100`, `CRON_INTERVAL_MS`: `60_000` ms.
- **Creación (`orders.service.ts`, `L1540-1583`):** en `PAY_AT_STORE` crea `InventoryReservation` dentro de la transacción de checkout; en `CARD` actual descuenta inventario directamente. Con Cubo 3DS en dos pasos, deberá evaluarse reservar por `15` min antes de redirigir/autenticar 3DS y consumir definitivamente al confirmar `APPROVED`.
- **Expiración automática (`src/module/inventory/services/inventory-expiration-scheduler.service.ts`, `L12-94`):**
  - En `onApplicationBootstrap` (omitido si `NODE_ENV === 'test'` o `DISABLE_EXPIRATION_SCHEDULER === 'true'`) inicia `setInterval` cada `EXPIRATION_CRON_INTERVAL_MS || 60_000` ms.
  - Invoca `InventoryAvailabilityService.expireAbandonedReservations()` por lotes usando `FOR UPDATE SKIP LOCKED` y libera el stock reservado.
- **Consumo / Liberación (`orders.service.ts`, `L3199-3372`, `L4116-4247`; `inventory-availability.service.ts`):** transiciona reservas a consumidas al confirmar pago/retiro o las libera en cancelación/expiración/cambio de sucursal.

### 3.2 Regla de Vencimiento de 72 Horas (`PAY_AT_STORE`)

- `src/module/orders/orders.service.ts` (`L1055-1059`):
  `paymentDeadline = paymentMethod === PaymentMethod.PAY_AT_STORE ? new Date(Date.now() + 3 * 24 * 60 * 60 * 1000) : null`.

### 3.3 Vaciado de Carrito (`Cart`) y Métricas de `Customer`

- **Vaciado de carrito (`orders.service.ts`, `L1748-1751`):**
  Solo cuando `source === CheckoutSource.CART` y existe `userCart`, ejecuta `tx.delete(CartItem, { cart: { id: userCart.id } })` dentro de la transacción exitosa de checkout (no en `BUY_NOW`, no en `preview`).
- **Métricas de `Customer` (`orders.service.ts`, `L1753-1769`):**
  Dentro de la misma transacción, si hay `customerId` y `!savedOrder.customerMetricsCountedAt`, marca `savedOrder.customerMetricsCountedAt = new Date()`, incrementa `customer.totalOrders += 1`, suma `Number(savedOrder.totalAmount)` a `customer.totalSpent` (`toFixed(2)`) y actualiza `customer.lastOrderAt`.

---

## 4. Operaciones Secundarias, Reembolsos, Eventos y Pruebas

### 4.1 Rutas Secundarias de Órdenes, Pagos y Conciliación

| Operación | Ruta | Controller / Servicio | Regla / Comportamiento |
|---|---|---|---|
| Cambio de sucursal de retiro | `PATCH /api/v1/orders/:id/pickup-branch` | `orders.controller.ts` (`L247-289`) / `orders.service.ts` (`changePickupBranch`) | Solo antes de empaque. Libera reservas en sucursal previa y adquiere nuevas bajo bloqueo pesimista (`pessimistic_write` sobre `Branch`). |
| Cambio de estado / cancelación | `PATCH /api/v1/orders/:id/status` | `orders.controller.ts` (`L181-223`, `OrderStatusAuthGuard`) / `orders.service.ts` | Valida máquina de estados (`OrderStateMachineService`), rol y sucursal; en cancelación (`OrderCancellationCoordinatorService`) restituye stock o libera reservas. |
| Cambio de estado admin | `PATCH /api/v1/admin/orders/:orderNumber/status` | `admin-orders.controller.ts` (`L127+`, `orders:update`) | Idempotente (mismo estado = No-Op); emite `order.status_changed`. |
| Órdenes del cliente | `GET /api/v1/customers/me/orders` y `/:orderNumber` | `customer-orders.controller.ts` (`L38-136`, `CustomerJwtAuthGuard`) | Lista paginada y detalle histórico anti-IDOR (`404 ORDER_NOT_FOUND`). |
| Estado compuesto | `GET /api/v1/orders/:id/composite-status` | `orders.controller.ts` (`L225-245`) | Expone estado físico de orden + estado financiero del pago/reembolso. |
| Crear pago / procesar tarjeta | `POST /api/v1/payments`, `POST /api/v1/payments/:id/process-card` | `payments.controller.ts` (`L37-96`, `sales:create`) | Crea `Payment` `PENDING` o procesa tarjeta (`responseCode === '00'`). |
| Reembolso y conciliación | `POST /api/v1/payments/:id/refund`, `GET /api/v1/payments/reconciliations/pending`, `POST /api/v1/payments/:id/reconcile` | `payments.controller.ts` (`L99-196`, `RolesGuard` `ADMIN`/`SUPERADMIN`) | Reembolso idempotente (`REFUNDED`, `REFUND_PENDING`, `REFUND_FAILED`) desacoplado de cancelación física, con conciliación manual. |
| Outbox administrativo | `GET /admin/orders/outbox/failed`, `POST /admin/orders/outbox/:id/replay`, `POST /admin/orders/outbox/replay-failed` | `admin-orders.controller.ts` (`L52-102`) | Supervisión y reenvío manual de eventos outbox fallidos. |

### 4.2 Eventos de Dominio, Patrón Outbox y Notificaciones

- **Outbox (`src/module/orders/services/order-outbox.service.ts`, `L32-77`):** tabla `order_outbox` (`OrderOutbox`, estados `OrderOutboxStatus`), worker poller cada `10_000` ms (deshabilitado en `NODE_ENV === 'test'`), con reintentos y replay administrativo.
- **Publicador y Listener:** `OrderEventsPublisherService` emite `ORDER_STATUS_CHANGED` (`OrderStatusChangedEvent`); `OrderStatusNotificationListener` (`src/module/orders/listeners/order-status-notification.listener.ts`) escucha y dispara `CustomerNotificationsService` (para comprador) y notificaciones técnicas vía `NOTIFICATION_PUBLISHER` (para administradores).

### 4.3 Suites Jest Existentes y Migraciones Relevantes

- **Unitarias / Integración (`src/module/{orders,payments,inventory}`):**
  - `orders`: `orders.service.spec.ts`, `orders.controller.spec.ts`, `ecommerce-checkout.controller.spec.ts`, `admin-orders.controller.spec.ts`, `orders-create.service.spec.ts`, `orders-status.service.spec.ts`, `orders-legal.spec.ts`, `checkout-idempotency.service.spec.ts`, `order-pricing.service.spec.ts`, `order-inventory-coordinator.service.spec.ts`, `order-cancellation-coordinator.service.spec.ts`, `order-state-machine.service.spec.ts`, `order-state-transition.service.spec.ts`, `order-outbox.service.spec.ts`, `order-composite-status.spec.ts`, `order-multimodal-lifecycle.spec.ts`, `tests/checkout-contact-phone-integration.spec.ts`, `tests/order-card-restock.spec.ts`, `tests/order-pickup-cancellation.spec.ts`, `tests/order-pickup-consumption.spec.ts`.
  - `payments`: `payments.service.spec.ts`.
  - `inventory`: `inventory-availability.service.spec.ts`, `inventory-expiration-scheduler.service.spec.ts`, `inventory-reconciliation-scheduler.service.spec.ts`, `tests/concurrent-ecommerce-pos-locking.spec.ts`, `tests/inventory-availability-concurrency.spec.ts`, `tests/inventory-reservation-expiration.spec.ts`, `tests/inventory-net-availability-cross-module.spec.ts`.
- **E2E (`test/`):** `checkout.e2e-spec.ts`, `customer-orders.e2e-spec.ts`, `customer-notifications.e2e-spec.ts`, `admin-orders-notifications.e2e-spec.ts`, `release-alpha-verification.e2e-spec.ts`.
- **Migraciones TypeORM relevantes (`src/database/migrations/`):**
  - `1790873923138-InitialSchema.ts` (tablas base `orders`, `payments`, enums)
  - `1790874000010-SyncInventoryReservationStatus.ts`, `1792000000000-AddVariantAndBranchToInventoryReservations.ts`, `1793102400000-IsolateInventoryReservationsByVariant.ts`, `1793109600000-EstablishImmutableInventoryMovementLedger.ts`
  - `1792999999999-AddRefundStatusesToPayments.ts`, `1793000000000-AddRefundFieldsAndStatusesToPayments.ts`
  - `1794000000000-AddIdempotencyFieldsToOrdersAndCheckoutIdempotency.ts`
  - `1795000000000-CreateOrderOutboxTable.ts`, `1795100000000-AddOrderStatusHistoryCorrelationId.ts`, `1795200000000-IdempotentOrderNotifications.ts`

---

## 5. Contratos Cubo Pago API y Criterios de No Regresión

### 5.1 Contratos Externos Confirmados de Cubo Pago API

| Aspecto | Especificación Confirmada |
|---|---|
| Autenticación | Header `X-API-KEY` (secreto de servidor; nunca en frontend ni logs). |
| Montos | Enteros en **centavos** (ej. `$10.50 USD` -> `1050`), sin decimales ni strings. |
| Transacciones | `POST /api/v1/transactions` vs `POST /api/v2/transactions` (**v2 requiere header `x-idempotency-key` UUIDv4 obligatorio**). |
| Flujo 3DS | Dos pasos: inicialización/autenticación 3DS -> confirmación/captura tras retorno de reto 3DS. |
| Tokenización | `cardIdentifier` emitido por tokenización segura (prohibido almacenar/enviar PAN o CVV al backend propio). |
| Links de pago y Webhooks | Soporte de links de pago y webhooks asíncronos (requiere verificación de firma, idempotencia por evento y reconciliación). |
| Montos Sandbox | `4051` (`$40.51`), `4001` (`$40.01`), `4030` (`$40.30`), `4000` (`$40.00`) para simular escenarios de aprobación/rechazo/3DS en sandbox. |

### 5.2 Puntos por Confirmar con el Comercio / Sandbox Cubo

- Host base definitivo de Sandbox vs Producción y versión exacta activa en la cuenta (`v1` vs `v2` para cobro directo + 3DS y reembolsos/anulaciones).
- Estructura exacta del payload de respuesta 3DS (campos `redirectUrl` / `acsUrl` / `creq` / `threeDSMethodURL` / `transactionId`) y endpoint de consulta de estado (`GET` transacción).
- Algoritmo y header exacto de firma HMAC/webhook de Cubo Pago y lista de eventos emitidos.
- Regla de ventana de anulación (void mismo día) vs reembolso (`refund`) en Cubo para alinear `PaymentsService.requestRefund()`.

### 5.3 Criterios Estrictos de No Regresión (E-commerce COCOA)

1. **`PAY_AT_STORE` intacto:** mantiene reserva atómica de `72` horas (`STORE_PICKUP_TTL_HOURS`), pago inicial `PENDING`, expiración automática y liberación en cancelación/expiración.
2. **`POST /api/v1/ecommerce/checkout/preview` intacto:** cero llamadas a Cubo, cero mutaciones en BD ni reservas de stock.
3. **Idempotencia:** `Idempotency-Key` (UUID v4) en `POST /api/v1/orders/checkout` propagado de forma determinista hacia `x-idempotency-key` en Cubo v2 sin duplicar cobros ni órdenes.
4. **Reservas de stock:** en pagos asíncronos / 3DS en dos pasos, respetar `WEB_CHECKOUT_TTL_MINUTES` (`15` min) antes de consumo definitivo para evitar sobreventa o bloqueo indefinido.
5. **OTP Mailgun E-commerce intacto:** `src/module/customers/password-reset/` (`ECOMMERCE_RESET_MAIL_MODE=mailgun`) permanece completamente aislado e inalterado.
6. **Exclusión total de POS:** `src/module/sales/` (`Sale`, `SalePayment`, `PosPaymentMethod`, `PosSalesController`) **no** debe importar `PaymentsModule` ni SDK/adaptador alguno de Cubo.
