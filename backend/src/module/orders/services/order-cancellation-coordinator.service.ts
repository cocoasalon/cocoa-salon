import {
  Injectable,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Order } from '../entities/order.entity';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderItem } from '../entities/order-item.entity';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Payment } from '../../payments/entities/payment.entity';
import {
  PaymentAttempt,
  PaymentAttemptStatus,
} from '../../payments/entities/payment-attempt.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { ReservationStatus } from '../../inventory/enums/reservation-status.enum';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../../inventory/entities/inventory-movement.entity';
import { MovementType } from '../../inventory/enums/movement-type.enum';
import { MovementChannel } from '../../inventory/enums/movement-channel.enum';
import { syncInventoryStockAndProduct } from '../../inventory/helpers/sync-inventory-stock.helper';
import { Product } from '../../products/entities/product.entity';
import { maskSensitiveText } from '../utils/pii-masking.util';

export interface CancellationResult {
  order: Order;
  compensationStrategy: 'PHYSICAL_STOCK_RESTORE' | 'LOGICAL_RESERVATION_RELEASE';
  restoredItemsCount: number;
  releasedReservationsCount: number;
  paymentUpdatedStatus: PaymentStatus | null;
  refundReference?: string | null;
  refundIdempotencyKey?: string | null;
  refundFailedReason?: string | null;
  financialStatus: 'UNPAID' | 'PAID' | 'REFUND_PENDING' | 'REFUNDED' | 'REFUND_FAILED' | 'VOIDED';
  correlationId: string;
}

export interface CancellationOptions {
  simulateGateway?: 'SUCCESS' | 'FAIL' | 'PENDING';
  refundIdempotencyKey?: string;
  gatewayRefundConfirmation?: { refundReference: string };
}

