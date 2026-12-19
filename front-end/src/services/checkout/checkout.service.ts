import type {
  CheckoutPreviewData,
  CheckoutPreviewApiResponse,
  CheckoutPreviewRequest,
  CheckoutRequest,
  Order,
} from "@/types/checkout/checkout.types";
import { ApiRequestError, apiRequest } from "@/lib/api-client";
import { readAccessToken } from "@/lib/auth-session";
import { readCartToken } from "@/lib/cart-token";

function getCheckoutHeaders(): Record<string, string> {
  const accessToken = readAccessToken();
  const cartToken = readCartToken();
  const headers: Record<string, string> = {};

  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  // Durante el registro/login pueden coexistir brevemente ambos tokens.
  // Enviar los dos permite resolver el carrito invitado mientras se completa
  // su fusión con el carrito del cliente autenticado.
  if (cartToken) {
    headers["X-Cart-Token"] = cartToken;
  }

  return headers;
}

function mapDelivery(data: CheckoutPreviewRequest | CheckoutRequest) {
  return {
    deliveryType: data.deliveryType,
    ...data.delivery,
  };
}

function getErrorCode(response: unknown): string | undefined {
  if (!response || typeof response !== "object") return undefined;
  const record = response as { code?: unknown; error?: unknown };
  if (typeof record.code === "string") return record.code;
  if (record.error && typeof record.error === "object" && "code" in record.error) {
    const code = (record.error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function getCheckoutErrorMessage(error: Error): string {
  const code = error instanceof ApiRequestError
    ? getErrorCode(error.response)
    : error instanceof CheckoutError ? error.code : undefined;
  if (code === "INVALID_PAYMENT_COMBINATION" || error.message === "Combinación de método de pago y tipo de entrega no permitida") {
    return "No se pudo utilizar Cubo con la modalidad de entrega seleccionada. Revisa las opciones e intenta nuevamente.";
  }
  return error.message;
}

export async function getCheckoutPreview(
  data: CheckoutPreviewRequest,
): Promise<CheckoutPreviewData> {
  const response = await apiRequest<
    CheckoutPreviewApiResponse,
    unknown
  >("/ecommerce/checkout/preview", {
    method: "POST",
    headers: getCheckoutHeaders(),
    body: {
      source: data.source,
      ...(data.items ? { items: data.items } : {}),
      contact: data.contact,
      delivery: mapDelivery(data),
      paymentMethod: data.paymentMethod,
    },
  });

  return response.data;
}

export class CheckoutError extends Error {
  status: number;
  code?: string;

  constructor(
    message: string,
    status: number,
    code?: string,
  ) {
    super(message);
    this.name = "CheckoutError";
    this.status = status;
    this.code = code;
  }
}

export async function createCheckout(
  data: CheckoutRequest,
  idempotencyKey: string,
): Promise<Order> {
  const payload = {
    source: data.source,
    ...(data.source === "BUY_NOW" ? { items: data.items } : {}),
    ...(data.legalAcceptances ? { legalAcceptances: data.legalAcceptances } : {}),
    contact: data.contact,
    delivery: mapDelivery(data),
    saveAddress: data.saveAddress,
    paymentMethod: data.paymentMethod,
  };

  try {
    const response = await apiRequest<{ success: true; data: Order }, unknown>(
      "/orders/checkout",
      {
        method: "POST",
        headers: {
          ...getCheckoutHeaders(),
          "Idempotency-Key": idempotencyKey,
        },
        body: payload,
      },
    );

    return response.data;
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw new CheckoutError(error.message, error.status, getErrorCode(error.response));
    }
    throw error;
  }
}

export interface CuboPaymentState {
  orderId: string;
  orderNumber: string;
  uiStatus: "PENDING" | "APPROVED" | "REJECTED" | "IN_REVIEW";
  paymentStatus: string;
  linkStatus: "GENERATING" | "AVAILABLE" | "UNAVAILABLE";
  paymentUrl: string | null;
  pollIntervalMs: number;
  maxPollAttempts: number;
}

export async function getCuboPaymentStatus(orderId: string, guestAccessToken?: string | null, signal?: AbortSignal): Promise<CuboPaymentState> {
  const response = await apiRequest<CuboPaymentState | { data: CuboPaymentState }>(
    `/payments/cubo/status/${encodeURIComponent(orderId)}`,
    { method: "GET", headers: { ...getCheckoutHeaders(), ...(guestAccessToken ? { "X-Guest-Access-Token": guestAccessToken } : {}) }, signal },
  );
  return "data" in response ? response.data : response;
}

export async function retryCuboPayment(orderId: string, guestAccessToken?: string | null) {
  await apiRequest(`/payments/cubo/retry/${encodeURIComponent(orderId)}`, {
    method: "POST",
    headers: { ...getCheckoutHeaders(), ...(guestAccessToken ? { "X-Guest-Access-Token": guestAccessToken } : {}) },
  });
}
