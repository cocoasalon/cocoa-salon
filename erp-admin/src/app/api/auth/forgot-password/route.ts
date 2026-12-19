import { getBackendUrl, forwardBackendResponse } from "@/lib/backend-proxy";

export async function POST(request: Request) {
  try {
    const response = await fetch(getBackendUrl("/auth/forgot-password"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: await request.text(),
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    return forwardBackendResponse(response);
  } catch {
    return Response.json({ message: "No fue posible solicitar la recuperación." }, { status: 503 });
  }
}
