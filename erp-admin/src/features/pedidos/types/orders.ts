import type { PaginationMetadata } from "@/types/pagination.types";
import type { LegalAcceptanceRecord } from "@/components/ui/LegalAcceptanceHistory";

export type OrderStatus = "NEW" | "PENDING" | "ON_ROUTE" | "READY_FOR_PICKUP" | "DELIVERED" | "CANCELLED";

export interface AdminOrderListItem {
  channel?: "ECOMMERCE" | "POS" | null;
  uniqueKey?: string;
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string | null;
  createdAt: string;
  total: string;
  deliveryType: string;
  deliveryMethod?: string | null;
  status: OrderStatus | "COMPLETED" | "Entregado";
  customerType?: "REGISTERED" | "GUEST" | null;
  paymentMethod: string | null;
  paymentStatus: string | null;
}

export interface AdminOrdersResponse {
  items: AdminOrderListItem[];
  summary: { totalCount: number; totalAmount: string; ecommerceCount: number; posCount: number; deliveredCount: number; cancelledCount: number; pendingCount: number };
  meta: PaginationMetadata;
}

export interface AdminSalePayment {
  id: string;
  paymentMethod: string;
  amount: string | number;
  status: string;
  amountReceived?: string | number | null;
  changeAmount?: string | number | null;
  referenceNumber?: string | null;
  cardLastFour?: string | null;
  cardBrand?: string | null;
}

export interface AdminOrderDetail extends AdminOrderListItem {
  /** Must be authorized by the API for the current staff member. */
  canCancel?: boolean;
  legalAcceptances?: LegalAcceptanceRecord[];
  subtotal: string;
  discountTotal: string;
  deliveryCost: string;
  totalAmount: string;
  customerId?: string | null;
  buyer: {
    fullName: string;
    email: string | null;
    phone: string | null;
    dui: string | null;
    registeredAt: string | null;
  };
  delivery?: {
    deliveryType: string;
    departmentName?: string | null;
    districtName?: string | null;
    city?: string | null;
    addressLine?: string | null;
    branchName?: string | null;
    branchAddress?: string | null;
  };
  payment: { method: string; status: string; amount: string; cardLastFour?: string | null; cardBrand?: string | null } | null;
  payments?: AdminSalePayment[];
  items: Array<{
    id: string;
    quantity: number;
    unitPrice: number;
    salePriceSnapshot?: number;
    discountSnapshot?: number;
    subtotal: number;
    sku?: string | null;
    size?: string | null;
    color?: string | null;
    product: { commercialName: string; images?: Array<{ imageUrl: string; sortOrder: number }> } | null;
  }>;
}
