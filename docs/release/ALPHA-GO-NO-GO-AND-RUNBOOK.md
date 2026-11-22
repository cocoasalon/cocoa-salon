# Acta de Decisión Go/No-Go y Runbook Operativo de Release (Alpha -> Main)

## 1. Acta de Decisión Go / No-Go

- **Fecha de Evaluación**: 21 de Noviembre de 2026
- **Rama Origen**: `alpha`
- **Rama Destino**: `main`
- **Decisión Final**: **GO (Aprobado para Promoción a Producción)**

### 1.1 Checklist de Verificación de Seguridad y Calidad
- [x] **Cero Exposición de Secretos**: Ningún token, variable de entorno `.env`, secret key o contraseña en claro es expuesta en logs, auditorías, respuestas HTTP ni artefactos de control de versiones.
- [x] **Aislamiento Criptográfico de Sesiones**: Total separación entre tokens JWT de colaboradores ERP y sesiones de clientes E-commerce. Cookies seguras `HttpOnly`, `SameSite=None/Lax`, `Secure`.
- [x] **Integridad de Migraciones SQL**: Todas las migraciones ejecutadas sin flags destructivos (`synchronize: false`).
- [x] **Cobertura Completa de Pruebas**: 261 suites unitarias/integración (2,273 tests) y suites E2E ejecutadas en verde al 100%.
- [x] **Compilación de Producción**: `pnpm run build` genera bundle sin advertencias críticas ni errores TypeScript.
- [x] **Paridad Multi-Negocio**: Soporte certificado para los tres catálogos reales (`Electrónica`, `Ropa`, `Hogar`) en sucursales `SUC-001` (Central Escalón) y `SUC-002` (Bodega Soyapango).

---

## 2. Plan de Ejecución de Migraciones

Las siguientes migraciones secuenciales son requeridas en la base de datos de producción durante la ventana de mantenimiento:

1. **`1795300000001-CreateLegalAcceptanceTables.ts`**
   - Propósito: Almacenamiento auditable de aceptación de términos legales y políticas de privacidad en checkout.
2. **`1795300000002-AddRememberMeToEcommerceAuthSessions.ts`**
   - Propósito: Campo booleano `remember_me` con valor por defecto `false` para sesiones de e-commerce.
3. **`1795300000003-AddUniqueUsernameToUsers.ts`**
   - Propósito: Adición de columna `username` única insensible a mayúsculas con backfill y restricción de unicidad para usuarios ERP.

### Comando de Ejecución:
```bash
pnpm run typeorm migration:run -- -d dist/src/config/database.config.js
```

---

## 3. Guía Operativa de Pull Request (`alpha -> main`)

1. **Creación del PR**:
   - **Base Branch**: `main`
   - **Compare Branch**: `alpha`
   - **Título**: `release: Certificación y consolidación de correcciones backend (BE-FIX/ALL-01 a 10)`
2. **Verificaciones Pre-Merge (CI/CD)**:
   - Verificación de commit status: Lint, Typecheck, Test Unit/Integration, Build.
   - Requiere revisión aprobada de Tech Lead / Security Owner.
3. **Estrategia de Integración**:
   - Utilizar **Merge Commit** o **Rebase and Merge** conservando la firma de commits del equipo. Prohibido squash si se requiere trazabilidad granular por fix.

---

## 4. Smoke Tests Post-Despliegue

Ejecutar las siguientes pruebas de salud inmediatamente tras el despliegue de `main`:

```bash
# 1. Healthcheck básico
curl -f https://cocoa-salon-api.onrender.com/api/v1/health

# 2. Catálogo público de categorías
curl -f https://cocoa-salon-api.onrender.com/api/v1/ecommerce/categories

# 3. Hero banners públicos
curl -i https://cocoa-salon-api.onrender.com/api/v1/content/home/hero-banners
# Verificar: Cabecera Cache-Control: public, max-age=0, must-revalidate

# 4. Prueba de validación de teléfono en checkout preview
curl -X POST https://cocoa-salon-api.onrender.com/api/v1/ecommerce/checkout/preview \
  -H "Content-Type: application/json" \
  -d '{"source":"BUY_NOW","items":[{"variantId":"00000000-0000-0000-0000-000000000000","quantity":1}],"contact":{"fullName":"Smoke","email":"smoke@test.com","phone":"00000000"},"delivery":{"deliveryType":"STORE_PICKUP","branchId":"00000000-0000-0000-0000-000000000000"},"paymentMethod":"PAY_AT_STORE"}'
# Verificar: Respuesta 400 con código INVALID_CONTACT_PHONE
```

---

## 5. Procedimiento de Rollback (Plan de Contingencia)

En caso de fallo crítico en métricas de disponibilidad (5xx > 1%), inconsistencia en base de datos o fallas de inicio de servidor:

### Paso 1: Rollback de Despliegue de Aplicación
- Revertir en el orquestador (Render / Kubernetes / Docker) a la imagen / commit previo en `main`.

### Paso 2: Reversión de Migraciones de Base de Datos
Si la reversión del código exige deshacer las migraciones ejecutadas:
```bash
# Revertir AddUniqueUsernameToUsers
pnpm run typeorm migration:revert -- -d dist/src/config/database.config.js

# Revertir AddRememberMeToEcommerceAuthSessions
pnpm run typeorm migration:revert -- -d dist/src/config/database.config.js

# Revertir CreateLegalAcceptanceTables
pnpm run typeorm migration:revert -- -d dist/src/config/database.config.js
```

### Paso 3: Notificación y Post-Mortem
- Notificar al equipo de desarrollo y release management.
- Bloquear nuevos deploys a `main` hasta aislar y reproducir la incidencia en entorno local.
