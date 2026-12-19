import { unwrapApiSuccess } from "@/lib/api-response";
import type { AdminOrderDetail, AdminOrderListItem, AdminOrdersResponse, AdminSalePayment, OrderStatus } from "@/features/pedidos/types/orders";

interface UnifiedSaleListItem extends Omit<AdminOrderListItem, "orderNumber" | "paymentStatus"> {
  reference: string;
  uniqueKey: string;
}

interface PosSaleDetail {
  id: string;
  uniqueKey: string;
  reference: string;
  channel: "POS";
  createdAt: string;
  status: "Entregado" | "CANCELLED";
  deliveryType: string;
  paymentMethod: string | null;
  customerId?: string | null;
  customerName?: string;
  customerEmail?: string | null;
  customer?: {
    fullName: string;
    email: string | null;
    phone: string | null;
    dui: string | null;
    createdAt: string;
  } | null;
  subtotal: string;
  discountTotal: string;
  total: string;
  payments?: AdminSalePayment[];
  details: Array<{ id: string; itemName: string; sku: string | null; unitPrice: number; quantity: number; subtotal: number }>;
}

async function readJson(response: Response): Promise<unknown> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const record = body as {
      message?: string;
      error?: { message?: string };
    } | null;
    throw new Error(
      record?.error?.message || record?.message ||
      `No se pudo completar la solicitud (HTTP ${response.status}).`,
    );
  }
  return body;
}

export async function listOrders(params: URLSearchParams, signal?: AbortSignal): Promise<AdminOrdersResponse> {
  const response = await fetch(`/api/orders?${params.toString()}`, { cache: "no-store", signal });
  const data = unwrapApiSuccess<Omit<AdminOrdersResponse, "items"> & { items: UnifiedSaleListItem[] }>(await readJson(response));
  return {
    ...data,
    items: data.items.map((sale) => ({
      ...sale,
      orderNumber: sale.reference,
      customerType: sale.customerType,
      paymentStatus: null,
    })),
  };
}

export async function getOrder(identifier: string): Promise<AdminOrderDetail> {
  const response = await fetch(`/api/orders/${encodeURIComponent(identifier)}`, { cache: "no-store" });
  if (!identifier.startsWith("POS:")) {
    const detail = unwrapApiSuccess<AdminOrderDetail>(await readJson(response));
    return identifier.startsWith("ECOMMERCE:")
      ? { ...detail, channel: "ECOMMERCE", uniqueKey: `ECOMMERCE:${detail.id}` }
      : detail;
  }
  const sale = unwrapApiSuccess<PosSaleDetail>(await readJson(response));
  const customerName = sale.customer?.fullName || sale.customerName || (sale.customerId ? "Cliente POS" : "Cliente Mostrador POS");
  const customerEmail = sale.customer?.email ?? sale.customerEmail ?? null;
  return {
    id: sale.id,
    uniqueKey: sale.uniqueKey,
    orderNumber: sale.reference,
    customerId: sale.customerId ?? null,
    customerName,
    customerEmail,
    channel: "POS",
    createdAt: sale.createdAt,
    status: sale.status,
    deliveryType: sale.deliveryType,
    paymentMethod: sale.paymentMethod,
    paymentStatus: null,
    total: sale.total,
    subtotal: sale.subtotal,
    discountTotal: sale.discountTotal,
    deliveryCost: "0.00",
    totalAmount: sale.total,
    canCancel: false,
    buyer: {
      fullName: customerName,
      email: customerEmail,
      phone: sale.customer?.phone ?? null,
      dui: sale.customer?.dui ?? null,
      registeredAt: sale.customer?.createdAt ?? null,
    },
    payment: null,
    payments: sale.payments?.map((payment) => ({
      id: payment.id,
      paymentMethod: payment.paymentMethod,
      amount: payment.amount,
      status: payment.status,
      amountReceived: payment.amountReceived,
      changeAmount: payment.changeAmount,
      referenceNumber: payment.referenceNumber,
      cardLastFour: payment.cardLastFour,
      cardBrand: payment.cardBrand,
    })),
    items: sale.details.map((item) => ({
      id: item.id,
      quantity: Number(item.quantity),
      unitPrice: Number(item.unitPrice),
      subtotal: Number(item.subtotal),
      sku: item.sku,
      product: { commercialName: item.itemName },
    })),
  };
}

export async function updateOrderStatus(
  orderNumber: string,
  status: OrderStatus,
  options?: { confirmPayment?: true },
): Promise<void> {
  const response = await fetch(`/api/orders/${encodeURIComponent(orderNumber)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status, ...options }),
  });
  await readJson(response);
}

export async function confirmStorePayment(orderNumber: string): Promise<void> {
  const response = await fetch(`/api/orders/${encodeURIComponent(orderNumber)}/confirm-store-payment`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ markDelivered: true }),
  });
  await readJson(response);
}

export async function cancelOrder(orderId: string, notes: string): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
    throw new Error("No se pudo identificar el pedido. Actualiza sus datos e inténtalo de nuevo.");
  }
  if (!notes.trim()) throw new Error("Indica el motivo de cancelación.");
  const response = await fetch(`/api/orders/cancellation/${encodeURIComponent(orderId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "CANCELLED", notes: notes.trim() }),
  });
  await readJson(response);
}