@Injectable()
export class OrderCancellationCoordinatorService {
  /**
   * Coordina la cancelación atómica de una orden seleccionando la estrategia
   * de compensación adecuada según el método de pago y entrega.
   * Desacopla la reversión de stock físico de la devolución monetaria.
   */
  async cancelOrder(
    order: Order,
    tx: EntityManager,
    actor?: any,
    reason?: string,
    correlationId?: string,
    options?: CancellationOptions,
  ): Promise<CancellationResult> {
    const activeCorrelationId =
      correlationId ||
      ((globalThis as any).crypto?.randomUUID
        ? (globalThis as any).crypto.randomUUID()
        : Math.random().toString(36).substring(2, 15));

    const oldStatus = order.status;

    // 1. Idempotencia / No-Op: Si la orden ya está cancelada, no volver a compensar
    if (oldStatus === OrderStatus.CANCELLED) {
      let existingPayment: Payment | null = null;
      if (typeof tx.findOne === 'function') {
        existingPayment = await tx.findOne(Payment, { where: { orderId: order.id } });
      }
      return {
        order,
        compensationStrategy: 'LOGICAL_RESERVATION_RELEASE',
        restoredItemsCount: 0,
        releasedReservationsCount: 0,
        paymentUpdatedStatus: existingPayment?.status || null,
        refundReference: existingPayment?.refundReference || null,
        refundIdempotencyKey: existingPayment?.refundIdempotencyKey || null,
        refundFailedReason: existingPayment?.refundFailedReason || null,
        financialStatus: this.mapPaymentToFinancialStatus(existingPayment),
        correlationId: activeCorrelationId,
      };
    }

    // 2. Bloqueo de cambios en estados terminales irreversibles
    if (oldStatus === OrderStatus.DELIVERED) {
      throw new BadRequestException({
        success: false,
        error: {
          code: 'INVALID_STATUS_TRANSITION',
          message:
            'No se permite cancelar un pedido en estado terminal (DELIVERED)',
          details: {
            currentStatus: oldStatus,
            requestedStatus: OrderStatus.CANCELLED,
          },
        },
      });
    }

    // 3. Resolución de rol y autorización de cancelación según estado de despacho
    const actorRole = this.resolveActorRole(actor);
    const actorId = actor?.id || actor?.userId || null;

    if (actorRole === 'CLIENTE') {
      if (order.customerId && actorId && order.customerId !== actorId) {
        throw new ForbiddenException({
          success: false,
          error: {
            code: 'FORBIDDEN_RESOURCE_ACCESS',
            message: 'No está autorizado para cancelar un pedido de otro cliente',
          },
        });
      }

      if (
        oldStatus !== OrderStatus.NEW &&
        oldStatus !== OrderStatus.PENDING
      ) {
        throw new ForbiddenException({
          success: false,
          error: {
            code: 'FORBIDDEN_ROLE_TRANSITION',
            message:
              'No es posible cancelar el pedido porque ya se encuentra en preparación avanzada o en ruta',
          },
        });
      }
    }

    if (oldStatus === OrderStatus.ON_ROUTE && actorRole !== 'ADMIN') {
      throw new ForbiddenException({
        success: false,
        error: {
          code: 'FORBIDDEN_ROLE_TRANSITION',
          message:
            'Solo un administrador puede cancelar un pedido que ya fue despachado en ruta',
        },
      });
    }

    // 4. Determinar método de pago para seleccionar la estrategia de compensación
    let payment: Payment | null = null;
    if (typeof tx.createQueryBuilder === 'function') {
      const qb = tx
        .createQueryBuilder(Payment, 'pay')
        .where('pay.orderId = :orderId', { orderId: order.id });
      if (typeof qb?.setLock === 'function') {
        qb.setLock('pessimistic_write');
      }
      if (typeof qb?.getOne === 'function') {
        const lockedPayment = await qb.getOne();
        if (lockedPayment && lockedPayment.orderId === order.id) {
          payment = lockedPayment;
        }
      }
    }
    if (!payment && typeof tx.findOne === 'function') {
      payment = await tx.findOne(Payment, { where: { orderId: order.id } });
    }

    const isCuboOrder =
      payment?.paymentMethod === PaymentMethod.CUBO ||
      payment?.provider === PaymentProvider.CUBO ||
      order.payment?.paymentMethod === PaymentMethod.CUBO ||
      (order as any).paymentMethod === PaymentMethod.CUBO;

    const isPayAtStore =
      !isCuboOrder &&
      (payment?.paymentMethod === PaymentMethod.PAY_AT_STORE ||
        order.payment?.paymentMethod === PaymentMethod.PAY_AT_STORE ||
        (order as any).paymentMethod === PaymentMethod.PAY_AT_STORE ||
        Boolean(order.paymentDeadline));

    if (isCuboOrder && payment && payment.status !== PaymentStatus.APPROVED) {
      let attempts: PaymentAttempt[] = [];
      if (typeof tx.createQueryBuilder === 'function') {
        const qb = tx
          .createQueryBuilder(PaymentAttempt, 'att')
          .where('att.paymentId = :paymentId', { paymentId: payment.id });
        if (typeof qb.orderBy === 'function') {
          qb.orderBy('att.id', 'ASC');
        }
        if (typeof qb.setLock === 'function') {
          qb.setLock('pessimistic_write');
        }
        attempts = await qb.getMany();
      } else if (typeof tx.find === 'function') {
        attempts = await tx.find(PaymentAttempt, {
          where: { paymentId: payment.id },
        });
      }

      const now = new Date();
      const blockingAttempt = attempts.find(
        (attempt) =>
          attempt.status === PaymentAttemptStatus.UNCERTAIN ||
          (attempt.status === PaymentAttemptStatus.ACTIVE &&
            (!attempt.expiresAt || attempt.expiresAt > now)),
      );

      if (blockingAttempt) {
        throw new ConflictException({
          success: false,
          error: {
            code: 'CUBO_CANCELLATION_BLOCKED_ACTIVE_LINK',
            message:
              'No es posible cancelar definitivamente la orden mientras exista un enlace de pago Cubo activo o en estado incierto.',
          },
          code: 'CUBO_CANCELLATION_BLOCKED_ACTIVE_LINK',
        });
      }
    }

    if (
      isCuboOrder &&
      payment?.status === PaymentStatus.APPROVED &&
      actorRole !== 'ADMIN'
    ) {
      throw new ForbiddenException({
        success: false,
        error: {
          code: 'CUBO_ADMIN_REFUND_AUTHORIZATION_REQUIRED',
          message:
            'La cancelación con devolución pendiente (REFUND_PENDING) de un pedido CUBO pagado requiere autorización administrativa.',
        },
        code: 'CUBO_ADMIN_REFUND_AUTHORIZATION_REQUIRED',
      });
    }

    if (
      isCuboOrder &&
      payment?.status === PaymentStatus.APPROVED &&
      options?.simulateGateway
    ) {
      throw new BadRequestException({
        code: 'CUBO_SIMULATED_REFUND_FORBIDDEN',
        message:
          'Los reembolsos de pagos CUBO no admiten simulación automática; requieren gestión manual controlada.',
      });
    }

    const isCuboPending =
      isCuboOrder && payment?.status !== PaymentStatus.APPROVED;

    let strategy: 'PHYSICAL_STOCK_RESTORE' | 'LOGICAL_RESERVATION_RELEASE' =
      isPayAtStore || isCuboPending
        ? 'LOGICAL_RESERVATION_RELEASE'
        : 'PHYSICAL_STOCK_RESTORE';

    let restoredItemsCount = 0;
    let releasedReservationsCount = 0;
    let paymentUpdatedStatus: PaymentStatus | null = null;

    // 5. Ejecución de la estrategia de compensación correspondiente
    if (strategy === 'LOGICAL_RESERVATION_RELEASE') {
      // ── Estrategia A: Liberación de reserva lógica (PAY_AT_STORE) ────────
      releasedReservationsCount = await this.executeLogicalReservationRelease(
        order.id,
        tx,
        activeCorrelationId,
      );

      if (payment) {
        payment.status = PaymentStatus.CANCELLED;
        await tx.save(Payment, payment);
        paymentUpdatedStatus = PaymentStatus.CANCELLED;
      } else if (typeof tx.update === 'function') {
        await tx.update(
          Payment,
          { orderId: order.id, status: PaymentStatus.PENDING },
          { status: PaymentStatus.CANCELLED },
        );
        paymentUpdatedStatus = PaymentStatus.CANCELLED;
      }
    } else {
      // ── Estrategia B: Reversión de stock físico (CARD / Pago Inmediato / CUBO Pagado) ───
      restoredItemsCount = await this.executePhysicalStockRestore(
        order,
        tx,
        activeCorrelationId,
        isCuboOrder,
      );

      if (payment) {
        if (payment.status === PaymentStatus.APPROVED) {
          const isCuboPayment =
            payment.paymentMethod === PaymentMethod.CUBO ||
            payment.provider === PaymentProvider.CUBO ||
            (order as any).paymentMethod === PaymentMethod.CUBO;

          if (isCuboPayment) {
            if (options?.simulateGateway) {
              throw new BadRequestException({
                code: 'CUBO_SIMULATED_REFUND_FORBIDDEN',
                message:
                  'Los reembolsos de pagos CUBO no admiten simulación automática; requieren gestión manual controlada.',
              });
            }
            const idempotencyKey =
              options?.refundIdempotencyKey ||
              payment.refundIdempotencyKey ||
              `ref-key-${activeCorrelationId}-${order.id}`;

            payment.status = PaymentStatus.REFUND_PENDING;
            payment.refundPendingAt = new Date();
            payment.refundIdempotencyKey = idempotencyKey;
            payment.refundReason =
              reason ||
              `Solicitud de reembolso manual por cancelación de pedido CUBO ${order.orderNumber || order.id}`;
            payment.externalReference =
              payment.externalReference || activeCorrelationId;
            await tx.save(Payment, payment);
            paymentUpdatedStatus = PaymentStatus.REFUND_PENDING;
          } else {
          // BE-FIX-ORD-06: Desacoplamiento de stock físico y dinero.
          // El stock se restauró físicamente en el paso anterior.
          // El dinero no simula una devolución exitosa sin pasarela.
          const idempotencyKey =
            options?.refundIdempotencyKey ||
            payment.refundIdempotencyKey ||
            `ref-key-${activeCorrelationId}-${order.id}`;

          payment.status = PaymentStatus.REFUND_PENDING;
          payment.refundPendingAt = new Date();
          payment.refundIdempotencyKey = idempotencyKey;
          payment.refundReason =
            reason ||
            `Solicitud de reembolso por cancelación de pedido ${order.orderNumber || order.id}`;

          const simulation = options?.simulateGateway;
          const gatewayRef = options?.gatewayRefundConfirmation?.refundReference?.trim();
          if (simulation === 'FAIL') {
            payment.status = PaymentStatus.REFUND_FAILED;
            payment.refundFailedReason =
              'Pasarela externa rechazó el reembolso: Fondos insuficientes en cuenta de liquidación (Error 502)';
            paymentUpdatedStatus = PaymentStatus.REFUND_FAILED;
          } else if (
            gatewayRef &&
            !gatewayRef.toUpperCase().startsWith('GW_RF_')
          ) {
            payment.status = PaymentStatus.REFUNDED;
            payment.refundReference = gatewayRef;
            payment.refundedAt = new Date();
            payment.refundFailedReason = null;
            paymentUpdatedStatus = PaymentStatus.REFUNDED;
          } else {
            // Sin confirmación real de pasarela, jamás simular REFUNDED ni referencias gw_rf_*
            payment.status = PaymentStatus.REFUND_PENDING;
            payment.refundReference = null;
            payment.refundedAt = null;
            paymentUpdatedStatus = PaymentStatus.REFUND_PENDING;
          }
          payment.externalReference = payment.externalReference || activeCorrelationId;
          await tx.save(Payment, payment);
          }
        } else {
          payment.status = PaymentStatus.CANCELLED;
          payment.externalReference = payment.externalReference || activeCorrelationId;
          paymentUpdatedStatus = PaymentStatus.CANCELLED;
          await tx.save(Payment, payment);
        }
      } else if (typeof tx.update === 'function') {
        await tx.update(
          Payment,
          { orderId: order.id, status: PaymentStatus.PENDING },
          { status: PaymentStatus.CANCELLED },
        );
        paymentUpdatedStatus = PaymentStatus.CANCELLED;
      }
    }

    // 6. Mutación del estado y persistencia del historial con auditoría
    order.status = OrderStatus.CANCELLED;

    const auditReason =
      reason ||
      `Cancelación de pedido ejecutada por ${actorRole} [Estrategia: ${strategy}] [Estado Financiero: ${paymentUpdatedStatus || 'SIN_PAGO'}]`;

    const historyEntry = tx.create(OrderStatusHistory, {
      order,
      statusBefore: oldStatus,
      statusAfter: OrderStatus.CANCELLED,
      changedById: actorId,
      notes: maskSensitiveText(auditReason),
      correlationId: activeCorrelationId,
    });

    await tx.save(Order, order);
    await tx.save(OrderStatusHistory, historyEntry);

    return {
      order,
      compensationStrategy: strategy,
      restoredItemsCount,
      releasedReservationsCount,
      paymentUpdatedStatus,
      refundReference: payment?.refundReference || null,
      refundIdempotencyKey: payment?.refundIdempotencyKey || null,
      refundFailedReason: payment?.refundFailedReason || null,
      financialStatus: this.mapPaymentToFinancialStatus(payment),
      correlationId: activeCorrelationId,
    };
  }

