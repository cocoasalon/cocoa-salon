# BE-CUBO-02 · Política de Secretos, Fail-Closed y Rotación de `CUBO_API_KEY`

## 1. Política de Secretos por Ambiente (Solo E-commerce)

| Ambiente | `ECOMMERCE_CUBO_ENABLED` | `CUBO_API_URL` | `CUBO_RETURN_URL` | Reglas de Validación |
|---|---|---|---|---|
| `test` | `false` (o `true` en pruebas controladas) | `https://*.cubopago.com` o `http://localhost` | `https://...` o `http://localhost` | Único ambiente que permite `http://localhost`. |
| `staging` | `true` / `false` | `https://*.cubopago.com` (sandbox) | `https://...` | `https:` obligatorio, sin usuario/password embebido, sin `#` ni query/path en `CUBO_API_URL`. |
| `production` | `true` (cuando salga a producción) | `https://api.cubopago.com` | `https://...` | `https:` obligatorio, `CUBO_API_KEY` obligatoria en gestor de secretos (Render/vault). |

- `CUBO_TIMEOUT_MS`: entero positivo acotado en `[1000, 15000]` ms (default `8000`).
- **Exclusión POS:** `src/module/sales/` (POS físico) no importa `src/config/cubo.config.ts` ni `PaymentsModule`.

## 2. Comportamiento Fail-Closed y Prohibición de Fallback Simulado

- Cuando `ECOMMERCE_CUBO_ENABLED=false`, falta `CUBO_API_KEY` / `CUBO_API_URL` / `CUBO_RETURN_URL`, o la configuración es inválida:
  - `env.validation.ts` aborta el arranque si hay valores inválidos o faltantes con `ECOMMERCE_CUBO_ENABLED=true`.
  - `CuboProviderService.assertReadyForCardCharge()` lanza `503 Service Unavailable` (`CUBO_PROVIDER_UNAVAILABLE`).
  - **Prohibido** hacer fallback automático a aprobación simulada (`simulateSuccess`).

## 3. Prevención de Fuga al Frontend y Logs

- `CUBO_API_KEY` y el header `X-API-KEY` residen exclusivamente en el servidor (`CuboProviderService.buildAuthHeaders()`).
- Ningún DTO, respuesta HTTP o endpoint público expone `apiKey`.
- `maskSecret()`, `sanitizeCuboHeaders()` y `sanitizeCuboErrorMessage()` reemplazan `X-API-KEY` y el secreto por `[REDACTED]` en logs y trazas.

## 4. Procedimiento de Rotación de `CUBO_API_KEY` Sin Tiempo de Inactividad

1. **Generar nueva llave en el panel de Cubo:** mantener la llave anterior activa durante la ventana de transición (soporte dual en Cubo).
2. **Validar en staging (si aplica):** actualizar `CUBO_API_KEY` en el gestor de secretos de staging y verificar arranque + transacción de prueba.
3. **Actualizar secreto en producción:** reemplazar `CUBO_API_KEY` en las variables de entorno seguras del servicio backend (sin commitear en Git ni `.env.example`).
4. **Rolling restart / redeploy:** reiniciar las instancias de NestJS; `env.validation.ts` y `cuboConfig` validarán la nueva llave antes de aceptar tráfico.
5. **Verificar tráfico y logs:** confirmar cobros exitosos y ausencia de `cubo_provider_config_invalid` / `401`.
6. **Revocar llave anterior:** una vez todas las instancias estén sirviendo con la nueva llave, revocar la llave antigua en el panel de Cubo.
