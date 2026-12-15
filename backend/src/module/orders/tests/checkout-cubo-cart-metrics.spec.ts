import { EntityManager } from 'typeorm';
import { CartItem } from '../../cart/entities/cart-item.entity';
import { Cart } from '../../cart/entities/cart.entity';
import { CartStatus } from '../../cart/enums/cart-status.enum';
import { Customer } from '../../customers/entities/customer.entity';
import { PaymentCompletionEvent } from '../../payments/interfaces/payment-completion.interface';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { Order } from '../entities/order.entity';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrderPaymentCompletionHandler } from '../services/order-payment-completion.handler';

describe('BE-CUBO-22: Carrito, métricas de cliente y recuperación de compra', () => {
  function createMockEntityManager(state: {
    order: Partial<Order>;
    customer?: Partial<Customer> | null;
    cart?: Partial<Cart> | null;
    cartItems: Array<{
      id: string;
      cartId: string;
      variantId: string;
      quantity: number;
    }>;
  }) {
    const savedCustomers: Array<Partial<Customer>> = [];
    const savedOrders: Array<Partial<Order>> = [];
    const savedCartItems: Array<any> = [];
    const deletedCartItemIds: string[] = [];

    const tx = {
      findOne: jest.fn(async (entity: unknown, options: any) => {
        if (entity === Order) {
          return options?.where?.id === state.order.id ? state.order : null;
        }
        if (entity === Customer) {
          return state.customer && options?.where?.id === state.customer.id
            ? state.customer
            : null;
        }
        if (entity === Cart) {
          if (!state.cart) return null;
          if (
            options?.where?.id &&
            options.where.id === state.cart.id &&
            (!options.where.status || options.where.status === state.cart.status)
          ) {
            return state.cart;
          }
          if (
            options?.where?.customerId &&
            options.where.customerId === state.cart.customerId &&
            (!options.where.status || options.where.status === state.cart.status)
          ) {
            return state.cart;
          }
          return null;
        }
        if (entity === CartItem) {
          const cartId = options?.where?.cartId ?? options?.where?.cart?.id;
          const variantId = options?.where?.variantId;
          return (
            state.cartItems.find(
              (item) => item.cartId === cartId && item.variantId === variantId,
            ) ?? null
          );
        }
        return null;
      }),
      save: jest.fn(async (entity: unknown, data?: any) => {
        if (entity === Customer) {
          Object.assign(state.customer!, data);
          savedCustomers.push({ ...state.customer });
          return state.customer;
        }
        if (entity === Order) {
          Object.assign(state.order, data);
          savedOrders.push({ ...state.order });
          return state.order;
        }
        if (entity === CartItem) {
          const target = state.cartItems.find((i) => i.id === data.id);
          if (target) {
            target.quantity = data.quantity;
          }
          savedCartItems.push({ ...data });
          return data;
        }
        return data;
      }),
      delete: jest.fn(async (entity: unknown, criteria: any) => {
        if (entity === CartItem && criteria?.id) {
          const idx = state.cartItems.findIndex((i) => i.id === criteria.id);
          if (idx >= 0) {
            deletedCartItemIds.push(state.cartItems[idx].id);
            state.cartItems.splice(idx, 1);
          }
        }
        return { affected: 1 };
      }),
      create: jest.fn((_entity: unknown, data: any) => data),
      insert: jest.fn(async (_entity: unknown, _data: any) => ({})),
    } as unknown as EntityManager;

    return {
      tx,
      savedCustomers,
      savedOrders,
      savedCartItems,
      deletedCartItemIds,
    };
  }

  function createHandler() {
    const inventoryCoordinator = {
      consumeOrderReservations: jest.fn().mockResolvedValue(undefined),
      releaseOrderReservations: jest.fn().mockResolvedValue(undefined),
    };
    const outboxService = {
      enqueue: jest.fn().mockResolvedValue(undefined),
    };
    const handler = new OrderPaymentCompletionHandler(
      undefined,
      inventoryCoordinator as any,
      outboxService as any,
    );
    return { handler, inventoryCoordinator, outboxService };
  }

  it('1. Checkout pendiente / evento no aprobado conserva CartItem y NO incrementa métricas del cliente', async () => {
    const cartItems = [
      {
        id: 'ci-1',
        cartId: 'cart-1',
        variantId: 'var-1',
        quantity: 2,
      },
    ];
    const customer: Partial<Customer> = {
      id: 'cust-1',
      totalOrders: 3,
      totalSpent: '150.00',
      lastOrderAt: null,
    };
    const order: Partial<Order> = {
      id: 'order-1',
      orderNumber: 'ORD-001',
      customerId: 'cust-1',
      status: OrderStatus.NEW,
      totalAmount: '45.00',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.CART,
        cartId: 'cart-1',
        purchasedCartItems: [
          { variantId: 'var-1', productId: 'prod-1', quantity: 2 },
        ],
      },
    };
    const { tx, deletedCartItemIds, savedCustomers } = createMockEntityManager({
      order,
      customer,
      cart: { id: 'cart-1', customerId: 'cust-1', status: CartStatus.ACTIVE },
      cartItems,
    });
    const { handler } = createHandler();

    await handler.onPaymentCompleted({
      orderId: 'order-1',
      paymentId: 'pay-1',
      attemptId: 'att-1',
      status: 'REJECTED',
      reason: 'DECLINED',
      manager: tx,
    });

    expect(cartItems).toHaveLength(1);
    expect(cartItems[0].quantity).toBe(2);
    expect(deletedCartItemIds).toHaveLength(0);
    expect(savedCustomers).toHaveLength(0);
    expect(customer.totalOrders).toBe(3);
    expect(customer.totalSpent).toBe('150.00');
    expect(order.customerMetricsCountedAt).toBeNull();
  });

  it('2. Confirmación APPROVED quirúrgica: descuenta solo líneas/cantidades compradas y preserva nuevos artículos o cantidad extra', async () => {
    const cartItems = [
      {
        id: 'ci-1',
        cartId: 'cart-1',
        variantId: 'var-1',
        quantity: 2, // Compró 2 -> debe eliminarse
      },
      {
        id: 'ci-2',
        cartId: 'cart-1',
        variantId: 'var-2',
        quantity: 3, // Compró 1, luego subió a 3 -> debe quedar en 2
      },
      {
        id: 'ci-3',
        cartId: 'cart-1',
        variantId: 'var-3',
        quantity: 1, // Agregado después del checkout -> debe quedar intacto
      },
    ];
    const customer: Partial<Customer> = {
      id: 'cust-1',
      totalOrders: 1,
      totalSpent: '20.00',
      lastOrderAt: null,
    };
    const order: Partial<Order> = {
      id: 'order-2',
      orderNumber: 'ORD-002',
      customerId: 'cust-1',
      status: OrderStatus.NEW,
      totalAmount: '55.50',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.CART,
        cartId: 'cart-1',
        purchasedCartItems: [
          { variantId: 'var-1', productId: 'prod-1', quantity: 2 },
          { variantId: 'var-2', productId: 'prod-2', quantity: 1 },
        ],
      },
    };
    const { tx, deletedCartItemIds } = createMockEntityManager({
      order,
      customer,
      cart: { id: 'cart-1', customerId: 'cust-1', status: CartStatus.ACTIVE },
      cartItems,
    });
    const { handler, inventoryCoordinator, outboxService } = createHandler();

    const approvedEvent: PaymentCompletionEvent = {
      orderId: 'order-2',
      paymentId: 'pay-2',
      attemptId: 'att-2',
      status: 'APPROVED',
      correlationId: 'corr-2',
      manager: tx,
    };
    await handler.onPaymentCompleted(approvedEvent);

    expect(inventoryCoordinator.consumeOrderReservations).toHaveBeenCalledWith(
      'order-2',
      tx,
      'corr-2',
    );
    expect(deletedCartItemIds).toEqual(['ci-1']);
    expect(cartItems).toEqual([
      { id: 'ci-2', cartId: 'cart-1', variantId: 'var-2', quantity: 2 },
      { id: 'ci-3', cartId: 'cart-1', variantId: 'var-3', quantity: 1 },
    ]);
    expect(customer.totalOrders).toBe(2);
    expect(customer.totalSpent).toBe('75.50');
    expect(customer.lastOrderAt).toBeInstanceOf(Date);
    expect(order.customerMetricsCountedAt).toBeInstanceOf(Date);
    expect(outboxService.enqueue).toHaveBeenCalledTimes(1);
    expect(tx.save).toHaveBeenCalledWith(
      OrderStatusHistory,
      expect.objectContaining({
        orderId: 'order-2',
        statusAfter: OrderStatus.PENDING,
      }),
    );
  });

  it('3. Orden BUY_NOW confirmada NO altera ni elimina ningún CartItem del carrito activo', async () => {
    const cartItems = [
      {
        id: 'ci-1',
        cartId: 'cart-1',
        variantId: 'var-1',
        quantity: 2,
      },
    ];
    const customer: Partial<Customer> = {
      id: 'cust-1',
      totalOrders: 0,
      totalSpent: '0.00',
      lastOrderAt: null,
    };
    const order: Partial<Order> = {
      id: 'order-3',
      orderNumber: 'ORD-003',
      customerId: 'cust-1',
      status: OrderStatus.NEW,
      totalAmount: '30.00',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.BUY_NOW,
        cartId: null,
        purchasedCartItems: [],
      },
    };
    const { tx, deletedCartItemIds } = createMockEntityManager({
      order,
      customer,
      cart: { id: 'cart-1', customerId: 'cust-1', status: CartStatus.ACTIVE },
      cartItems,
    });
    const { handler } = createHandler();

    await handler.onPaymentCompleted({
      orderId: 'order-3',
      paymentId: 'pay-3',
      attemptId: 'att-3',
      status: 'APPROVED',
      manager: tx,
    });

    expect(deletedCartItemIds).toHaveLength(0);
    expect(cartItems).toEqual([
      { id: 'ci-1', cartId: 'cart-1', variantId: 'var-1', quantity: 2 },
    ]);
    expect(customer.totalOrders).toBe(1);
    expect(customer.totalSpent).toBe('30.00');
  });

  it('4. Idempotencia ante webhook duplicado y aislamiento de invitado (customerId == null)', async () => {
    const customer: Partial<Customer> = {
      id: 'cust-1',
      totalOrders: 5,
      totalSpent: '100.00',
      lastOrderAt: null,
    };
    const order: Partial<Order> = {
      id: 'order-4',
      orderNumber: 'ORD-004',
      customerId: 'cust-1',
      status: OrderStatus.NEW,
      totalAmount: '25.00',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.BUY_NOW,
        cartId: null,
        purchasedCartItems: [],
      },
    };
    const { tx } = createMockEntityManager({
      order,
      customer,
      cart: null,
      cartItems: [],
    });
    const { handler } = createHandler();

    await handler.onPaymentCompleted({
      orderId: 'order-4',
      paymentId: 'pay-4',
      attemptId: 'att-4',
      status: 'APPROVED',
      manager: tx,
    });
    // Segundo disparo concurrente / duplicado sobre la misma orden ya contabilizada
    await handler.onPaymentCompleted({
      orderId: 'order-4',
      paymentId: 'pay-4',
      attemptId: 'att-4',
      status: 'APPROVED',
      manager: tx,
    });

    expect(customer.totalOrders).toBe(6);
    expect(customer.totalSpent).toBe('125.00');

    // Orden de invitado (customerId == null) no toca métricas de ningún cliente
    const guestOrder: Partial<Order> = {
      id: 'order-guest',
      orderNumber: 'ORD-005',
      customerId: null,
      status: OrderStatus.NEW,
      totalAmount: '40.00',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.BUY_NOW,
        cartId: null,
        purchasedCartItems: [],
      },
    };
    const guestCtx = createMockEntityManager({
      order: guestOrder,
      customer: null,
      cart: null,
      cartItems: [],
    });

    await handler.onPaymentCompleted({
      orderId: 'order-guest',
      paymentId: 'pay-guest',
      attemptId: 'att-guest',
      status: 'APPROVED',
      manager: guestCtx.tx,
    });

    expect(guestCtx.savedCustomers).toHaveLength(0);
    expect(guestOrder.customerMetricsCountedAt).toBeNull();
  });

  it('5. Pago expirado libera reservas pero conserva intactos los artículos del carrito para reintento', async () => {
    const cartItems = [
      {
        id: 'ci-1',
        cartId: 'cart-1',
        variantId: 'var-1',
        quantity: 2,
      },
    ];
    const order: Partial<Order> = {
      id: 'order-5',
      orderNumber: 'ORD-006',
      customerId: 'cust-1',
      status: OrderStatus.NEW,
      totalAmount: '45.00',
      customerMetricsCountedAt: null,
      contactSnapshot: {
        checkoutSource: CheckoutSource.CART,
        cartId: 'cart-1',
        purchasedCartItems: [
          { variantId: 'var-1', productId: 'prod-1', quantity: 2 },
        ],
      },
    };
    const { tx, deletedCartItemIds } = createMockEntityManager({
      order,
      customer: null,
      cart: { id: 'cart-1', customerId: 'cust-1', status: CartStatus.ACTIVE },
      cartItems,
    });
    const { handler, inventoryCoordinator } = createHandler();

    await handler.onPaymentCompleted({
      orderId: 'order-5',
      paymentId: 'pay-5',
      attemptId: 'att-5',
      status: 'REJECTED',
      reason: 'EXPIRED',
      correlationId: 'corr-5',
      manager: tx,
    });

    expect(inventoryCoordinator.releaseOrderReservations).toHaveBeenCalledWith(
      'order-5',
      tx,
      'corr-5',
    );
    expect(deletedCartItemIds).toHaveLength(0);
    expect(cartItems).toEqual([
      { id: 'ci-1', cartId: 'cart-1', variantId: 'var-1', quantity: 2 },
    ]);
  });
});
