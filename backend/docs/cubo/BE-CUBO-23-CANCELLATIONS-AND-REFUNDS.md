# BE-CUBO-23: Cancelaciones, Vencimientos y Devoluciones E-commerce (Cubo)

## 1. Separación de Estrategias de Cancelación (`OrderCancellationCoordinatorService`)
- **Rama A — Cubo pendiente (`Payment.status !== APPROVED`):**
  - Libera únicamente reservas lógicas (`InventoryReservation` -> `RELEASED`, decrementando `Inventory.reserved`) mediante `LOGICAL_RESERVATION_RELEASE`.
  - No genera restitución de stock físico ni movimientos de entrada de mercadería física.
  - Operación estrictamente idempotente ante cancelaciones repetidas.
- **Rama B — Cubo pagado (`Payment.status === APPROVED`):**
  - El inventario ya fue consumido (`CONSUMED`). Al cancelar bajo reglas válidas, ejecuta `PHYSICAL_STOCK_RESTORE` con clave de idempotencia única por ítem (`order-restock:<orderId>:<orderItemId>`) y `referenceType = 'ORDER_CANCELLATION'` para evitar doble restitución.
- **Estrategias Históricas y POS:**
  - `CARD` y `PAY_AT_STORE` conservan sus estrategias existentes sin cambios.
  - El módulo POS (`src/module/sales/`) permanece completamente aislado.

## 2. Bloqueo ante Riesgo de Cobro Activo y Cobro Posterior a Cancelación
- El adaptador HTTP de Cubo no dispone de endpoint contractual confirmado para cancelar/invalidar un link de pago emitido.
- Mientras exista un `PaymentAttempt` en estado `ACTIVE` no vencido o `UNCERTAIN`, `OrderCancellationCoordinatorService` rechaza la cancelación definitiva con `ConflictException` (`CUBO_CANCELLATION_BLOCKED_ACTIVE_LINK`).
- **Cobro posterior a cancelación:** Si `CuboPaymentConfirmationService` recibe evidencia autoritativa `SUCCEEDED` para una orden ya `CANCELLED`, **no** reaprueba la orden ni descuenta inventario; registra `POST_CANCELLATION_CHARGE_DETECTED` en `PaymentAttempt.failureReason` (`UNCERTAIN`) y en `PaymentEvent` (`REVIEW_REQUIRED`) para resolución manual de soporte/conciliación.

## 3. Vencimientos Seguros (`checkAndReleaseExpiredReservations`)
- Incluye órdenes con `paymentDeadline <= now` y órdenes `CUBO` pendientes cuyo `PaymentAttempt.expiresAt <= now`.
- Adquiere bloqueo pesimista (`pessimistic_write`) sobre `Order` y `Payment`, y verifica que no exista `Payment.status !== PENDING`, ni `PaymentAttempt` en estado `SUCCEEDED`, `UNCERTAIN` o `ACTIVE` vigente.
- Ante concurrencia con una aprobación autoritativa simultánea, cede ante el pago aprobado y evita doble liberación.

## 4. Cancelación Logística vs. Devolución Monetaria (`REFUND_PENDING`)
- **Prohibida la simulación de reembolsos (`CUBO_SIMULATED_REFUND_FORBIDDEN`):** ni `OrderCancellationCoordinatorService` ni `PaymentsService` permiten `simulateGateway` sobre pagos `CUBO`, ni transicionan automáticamente a `PaymentStatus.REFUNDED`.
- La cancelación de una orden `CUBO` ya pagada (`APPROVED`) requiere autorización administrativa (`ADMIN`, de lo contrario `CUBO_ADMIN_REFUND_AUTHORIZATION_REQUIRED`), separa el cierre logístico (`OrderStatus.CANCELLED`) del estado financiero (`PaymentStatus.REFUND_PENDING`) y deja la ejecución monetaria como proceso manual controlado fuera de alcance automático hasta contar con evidencia verificada del proveedor.
