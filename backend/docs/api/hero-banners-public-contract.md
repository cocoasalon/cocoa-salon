# Contrato Público de Hero Banners, Análisis de Latencia y Guía Next.js

## 1. Contrato de la API Pública
- **Endpoint**: `GET /api/v1/content/home/hero-banners` (y alias compatible `GET /api/v1/public/content/home/hero-banners`).
- **Autenticación**: Ninguna (Endpoint 100% público, sin tokens ni guards privados).
- **Ordenamiento**: Determinista por `position ASC, createdAt ASC`.
- **Filtros**: Exclusivamente banners con `isActive = true` y `deletedAt IS NULL`.
- **Fallback Móvil**: Si el banner carece de imagen optimizada para dispositivos móviles (`mobileImageAsset`), `mobileImageUrl` adopta automáticamente el valor de `desktopImageUrl`.
- **Sanitización Estricta**: No se exponen `storageKey`, metadatos de auditoría (`createdBy`, `updatedBy`, `deletedAt`), ni rutas físicas internas del servidor.

### Ejemplo de Respuesta JSON (`200 OK`)
```json
[
  {
    "id": "550e8400-e29b-41d4-a716-446655440001",
    "link": "/catalogo/ofertas",
    "position": 1,
    "desktopImageUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/desktop-promo.webp",
    "mobileImageUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/mobile-promo.webp",
    "image": {
      "publicUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/desktop-promo.webp",
      "widthPx": 1920,
      "heightPx": 1080,
      "alt": "Colección Verano 2026"
    }
  },
  {
    "id": "550e8400-e29b-41d4-a716-446655440002",
    "link": null,
    "position": 2,
    "desktopImageUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/desktop-banner2.webp",
    "mobileImageUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/desktop-banner2.webp",
    "image": {
      "publicUrl": "https://api.cocoasalon.com/uploads/content/hero-banners/desktop-banner2.webp",
      "widthPx": 1920,
      "heightPx": 1080,
      "alt": "Promoción General"
    }
  }
]
```

---

## 2. Estrategia de Cabeceras HTTP y Caché

| Capa | Cabecera / Configuración | Comportamiento |
| :--- | :--- | :--- |
| **Backend (NestJS)** | `Cache-Control: public, max-age=0, must-revalidate` | Permite validación condicional inmediata; nunca retiene contenido obsoleto en backend al publicar o desactivar. |
| **CORS** | `Access-Control-Allow-Origin: <origin_específico>` | Normalizado con lista blanca estricta (Render Ecommerce/ERP y orígenes configurados sin barra final); **sin comodín `*`**. |
| **CDN / Almacenamiento** | `Content-Type: image/webp`, `Cache-Control: public, max-age=31536000, immutable` | Para los assets estáticos inmutables en `/uploads/*`. |
| **Next.js (Storefront)** | `fetch(..., { next: { revalidate: 60 } })` o SSR directo | ISR con ventana de 60s o SSR con tag de revalidación on-demand (`revalidateTag('hero-banners')`). |

---

## 3. Mediciones de Latencia y Tiempos de Propagación

| Etapa | Escenario Frío (Cold Start Render) | Escenario Cálido (Warm Instance) |
| :--- | :--- | :--- |
| **Resolución DNS / TLS** | ~150 - 300 ms | ~15 - 35 ms |
| **Backend API (`GET /api/v1/content/home/hero-banners`)** | ~25 - 45 s (arranque contenedor) | ~8 - 25 ms (PostgreSQL local/pool) |
| **Primera carga de Imagen (`desktopImageUrl`)** | ~200 - 450 ms | ~30 - 80 ms (CDN / Buffer Neon) |
| **Tiempo de propagación tras `PATCH /admin`** | Inmediato (0 ms en DB) | Inmediato (< 20 ms en respuesta API) |

---

## 4. Guía de Contingencia para Next.js (Build / SSR / Runtime)

1. **Diferenciación de Errores**:
   - **Network / Timeout (Cold Start)**: En compilación estática (`next build`), si el backend en Render se encuentra suspendido, la llamada puede exceder 30s. Se recomienda configurar un `AbortSignal.timeout(10000)` con bloque `try/catch` retornando arreglo vacío `[]` para no quebrar el build.
   - **CORS Error**: Solo ocurre en invocaciones del lado del cliente (`CSR`). Si aparece en el navegador, verificar que la URL de origen esté en `CORS_ORIGINS` sin barra diagonal final.
2. **Estrategia Recomendada en Next.js**:
   - En `page.tsx` (Server Component): Ejecutar `fetch(apiUrl, { cache: 'no-store' })` o `next: { revalidate: 60 }`.
   - Si la API falla o está fría en build: Devolver fallback estático local o arreglo vacío sin interrumpir la generación de páginas.
3. **Delimitación de Responsabilidades**:
   - **Backend**: Garantiza la persistencia atómica, ordenación, resolución de URLs absolutas HTTPS y disponibilidad del endpoint REST sanitizado.
   - **Frontend**: Posee la potestad exclusiva sobre el diseño de componentes, maquetación responsive, etiquetas `<img>` / `<picture>` o `next/image`, y estrategias de hidratación SSR/ISR.
