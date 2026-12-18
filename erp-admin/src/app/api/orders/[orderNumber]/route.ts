import type { NextRequest } from "next/server";
import {
  fetchBackendWithAuth,
  forwardBackendResponse,
  getBackendUrl,
} from "@/lib/backend-proxy";

interface RouteContext {
  params: Promise<{ orderNumber: string }>;
}

export async function GET(_request: NextRequest, context: RouteContext): Promise<Response> {
  const { orderNumber } = await context.params;
  const match = /^(ECOMMERCE|POS):([0-9a-f-]{36})$/i.exec(orderNumber);
  const response = await fetchBackendWithAuth(
    match
      ? getBackendUrl(match[1].toUpperCase() === "POS"
        ? `/admin/orders/unified-sales/POS/${encodeURIComponent(match[2])}`
        : `/admin/orders/${encodeURIComponent(match[2])}`)
      : getBackendUrl(`/admin/orders/${encodeURIComponent(orderNumber)}`),
    { method: "GET", cache: "no-store" },
  );
  return forwardBackendResponse(response);
}

export async function PATCH(request: NextRequest, context: RouteContext): Promise<Response> {
  const { orderNumber } = await context.params;
  const response = await fetchBackendWithAuth(
    getBackendUrl(`/admin/orders/${encodeURIComponent(orderNumber)}/status`),
    { method: "PATCH", body: await request.text() },
  );
  return forwardBackendResponse(response);
}