  /**
   * Libera las reservas lógicas de un pedido (PAY_AT_STORE).
   * Operación estrictamente idempotente.
   */
  private async executeLogicalReservationRelease(
    orderId: string,
    tx: EntityManager,
    correlationId?: string,
  ): Promise<number> {
    let reservations: InventoryReservation[] = [];

    if (typeof tx.createQueryBuilder === 'function') {
      const qb = tx
        .createQueryBuilder(InventoryReservation, 'res')
        .where('res.orderId = :orderId', { orderId });

      if (typeof qb.orderBy === 'function') {
        qb.orderBy('res.id', 'ASC');
      }
      if (typeof qb.setLock === 'function') {
        qb.setLock('pessimistic_write');
      }
      reservations = await qb.getMany();
    } else if (typeof tx.find === 'function') {
      reservations = await tx.find(InventoryReservation, {
        where: { orderId },
      });
    }

    if (!reservations || reservations.length === 0) {
      return 0;
    }

    let releasedCount = 0;

    for (const res of reservations) {
      if (res.status === ReservationStatus.RELEASED) {
        continue;
      }

      if (res.status === ReservationStatus.CONSUMED) {
        throw new BadRequestException(
          `La reserva ${res.id} de la orden ${orderId} ya fue consumida en mostrador y no se puede liberar`,
        );
      }

      if (res.status === ReservationStatus.ACTIVE) {
        let inventory: Inventory | null = null;
        if (typeof tx.createQueryBuilder === 'function') {
          const qb = tx
            .createQueryBuilder(Inventory, 'inv')
            .where('inv.id = :id', { id: res.inventoryId });
          if (typeof qb.setLock === 'function') {
            qb.setLock('pessimistic_write');
          }
          inventory = await qb.getOne();
        } else if (typeof tx.findOne === 'function') {
          inventory = await tx.findOne(Inventory, {
            where: { id: res.inventoryId },
          });
        }

        if (inventory) {
          const currentReserved = Number(inventory.reserved || 0);
          inventory.reserved = Math.max(0, currentReserved - res.quantity);
          await tx.save(Inventory, inventory);
        }

        res.status = ReservationStatus.RELEASED;
        await tx.save(InventoryReservation, res);
        releasedCount++;

        const movement = tx.create(InventoryMovement, {
          type: MovementType.IN,
          quantity: res.quantity,
          stockBefore: inventory ? Number(inventory.stock) : 0,
          stockAfter: inventory ? Number(inventory.stock) : 0,
          notes: `Liberación lógica de reserva para orden ${orderId}${correlationId ? ` | CorrelationId: ${correlationId}` : ''}`,
          referenceId: orderId,
          channel: MovementChannel.ECOMMERCE,
          productId: res.productId,
        });
        await tx.save(InventoryMovement, movement);
      }
    }

    return releasedCount;
  }

