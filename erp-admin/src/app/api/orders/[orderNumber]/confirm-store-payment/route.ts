import type { NextRequest } from "next/server";
import { fetchBackendWithAuth, forwardBackendResponse, getBackendUrl } from "@/lib/backend-proxy";

type RouteContext = { params: Promise<{ orderNumber: string }> };

export async function POST(request: NextRequest, context: RouteContext): Promise<Response> {
  const { orderNumber } = await context.params;
  const response = await fetchBackendWithAuth(
    getBackendUrl(`/admin/orders/${encodeURIComponent(orderNumber)}/confirm-store-payment`),
    { method: "POST", body: await request.text() },
  );
  return forwardBackendResponse(response);
}
