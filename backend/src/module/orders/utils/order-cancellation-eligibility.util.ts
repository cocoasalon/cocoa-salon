import { OrderStatus } from '../enums/order-status.enum';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';

export type OrderEligibilityActorRole =
  | 'ADMIN'
  | 'CAJERO'
  | 'BODEGA'
  | 'CLIENTE'
  | 'OTHER';

export interface OrderCancelEligibilityInput {
  order: {
    status: OrderStatus;
    customerId?: string | null;
    delivery?: { branchId?: string | null } | null;
  };
  actor?: {
    id?: string | null;
    userId?: string | null;
    type?: string;
    roles?: Array<string | { name?: string }>;
    rol?: string;
    role?: string | { name?: string };
    branchId?: string | null;
    assignedBranchId?: string | null;
  } | null;
  payment?: {
    paymentMethod?: PaymentMethod | string | null;
    provider?: PaymentProvider | string | null;
  } | null;
  hasActiveOrUncertainCuboAttempt?: boolean;
}

export function resolveOrderActorRoleStrict(
  actor: OrderCancelEligibilityInput['actor'] | string | null | undefined,
): OrderEligibilityActorRole {
  if (!actor || typeof actor === 'string') {
    return 'OTHER';
  }
  if (actor.type === 'CUSTOMER') {
    return 'CLIENTE';
  }

  const roles: string[] = [];
  if (Array.isArray(actor.roles)) {
    roles.push(
      ...actor.roles.map((r) => (typeof r === 'string' ? r : r?.name || '')),
    );
  }
  if (actor.rol && typeof actor.rol === 'string') {
    roles.push(actor.rol);
  }
  if (actor.role) {
    roles.push(typeof actor.role === 'string' ? actor.role : actor.role?.name || '');
  }

  const norm = roles.map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (norm.some((r) => r === 'CLIENTE' || r === 'CUSTOMER')) return 'CLIENTE';
  if (norm.some((r) => r === 'ADMIN' || r === 'SUPERADMIN' || r === 'ADMINISTRADOR')) {
    return 'ADMIN';
  }
  if (norm.some((r) => r === 'CAJERO' || r === 'CASHIER' || r === 'VENDEDOR')) {
    return 'CAJERO';
  }
  if (norm.some((r) => r === 'BODEGA' || r === 'WAREHOUSE' || r === 'EMPLEADO')) {
    return 'BODEGA';
  }

  return 'OTHER';
}

/**
 * Regla centralizada de elegibilidad de cancelación (canCancel), compartida
 * entre listado/detalle de cliente, detalle ERP y validaciones de transición.
 */
export function evaluateCanCancel(input: OrderCancelEligibilityInput): boolean {
  const { order, actor, payment, hasActiveOrUncertainCuboAttempt } = input;

  if (
    order.status === OrderStatus.DELIVERED ||
    order.status === OrderStatus.CANCELLED
  ) {
    return false;
  }

  const isCubo =
    payment?.paymentMethod === PaymentMethod.CUBO ||
    payment?.provider === PaymentProvider.CUBO;
  if (isCubo && hasActiveOrUncertainCuboAttempt) {
    return false;
  }

  if (!actor) {
    return true;
  }

  const actorRole = resolveOrderActorRoleStrict(actor);
  const actorId = actor.id || actor.userId || null;
  const actorBranchId = actor.branchId || actor.assignedBranchId || null;

  if (actorRole === 'CLIENTE') {
    if (order.customerId && actorId && order.customerId !== actorId) {
      return false;
    }
    return (
      order.status === OrderStatus.NEW || order.status === OrderStatus.PENDING
    );
  }

  if (actorRole === 'ADMIN') {
    return true;
  }

  if (actorRole === 'CAJERO' || actorRole === 'BODEGA') {
    const orderBranchId = order.delivery?.branchId || null;
    if (actorBranchId && orderBranchId && actorBranchId !== orderBranchId) {
      return false;
    }
    // Según máquina de estados: CAJERO y BODEGA no pueden cancelar directamente
    // desde estados restringidos fuera de su ámbito.
    return false;
  }

  return false;
}
