# BE-CUBO-15: Contrato de Respuesta de Checkout y Seguimiento de Pago para Frontend

## 1. Checkout E-commerce (`POST /api/v1/orders/checkout`)

### Cabeceras
- `Idempotency-Key` (obligatoria): UUID v4 único por intento de checkout.
- `Authorization: Bearer <jwt>` (opcional): para clientes registrados.
- `X-Cart-Token` (opcional): para carritos de invitado.

### Respuesta Exitosa (`201 Created`)
```json
{
  "success": true,
  "data": {
    "orderId": "11111111-1111-4111-8111-111111111111",
    "orderNumber": "A1B2C3D4",
    "status": "NEW",
    "paymentMethod": "CUBO",
    "paymentStatus": "PENDING",
    "attemptId": "22222222-2222-4222-8222-222222222222",
    "linkStatus": "AVAILABLE",
    "paymentUrl": "https://checkout.cubopago.com/pay/tok_demo_001",
    "redirectUrl": "https://checkout.cubopago.com/pay/tok_demo_001",
    "expiresAt": null,
    "paymentDeadline": "2026-12-15T18:00:00.000Z",
    "subtotal": "46.00",
    "discount": "0.00",
    "discountTotal": "0.00",
    "shippingCost": "4.00",
    "shippingTotal": "4.00",
    "total": "50.00",
    "guestOrderAccessToken": "<solo-en-creacion-inicial-invitado>"
  }
}
```

- `linkStatus: "GENERATING"`: la orden y el pago `PENDING` fueron creados, pero `paymentUrl` aún es `null`.
- `linkStatus: "AVAILABLE"`: `paymentUrl` está lista para redirigir al usuario a Cubo Pago.
- `guestOrderAccessToken`: se entrega **únicamente** en la respuesta inicial de creación para compras de invitado; debe almacenarse en memoria/sessionStorage del navegador para consultar `GET /api/v1/payments/cubo/status/:orderId`.

---

## 2. Seguimiento de Estado (`GET /api/v1/payments/cubo/status/:orderId`)

### Control de Acceso (Anti-IDOR)
- **Cliente registrado:** enviar `Authorization: Bearer <jwt>`.
- **Cliente invitado:** enviar cabecera `X-Guest-Access-Token: <guestOrderAccessToken>`.

### Respuesta (`200 OK`)
```json
{
  "orderId": "11111111-1111-4111-8111-111111111111",
  "orderNumber": "A1B2C3D4",
  "paymentMethod": "CUBO",
  "paymentStatus": "PENDING",
  "uiStatus": "PENDING",
  "attemptId": "22222222-2222-4222-8222-222222222222",
  "linkStatus": "AVAILABLE",
  "paymentUrl": "https://checkout.cubopago.com/pay/tok_demo_001",
  "amount": "50.00",
  "currency": "USD",
  "expiresAt": null,
  "pollIntervalMs": 3000,
  "maxPollAttempts": 40
}
```

### Mapeo de `uiStatus`
| `uiStatus` | Significado | Acción recomendada en Frontend |
| --- | --- | --- |
| `PENDING` | Pago pendiente / enlace disponible o generándose | Continuar polling cada `pollIntervalMs` (máx. `maxPollAttempts` intentos) o mostrar botón hacia `paymentUrl` |
| `APPROVED` | Pago confirmado y verificado | Detener polling y mostrar confirmación de compra |
| `REJECTED` | Pago rechazado o fallido | Detener polling y ofrecer reintento de pago |
| `IN_REVIEW` | Intento en estado `UNCERTAIN` / conciliación manual | Detener polling automático y mostrar estado en verificación |

### Códigos de Error Estables
- `PAYMENT_STATUS_FORBIDDEN` (`403` / `404`): usuario distinto al dueño o `X-Guest-Access-Token` ausente/inválido.
- `PAYMENT_NOT_CUBO` (`400`): la orden no pertenece al flujo Cubo Pago.
- `PAYMENT_LINK_EXPIRED` (`410`): el enlace de pago activo superó su fecha de expiración.
