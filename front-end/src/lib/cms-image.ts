import { API_ORIGIN } from "@/config/api";

const configuredMediaOrigin = process.env.NEXT_PUBLIC_MEDIA_ORIGIN?.trim();
const mediaUrl = new URL(configuredMediaOrigin || API_ORIGIN);
if (!["http:", "https:"].includes(mediaUrl.protocol) || mediaUrl.username || mediaUrl.password) {
  throw new Error("NEXT_PUBLIC_MEDIA_ORIGIN debe ser un origen HTTP o HTTPS sin credenciales.");
}
const MEDIA_ORIGIN = mediaUrl.origin;

/** Los uploads del negocio siguen el servidor configurado, aunque la API devuelva un dominio antiguo. */
export function resolveCmsImageUrl(value: string | null | undefined): string | null {
  const source = value?.trim();
  if (!source) return null;
  if (source.startsWith("/") && !source.startsWith("//") && !source.startsWith("/uploads/")) return source;
  try {
    const url = new URL(source, MEDIA_ORIGIN + "/");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    if (url.pathname.startsWith("/uploads/")) {
      return MEDIA_ORIGIN + url.pathname + url.search + url.hash;
    }
    return url.href;
  } catch {
    return null;
  }
}

export function shouldDisableCmsImageOptimization(src: string): boolean {
  try {
    const url = new URL(src, MEDIA_ORIGIN);
    return url.origin === MEDIA_ORIGIN && url.pathname.startsWith("/uploads/");
  } catch {
    return false;
  }
}