  /**
   * Restaura el stock físico de cada variante (CARD).
   * Operación idempotente protegida contra doble restauración.
   */
  private async executePhysicalStockRestore(
    order: Order,
    tx: EntityManager,
    correlationId?: string,
    usePerItemIdempotency = false,
  ): Promise<number> {
    // Verificación de idempotencia previa: si ya existe movimiento IN de reversión para esta orden, no duplicar
    let existingRestoreMovement: any = null;
    if (typeof tx.findOne === 'function') {
      existingRestoreMovement = await tx.findOne(InventoryMovement, {
        where: {
          referenceId: order.id,
          type: MovementType.IN,
          channel: MovementChannel.ECOMMERCE,
        },
      });
    }

    if (existingRestoreMovement) {
      return 0; // Ya compensado previamente
    }

    let items = order.items;
    if (!items || items.length === 0) {
      if (typeof tx.find === 'function') {
        items = await tx.find(OrderItem, {
          where: { order: { id: order.id } },
          relations: ['product'],
        });
      }
    }

    if (!items || items.length === 0) {
      return 0;
    }

    let restoredCount = 0;

    for (const item of items) {
      const restockKey = item.id
        ? `order-restock:${order.id}:${item.id}`
        : null;
      if (usePerItemIdempotency && restockKey && typeof tx.findOne === 'function') {
        const alreadyRestoredItem = await tx.findOne(InventoryMovement, {
          where: { idempotencyKey: restockKey },
        });
        if (alreadyRestoredItem) {
          continue;
        }
      }

      let detail: InventoryDetail | null = null;

      if (item.sku) {
        if (typeof tx.createQueryBuilder === 'function') {
          const qb = tx
            .createQueryBuilder(InventoryDetail, 'detail')
            .where('detail.sku = :sku', { sku: item.sku });
          if (typeof qb.setLock === 'function') {
            qb.setLock('pessimistic_write');
          }
          detail = await qb.getOne();
        } else if (typeof tx.findOne === 'function') {
          detail = await tx.findOne(InventoryDetail, {
            where: { sku: item.sku },
          });
        }
      }

      if (!detail && item.product?.id) {
        const product = await tx.findOne(Product, {
          where: { id: item.product.id },
          relations: ['inventory'],
        });
        if (product?.inventory?.id) {
          detail = await tx.findOne(InventoryDetail, {
            where: {
              inventoryId: product.inventory.id,
              size: item.size || undefined,
              color: item.color || undefined,
            },
          });
        }
      }

      if (detail) {
        const stockBefore = Number(detail.stock || 0);
        detail.stock = stockBefore + item.quantity;
        await tx.save(InventoryDetail, detail);

        // Sincronizar agregado del maestro Inventory y estado de publicación
        await syncInventoryStockAndProduct(detail.inventoryId, tx);

        // Registro de auditoría Kardex de reversión física
        const movement = tx.create(InventoryMovement, {
          type: MovementType.IN,
          quantity: item.quantity,
          stockBefore,
          stockAfter: detail.stock,
          notes: `Reversión física por cancelación de orden ${order.orderNumber || order.id}${correlationId ? ` | CorrelationId: ${correlationId}` : ''}`,
          referenceId: order.id,
          referenceType: 'ORDER_CANCELLATION',
          idempotencyKey: restockKey,
          productVariantId: (item as any).variantId ?? null,
          channel: MovementChannel.ECOMMERCE,
          productId: item.product?.id || detail.inventoryId,
        });
        await tx.save(InventoryMovement, movement);
        restoredCount++;
      }
    }

    return restoredCount;
  }

