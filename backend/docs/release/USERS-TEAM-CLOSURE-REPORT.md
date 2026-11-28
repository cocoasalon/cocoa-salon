# Reporte de Cierre Técnico — Módulo de Equipo (`users` y `auth` ERP)

> **Estado:** Pendiente de validación manual en UI real del ERP (no declarar cierre definitivo en Azure DevOps hasta completar el checklist Frontend).

## 1. Resumen por Subtarea
1. **Suites unitarias de `users` (`users.service.spec.ts`, `users.controller.spec.ts`, `users-admin-crud.spec.ts`, `users-module-permissions.spec.ts`):**
   - Eliminados todos los mocks y expectativas residuales de `MailService` y `resendInvitation`.
   - Verificado contrato sin correo: `temporaryPassword` (16 caracteres, `crypto.randomInt`, `bcrypt.compare` positivo contra `passwordHash`), `Cache-Control: no-store`, `Pragma: no-cache`, ausencia total de `passwordHash` e `invitationSent`.
   - Cubierto CRUD completo: búsqueda/edición de `username`, conflictos `409` (incluyendo soft-deleted), `roleIds` vacíos/inexistentes, semántica `modulePermissions` (`undefined`, `[]`, rechazo `null`/inválidos), `PATCH` parcial sin mutación de credenciales, bajas lógicas `204` y protección serializada del último `SUPERADMIN` activo.
2. **Suite E2E integral (`test/users-team.e2e-spec.ts`):**
   - Ejecutada sobre PostgreSQL local de pruebas con `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`, `VALIDATION_ERROR` 400), `ResponseInterceptor` y `AllExceptionsFilter`.
   - Validados: ciclo completo alta -> login con `username` + `temporaryPassword` -> bloqueo por `MustChangePasswordGuard` -> `POST /auth/change-password` -> revocación de `RefreshToken` e invalidación de sesión/clave previa -> `GET /users`; concurrencia `Promise.all` (201 + 409), rollback transaccional, recuperación con `POST /users/:id/generate-temporary-password`, estados bloqueado/inactivo/eliminado y no exposición de secretos.
3. **Swagger y Colección HTTP:**
   - `src/module/users/users.controller.ts` alineado con `ResponseInterceptor` (`{ success: true, data: ... }`) y `AllExceptionsFilter` (`{ success: false, error: { code, message, details } }`), retirando respuestas obsoletas `422` y referencias a envío de correo.
   - Exportada colección Postman v2.1 con placeholders en `docs/api/users-team.postman_collection.json`, documentando explícitamente la ruta `body.data.temporaryPassword`.

## 2. Ambiente y Comandos de Verificación
- **Base de datos:** PostgreSQL local de pruebas (`synchronize: false`, 44/44 migraciones aplicadas).
- **Seguridad de artefactos:** Sin contraseñas reales, `passwordHash` ni tokens operativos en pruebas, ejemplos Swagger, colección Postman o este reporte.
- **Comandos ejecutados:**
  - `pnpm exec jest src/module/users src/module/auth --runInBand`
  - `pnpm exec tsc --noEmit`
  - `pnpm build`
  - `pnpm exec eslint src/module/users test/users-team.e2e-spec.ts` (sin `--fix`)
  - `pnpm test:e2e -- --runInBand users-team` y regresiones `auth-first-access`, `users-authz`, `users-crud`, `users-create`, `users-schema-and-seed`
  - Verificación de arranque de aplicación NestJS (`BOOTSTRAP_OK`)

## 3. Checklist de Validación Real Pendiente en Frontend ERP
- [ ] Abrir formulario de alta de colaborador en ERP (`ADMIN` / `SUPERADMIN`) y crear usuario con `username`, `roleIds` y `modulePermissions`.
- [ ] Confirmar apertura del modal de credenciales leyendo `body.data.temporaryPassword` y `username` (sin errores de envío de correo).
- [ ] Probar acción de copiar contraseña temporal en el modal y verificar que al cerrarlo no vuelve a mostrarse en tabla o detalle (`GET /users`, `GET /users/:id`).
- [ ] Iniciar sesión en ERP con `username` + contraseña temporal y confirmar redirección obligatoria al cambio de contraseña (`MustChangePasswordGuard`).
- [ ] Completar cambio de contraseña en UI, confirmar invalidación de la clave temporal y acceso normal según `modulePermissions` asignados.
- [ ] Probar flujo de recuperación (`POST /users/:id/generate-temporary-password`) y desbloqueo (`PATCH /users/:id/unlock` / `unlock-and-reset-password`) desde UI.

## 4. Pendientes para Azure DevOps
- Ejecutar el checklist de integración real Frontend <-> Backend en ambiente QA/Staging.
- Adjuntar evidencia sanitizada de la prueba en UI al Work Item correspondiente antes de mover la tarjeta a `Closed` / `Done`.
