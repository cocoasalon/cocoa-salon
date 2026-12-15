# BE-CUBO-24: Notificaciones, Outbox y Visibilidad Administrativa ERP

## 1. Eventos de Dominio y Outbox Transaccional
- **Recepción pendiente (`order.received_pending_payment`):**
  - Encolado en `OrderOutbox` dentro de la transacción de `OrdersService.checkout()` al crear un pedido `CUBO` pendiente.
  - `deduplicationKey`: `<orderId>:order.received_pending_payment`.
  - No refleja venta confirmada ni cobro aprobado.
- **Pago aprobado (`order.payment_approved`):**
  - Encolado únicamente tras confirmación autoritativa `APPROVED` de Cubo dentro de la transacción de `OrderPaymentCompletionHandler` / `CuboPaymentConfirmationService`.
  - `deduplicationKey`: `<orderId>:order.payment_approved`.
- **Pago rechazado (`order.payment_rejected`):**
  - `deduplicationKey`: `<orderId>:order.payment_rejected:<attemptId>`.
  - **Supresión de rechazo atrasado:** No se encola ni notifica si `Payment.status === APPROVED` o si existe otro intento más reciente `ACTIVE`, `PENDING` o `SUCCEEDED`.
- **Sanitización estricta:** `sanitizeOrderEventPayload` elimina `paymentIntentToken`, `paymentUrl`, `redirectUrl`, `CUBO_API_KEY`, tokens de invitado y datos de tarjeta antes de persistir en `order_outbox` o emitir al bus. Solo se incluyen `orderId`, `orderNumber`, estado y monto mínimo (`totalAmount`, `currency: 'USD'`).

## 2. Notificaciones Diferenciadas y Tolerancia a Fallos
- `OrderStatusNotificationListener` escucha `onOrderPaymentApproved$` y `onOrderPaymentRejected$` usando la infraestructura existente (`CustomerNotificationsService` y `NOTIFICATION_PUBLISHER`).
- Un fallo en el worker/handler de outbox programa reintento con backoff exponencial en `OrderOutboxService` sin revertir jamás el `Payment` (`APPROVED`) ni el consumo de inventario.

## 3. Proyecciones Administrativas en ERP (`admin/orders` y `getCompositeStatus`)
- **`isConfirmedSale`:** `true` únicamente cuando `Payment.status === APPROVED` para órdenes `CUBO` (las órdenes pendientes, en revisión o canceladas reportan `false` y no se contabilizan en `summary.confirmedSales`).
- **`erpPaymentState`:** distingue `PENDING_PAYMENT`, `IN_REVIEW` (intento `UNCERTAIN`), `PAID`, `REFUND_PENDING`, `REFUNDED`, `REFUND_FAILED` y `VOIDED`.
- **`getCompositeStatus`:** distingue `stockStatus: 'RESERVED'` e `IN_REVIEW` para órdenes `CUBO` pendientes frente a `PAID`.
- **POS (`src/module/sales/`):** sin alteraciones en filtros, métricas o reportes de ventas presenciales.
