const apiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();

if (!apiUrl) {
  throw new Error("Configura NEXT_PUBLIC_API_URL con la URL de la API del ecommerce.");
}

// Keep local browser requests on the Next.js origin; server requests use the API directly.
export const API_BASE_URL =
  process.env.NODE_ENV === "development" && typeof window !== "undefined"
    ? `${window.location.origin}/api/v1`
    : apiUrl.replace(/\/+$/, "");

export const API_ORIGIN = new URL(apiUrl).origin;
