# BE-CUBO-22 · Contrato de Carrito, Métricas de Cliente y Recuperación de Compra

## 1. Ciclo de Vida del Carrito (`CART` vs `BUY_NOW`)
- **Creación pendiente (`PENDING`):**
  - El checkout Cubo (`POST /api/v1/orders/checkout`) **no** vacía ni elimina `CartItem` mientras el pago esté pendiente.
  - Los ítems comprados se registran en el snapshot inmutable de la orden (`contactSnapshot.purchasedCartItems`).
- **Abandono, rechazo o expiración:**
  - El carrito del cliente permanece intacto con sus ítems y cantidades originales, permitiendo retomar la compra o reintentar el pago sin pérdida de carrito.
  - Si la orden sigue dentro de su ventana vigente (`paymentDeadline` y reserva activa), Frontend puede invocar `POST /api/v1/payments/cubo/retry/:orderId` para generar un nuevo enlace sin duplicar carrito ni orden.
- **Confirmación autoritativa (`APPROVED`):**
  - Cuando `checkoutSource === 'CART'`, se ejecuta limpieza **quirúrgica** dentro de la transacción de confirmación:
    - Si `cartItem.quantity > purchasedQty`, se descuenta únicamente `purchasedQty` (conservando el excedente agregado después de iniciar el checkout).
    - Si `cartItem.quantity <= purchasedQty`, se elimina únicamente esa línea (`CartItem`), conservando cualquier otro producto agregado posteriormente.
  - Cuando `checkoutSource === 'BUY_NOW'`, el carrito del usuario **no** se modifica.

## 2. Métricas de Cliente (`Customer`)
- `totalSpent`, `totalOrders`, `lastOrderAt` y `customerMetricsCountedAt` se actualizan **exclusivamente** en la confirmación autoritativa `APPROVED`, bajo bloqueo pesimista y verificación `customerMetricsCountedAt === null`.
- Compras de invitado (`customerId === null`) **nunca** modifican métricas de clientes registrados.