  private resolveActorRole(
    actor: any,
  ): 'ADMIN' | 'CAJERO' | 'BODEGA' | 'CLIENTE' | 'OTHER' {
    if (!actor) return 'ADMIN';
    if (actor.type === 'CUSTOMER') return 'CLIENTE';

    const roles: string[] = [];
    if (Array.isArray(actor.roles)) {
      roles.push(
        ...actor.roles.map((r: any) =>
          typeof r === 'string' ? r : r?.name || '',
        ),
      );
    }
    if (actor.rol && typeof actor.rol === 'string') {
      roles.push(actor.rol);
    }
    if (actor.role) {
      roles.push(typeof actor.role === 'string' ? actor.role : actor.role?.name || '');
    }

    const norm = roles.map((r) => r.toUpperCase());
    if (norm.some((r) => r === 'CLIENTE' || r === 'CUSTOMER')) return 'CLIENTE';
    if (norm.some((r) => r === 'ADMIN' || r === 'SUPERADMIN' || r === 'ADMINISTRADOR')) return 'ADMIN';
    if (norm.some((r) => r === 'CAJERO' || r === 'CASHIER' || r === 'VENDEDOR')) return 'CAJERO';
    if (norm.some((r) => r === 'BODEGA' || r === 'WAREHOUSE' || r === 'EMPLEADO')) return 'BODEGA';

    return 'OTHER';
  }

  private mapPaymentToFinancialStatus(
    payment: Payment | null,
  ): 'UNPAID' | 'PAID' | 'REFUND_PENDING' | 'REFUNDED' | 'REFUND_FAILED' | 'VOIDED' {
    if (!payment) return 'UNPAID';
    switch (payment.status) {
      case PaymentStatus.APPROVED:
        return 'PAID';
      case PaymentStatus.REFUND_PENDING:
        return 'REFUND_PENDING';
      case PaymentStatus.REFUNDED:
        return 'REFUNDED';
      case PaymentStatus.REFUND_FAILED:
        return 'REFUND_FAILED';
      case PaymentStatus.PENDING:
        return 'UNPAID';
      default:
        return 'VOIDED';
    }
  }
}
