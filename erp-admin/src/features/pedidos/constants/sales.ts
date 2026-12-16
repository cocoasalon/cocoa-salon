import { statusColors, statusLabels } from "./order-status";
import type { AdminOrderListItem, OrderStatus } from "../types/orders";

// Enable only after confirming the unified endpoint, filter values and POS detail contract.
export const UNIFIED_SALES_READY = false;

export function isPosSale(sale: Pick<AdminOrderListItem, "channel">): boolean {
  return sale.channel === "POS";
}

export function saleChannelLabel(sale: Pick<AdminOrderListItem, "channel">): string {
  if (isPosSale(sale)) return "Venta física";
  if (sale.channel === "ECOMMERCE" || sale.channel === "ONLINE") return "Ecommerce";
  return sale.channel || "Sin especificar";
}

export function saleDeliveryLabel(sale: Pick<AdminOrderListItem, "channel" | "deliveryType" | "deliveryMethod">): string {
  if (isPosSale(sale)) return "No aplica";
  const delivery = sale.deliveryType || sale.deliveryMethod;
  if (delivery === "HOME_DELIVERY") return "Entrega a domicilio";
  if (delivery === "STORE_PICKUP" || delivery === "PICKUP") return "Retiro en tienda";
  return delivery || "Sin especificar";
}

export function saleStatusPresentation(sale: Pick<AdminOrderListItem, "channel"> & { status: string }) {
  // Only completed physical sales are displayed as delivered; cancellations retain their state.
  const status = isPosSale(sale) && sale.status === "COMPLETED" ? "DELIVERED" : sale.status;
  const knownStatus = Object.hasOwn(statusLabels, status);
  return {
    label: knownStatus ? statusLabels[status as OrderStatus] : status,
    colors: knownStatus ? statusColors[status as OrderStatus] : { backgroundColor: "#F1F5F9", color: "#475569" },
  };
}
