# Matriz de Trazabilidad Técnica - Release Alpha (BE-FIX/ALL-01 a 10)

## 1. Identificación y Alcance
- **Rama Verificada**: `alpha`
- **Ambiente de Certificación**: Local PostgreSQL / Node.js Runtime
- **Fecha de Certificación**: 21 de Noviembre de 2026
- **Catálogos Reales de Negocio**:
  - `Electrónica` (ID 1 / Slug: `electronica`)
  - `Ropa` (ID 2 / Slug: `ropa`)
  - `Hogar` (ID 3 / Slug: `hogar`)
- **Sucursales Operativas**:
  - `Central Escalón` (`SUC-001`)
  - `Bodega Soyapango` (`SUC-002`)

---

## 2. Matriz de Cobertura de Fixes (BE-FIX/ALL-01 a BE-FIX/ALL-10)

| ID Tarea | Requerimiento Técnico | Archivos Intervenidos | Tests Automatizados | Estado |
| :--- | :--- | :--- | :--- | :---: |
| **BE-FIX/ALL-01** | Normalización y validación estricta de teléfono de contacto salvadoreño (`+503XXXXXXXX`, rechazo de no salvadoreños con 400 e `INVALID_CONTACT_PHONE`). | `src/module/orders/dto/checkout.dto.ts`<br>`src/module/orders/utils/salvadoran-phone.validator.ts` | `src/module/orders/tests/checkout-contact-phone-integration.spec.ts`<br>`test/release-alpha-verification.e2e-spec.ts` | **GREEN** |
| **BE-FIX/ALL-02** | Persistencia atómica de `rememberMe` por sesión e-commerce (`ecommerce_auth_sessions`, migración `1795300000002`). | `src/module/customers/entities/ecommerce-auth-session.entity.ts`<br>`src/database/migrations/1795300000002-AddRememberMeToEcommerceAuthSessions.ts` | `src/module/customers/customers.service.spec.ts` | **GREEN** |
| **BE-FIX/ALL-03** | Renovación de tokens y emisión de cookies respetando `rememberMe` (sesión vs 24h `maxAge`). | `src/module/auth/controllers/ecommerce-auth.controller.ts`<br>`src/module/auth/services/ecommerce-auth.service.ts` | `src/module/auth/tests/ecommerce-auth.controller.spec.ts` | **GREEN** |
| **BE-FIX/ALL-04** | Generación segura de clave temporal para colaboradores ERP (`crypto.randomBytes`, solo bcrypt en DB, entrega por mail/evento). | `src/module/users/users.service.ts`<br>`src/module/mail/mail.service.ts` | `src/module/users/users.service.spec.ts` | **GREEN** |
| **BE-FIX/ALL-05** | Autenticación ERP por `username` único insensible a mayúsculas con migración segura expand-backfill-contract. | `src/module/users/entities/user.entity.ts`<br>`src/database/migrations/1795300000003-AddUniqueUsernameToUsers.ts`<br>`src/module/auth/strategies/local.strategy.ts` | `src/module/auth/services/auth.service.spec.ts` | **GREEN** |
| **BE-FIX/ALL-06** | Diagnóstico y corrección de HTTP 500 al editar descuentos en `PATCH /products/:id` (blindaje de rollback `QueryRunner` post-commit). | `src/module/products/products.service.ts`<br>`src/module/products/dto/update-product.dto.ts` | `src/module/products/products.service.spec.ts` | **GREEN** |
| **BE-FIX/ALL-07** | Semántica unificada de precios, vigencia de descuentos y redondeo a 2 decimales para ERP y E-commerce. | `src/module/products/helpers/product-specification.helper.ts`<br>`src/module/orders/services/order-pricing.service.ts`<br>`src/module/products/dto/public-product-response.dto.ts` | `src/module/products/helpers/product-specification.helper.spec.ts` | **GREEN** |
| **BE-FIX/ALL-08** | Notificación desacoplada e idempotente de rebaja de precio (`FAVORITE_PRICE_DROPPED` -> `NotificationTab.OFFERS`) con deduplicación atómica en BD. | `src/module/notifications/services/customer-notifications.service.ts`<br>`src/module/products/products.service.ts` | `src/module/notifications/tests/customer-notifications.service.spec.ts` | **GREEN** |
| **BE-FIX/ALL-09** | Endpoint público `GET /content/home/hero-banners`, resolución de URLs desktop/mobile sin exponer secretos ni almacenamiento físico. | `src/module/content-manager/controllers/hero-banner-public.controller.ts`<br>`src/module/content-manager/services/hero-banner.service.ts` | `test/release-alpha-verification.e2e-spec.ts` | **GREEN** |
| **BE-FIX/ALL-10** | Certificación de suite de pruebas unitarias/e2e, migración versionada, paridad multi-negocio y acta Go/No-Go con runbook de rollback. | `test/release-alpha-verification.e2e-spec.ts`<br>`docs/release/*` | `pnpm test -- --runInBand`<br>`pnpm run test:e2e` | **GREEN** |

---

## 3. Certificación de Contratos y OpenAPI

### Contrato 1: Checkout Preview (E-Commerce)
- **Método**: `POST`
- **Ruta**: `/api/v1/ecommerce/checkout/preview`
- **Payload Request**:
```json
{
  "source": "BUY_NOW",
  "items": [
    {
      "variantId": "123e4567-e89b-12d3-a456-426614174000",
      "quantity": 1,
      "priceAtAdded": "20.00"
    }
  ],
  "contact": {
    "fullName": "Consumidor Verificado",
    "email": "consumidor@example.com",
    "phone": "+50371234567"
  },
  "delivery": {
    "deliveryType": "STORE_PICKUP",
    "branchId": "123e4567-e89b-12d3-a456-426614174111"
  },
  "paymentMethod": "PAY_AT_STORE"
}
```
- **Respuesta Canónica (200 OK)**:
```json
{
  "success": true,
  "data": {
    "subtotal": "20.00",
    "discountTotal": "0.00",
    "shippingTotal": "0.00",
    "total": "20.00",
    "freeShippingApplied": false,
    "contact": {
      "fullName": "Consumidor Verificado",
      "email": "consumidor@example.com",
      "phone": "+50371234567"
    }
  }
}
```

### Contrato 2: Hero Banners Públicos
- **Método**: `GET`
- **Ruta**: `/api/v1/content/home/hero-banners`
- **Cabeceras de Respuesta**:
  - `Cache-Control: public, max-age=0, must-revalidate`
- **Respuesta Canónica**:
```json
{
  "success": true,
  "data": [
    {
      "id": "123e4567-e89b-12d3-a456-426614174001",
      "title": "Colección Verano",
      "subtitle": "Hasta 30% de descuento en categoría Ropa",
      "desktopImageUrl": "https://cdn.example.com/banners/hero-desktop.webp",
      "mobileImageUrl": "https://cdn.example.com/banners/hero-mobile.webp",
      "callToActionUrl": "/categories/ropa",
      "displayOrder": 1,
      "isActive": true
    }
  ]
}
```

---

## 4. Estado General de Suites de Pruebas
- **Unit / Integration Suites**: 261 suites passed, 2,273 tests passed (100% GREEN)
- **E2E Release Suite**: `test/release-alpha-verification.e2e-spec.ts` passed (100% GREEN)
- **TypeScript Compilation (`nest build`)**: 0 errores
