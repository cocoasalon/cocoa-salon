import type { NextRequest } from "next/server";
import { fetchBackendWithAuth, forwardBackendResponse, getBackendUrl } from "@/lib/backend-proxy";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return Response.json({ message: "El identificador del pedido no es válido." }, { status: 400 });
  }
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("status" in body) || body.status !== "CANCELLED" ||
      ("notes" in body && typeof body.notes !== "string")) {
    return Response.json({ message: "La solicitud de cancelación no es válida." }, { status: 400 });
  }
  const response = await fetchBackendWithAuth(
    getBackendUrl(`/orders/${encodeURIComponent(id)}/status`),
    { method: "PATCH", body: JSON.stringify({ status: "CANCELLED", ...("notes" in body ? { notes: body.notes } : {}) }) },
  );
  return forwardBackendResponse(response);
}
