import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Test, TestingModule } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CheckoutDto } from '../dto/checkout.dto';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { DeliveryType } from '../enums/delivery-type.enum';
import { OrderErrorCode } from '../enums/order-error-code.enum';
import { DeliveryMethod } from '../enums/delivery-method.enum';
import { OrderStatus } from '../enums/order-status.enum';
import { OrdersService } from '../orders.service';
import { OrderPricingService } from '../services/order-pricing.service';
import { Order } from '../entities/order.entity';
import { OrderItem } from '../entities/order-item.entity';
import { OrderDelivery } from '../entities/order-delivery.entity';
import { OrderStatusHistory } from '../entities/order-status-history.entity';
import { CheckoutIdempotency } from '../entities/checkout-idempotency.entity';
import { Payment } from '../../payments/entities/payment.entity';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { PaymentProvider } from '../../payments/enums/payment-provider.enum';
import { PaymentStatus } from '../../payments/enums/payment-status.enum';
import { Product } from '../../products/entities/product.entity';
import { ProductVariantConfig } from '../../products/entities/product-variant-config.entity';
import { Inventory } from '../../inventory/entities/inventory.entity';
import { InventoryDetail } from '../../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../../inventory/entities/inventory-movement.entity';
import { InventoryReservation } from '../../inventory/entities/inventory-reservation.entity';
import { Cart } from '../../cart/entities/cart.entity';
import { CartItem } from '../../cart/entities/cart-item.entity';
import { Branch } from '../../branches/entities/branch.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { GuestCustomer } from '../entities/guest-customer.entity';
import { PosCheckoutDto } from '../../sales/dto/pos-checkout.dto';
import { PosPaymentMethod } from '../../sales/enums/pos-payment-method.enum';

describe('BE-CUBO-11: Restricción del checkout E-commerce exclusivamente a CUBO', () => {
  const validationPipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  const validBasePayload = {
    source: CheckoutSource.BUY_NOW,
    paymentMethod: PaymentMethod.CUBO,
    delivery: {
      deliveryType: DeliveryType.HOME_DELIVERY,
      departmentId: '06',
      districtId: '0614',
      city: 'San Salvador Centro',
      addressLine: 'Colonia Escalon 123',
    },
    contact: {
      fullName: 'Ana Martinez',
      email: 'ana.martinez@example.com',
      phone: '+50371234567',
    },
    items: [
      {
        variantId: '11111111-1111-4111-8111-111111111111',
        quantity: 1,
      },
    ],
  };

  describe('1. Contrato público CheckoutDto y ValidationPipe', () => {
    it('acepta PaymentMethod.CUBO con HOME_DELIVERY y BUY_NOW', async () => {
      const dto = await validationPipe.transform(validBasePayload, {
        type: 'body',
        metatype: CheckoutDto,
      });

      expect(dto).toBeInstanceOf(CheckoutDto);
      expect(dto.paymentMethod).toBe(PaymentMethod.CUBO);
    });

    it('acepta PaymentMethod.CUBO con STORE_PICKUP y source CART', async () => {
      const dto = await validationPipe.transform(
        {
          source: CheckoutSource.CART,
          paymentMethod: PaymentMethod.CUBO,
          delivery: {
            deliveryType: DeliveryType.STORE_PICKUP,
            branchId: '22222222-2222-4222-8222-222222222222',
          },
          contact: validBasePayload.contact,
        },
        {
          type: 'body',
          metatype: CheckoutDto,
        },
      );

      expect(dto.paymentMethod).toBe(PaymentMethod.CUBO);
      expect(dto.delivery.deliveryType).toBe(DeliveryType.STORE_PICKUP);
    });

    it('asigna PaymentMethod.CUBO por defecto cuando paymentMethod se omite', async () => {
      const { paymentMethod: _omitted, ...withoutPaymentMethod } =
        validBasePayload;
      const dto = await validationPipe.transform(withoutPaymentMethod, {
        type: 'body',
        metatype: CheckoutDto,
      });

      expect(dto.paymentMethod).toBe(PaymentMethod.CUBO);
    });

    it.each([PaymentMethod.CARD, 'CASH', 'INVALID'])(
      'rechaza método de pago %s en CheckoutDto',
      async (invalidMethod) => {
        await expect(
          validationPipe.transform(
            {
              ...validBasePayload,
              paymentMethod: invalidMethod,
            },
            {
              type: 'body',
              metatype: CheckoutDto,
            },
          ),
        ).rejects.toThrow(BadRequestException);
      },
    );

    it('rechaza PAY_AT_STORE con HOME_DELIVERY en CheckoutDto y lo acepta con STORE_PICKUP', async () => {
      await expect(
        validationPipe.transform(
          {
            ...validBasePayload,
            paymentMethod: PaymentMethod.PAY_AT_STORE,
          },
          {
            type: 'body',
            metatype: CheckoutDto,
          },
        ),
      ).rejects.toThrow(BadRequestException);

      const pickupDto = await validationPipe.transform(
        {
          ...validBasePayload,
          paymentMethod: PaymentMethod.PAY_AT_STORE,
          delivery: {
            deliveryType: DeliveryType.STORE_PICKUP,
            branchId: '22222222-2222-4222-8222-222222222222',
          },
        },
        {
          type: 'body',
          metatype: CheckoutDto,
        },
      );
      expect(pickupDto.paymentMethod).toBe(PaymentMethod.PAY_AT_STORE);
    });

    it.each([
      { simulateSuccess: true },
      { simulateSuccess: false },
      { card: { cardHolder: 'Ana', cardNumber: '4111', cvv: '123' } },
      { cardNumber: '4111' },
      { cvv: '123' },
      { cardHolder: 'Ana Martinez' },
      { month: '12' },
      { year: '2030' },
    ])(
      'rechaza propiedades prohibidas de tarjeta o simulación (%o) vía forbidNonWhitelisted',
      async (forbiddenExtra) => {
        await expect(
          validationPipe.transform(
            {
              ...validBasePayload,
              ...forbiddenExtra,
            },
            {
              type: 'body',
              metatype: CheckoutDto,
            },
          ),
        ).rejects.toThrow(BadRequestException);
      },
    );
  });

  describe('2. Defensa en profundidad en OrdersService y OrderPricingService', () => {
    let ordersService: OrdersService;
    let pricingService: OrderPricingService;
    let mockOrderRepo: any;

    const emptyRepo = () => ({
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((v) => v),
      save: jest.fn(async (v) => v),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    });

    beforeEach(async () => {
      mockOrderRepo = {
        ...emptyRepo(),
        manager: {
          transaction: jest.fn(),
        },
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          OrdersService,
          OrderPricingService,
          { provide: getRepositoryToken(Order), useValue: mockOrderRepo },
          { provide: getRepositoryToken(OrderItem), useValue: emptyRepo() },
          { provide: getRepositoryToken(OrderDelivery), useValue: emptyRepo() },
          {
            provide: getRepositoryToken(OrderStatusHistory),
            useValue: emptyRepo(),
          },
          { provide: getRepositoryToken(Payment), useValue: emptyRepo() },
          { provide: getRepositoryToken(Product), useValue: emptyRepo() },
          {
            provide: getRepositoryToken(ProductVariantConfig),
            useValue: emptyRepo(),
          },
          { provide: getRepositoryToken(Inventory), useValue: emptyRepo() },
          { provide: getRepositoryToken(InventoryDetail), useValue: emptyRepo() },
          {
            provide: getRepositoryToken(InventoryMovement),
            useValue: emptyRepo(),
          },
          {
            provide: getRepositoryToken(InventoryReservation),
            useValue: emptyRepo(),
          },
          { provide: getRepositoryToken(Cart), useValue: emptyRepo() },
          { provide: getRepositoryToken(CartItem), useValue: emptyRepo() },
          { provide: getRepositoryToken(Branch), useValue: emptyRepo() },
          { provide: getRepositoryToken(Customer), useValue: emptyRepo() },
          { provide: getRepositoryToken(GuestCustomer), useValue: emptyRepo() },
          {
            provide: getRepositoryToken(CheckoutIdempotency),
            useValue: emptyRepo(),
          },
        ],
      }).compile();

      ordersService = module.get(OrdersService);
      pricingService = module.get(OrderPricingService);
    });

    it.each([
      { paymentMethod: PaymentMethod.CARD },
      { paymentMethod: PaymentMethod.CUBO, simulateSuccess: true },
      { paymentMethod: PaymentMethod.CUBO, card: { cvv: '123' } },
      { paymentMethod: PaymentMethod.CUBO, cardNumber: '4111' },
      { paymentMethod: PaymentMethod.CUBO, cvv: '123' },
    ])(
      'OrdersService.checkout rechaza %o con BadRequestException PAYMENT_METHOD_NOT_ALLOWED',
      async (override) => {
        await expect(
          ordersService.checkout(
            { ...validBasePayload, ...override } as any,
            undefined,
            '33333333-3333-4333-8333-333333333333',
          ),
        ).rejects.toMatchObject({
          response: {
            code: OrderErrorCode.PAYMENT_METHOD_NOT_ALLOWED,
          },
        });
      },
    );

    it('OrdersService.checkout rechaza PAY_AT_STORE con HOME_DELIVERY con PAY_AT_STORE_REQUIRES_STORE_PICKUP', async () => {
      await expect(
        ordersService.checkout(
          { ...validBasePayload, paymentMethod: PaymentMethod.PAY_AT_STORE } as any,
          undefined,
          '33333333-3333-4333-8333-333333333333',
        ),
      ).rejects.toMatchObject({
        response: {
          code: OrderErrorCode.PAY_AT_STORE_REQUIRES_STORE_PICKUP,
        },
      });
    });

    it.each([
      { paymentMethod: PaymentMethod.CARD },
      { paymentMethod: PaymentMethod.CUBO, simulateSuccess: true },
      { paymentMethod: PaymentMethod.CUBO, card: {} },
    ])(
      'OrderPricingService.checkoutPreview rechaza %o con BadRequestException PAYMENT_METHOD_NOT_ALLOWED',
      async (override) => {
        await expect(
          pricingService.checkoutPreview({
            ...validBasePayload,
            ...override,
          } as any),
        ).rejects.toMatchObject({
          response: {
            code: OrderErrorCode.PAYMENT_METHOD_NOT_ALLOWED,
          },
        });
      },
    );

    it('OrdersService.create rechaza métodos distintos a CUBO con PAYMENT_METHOD_NOT_ALLOWED', async () => {
      await expect(
        ordersService.create({
          deliveryMethod: DeliveryMethod.HOME_DELIVERY,
          paymentMethod: PaymentMethod.CARD,
          items: [{ productId: 'prod-1', quantity: 1 }],
        } as any),
      ).rejects.toMatchObject({
        response: {
          code: OrderErrorCode.PAYMENT_METHOD_NOT_ALLOWED,
        },
      });
    });

    it('OrdersService.findOne lee órdenes históricas con CARD y PAY_AT_STORE sin fallar', async () => {
      const historicalCardOrder = {
        id: 'hist-card-1',
        orderNumber: 'ORD-HIST-1',
        status: OrderStatus.DELIVERED,
        paymentMethod: PaymentMethod.CARD,
        payment: {
          id: 'pay-hist-1',
          paymentMethod: PaymentMethod.CARD,
          provider: PaymentProvider.INTERNAL,
          status: PaymentStatus.APPROVED,
        },
      };
      const historicalPayAtStoreOrder = {
        id: 'hist-pas-1',
        orderNumber: 'ORD-HIST-2',
        status: OrderStatus.NEW,
        paymentMethod: PaymentMethod.PAY_AT_STORE,
        payment: {
          id: 'pay-hist-2',
          paymentMethod: PaymentMethod.PAY_AT_STORE,
          provider: PaymentProvider.INTERNAL,
          status: PaymentStatus.PENDING,
        },
      };

      mockOrderRepo.findOne
        .mockResolvedValueOnce(historicalCardOrder)
        .mockResolvedValueOnce(historicalPayAtStoreOrder);

      const cardRes = await ordersService.findOne('hist-card-1');
      const pasRes = await ordersService.findOne('hist-pas-1');

      expect(cardRes.paymentMethod).toBe(PaymentMethod.CARD);
      expect(pasRes.paymentMethod).toBe(PaymentMethod.PAY_AT_STORE);
    });
  });

  describe('3. No regresión en POS (PosCheckoutDto)', () => {
    it('PosCheckoutDto sigue aceptando CASH y CARD sin afectación', async () => {
      for (const method of [PosPaymentMethod.CASH, PosPaymentMethod.CARD]) {
        const dto = plainToInstance(PosCheckoutDto, {
          paymentMethod: method,
          amountReceived: method === PosPaymentMethod.CASH ? 50 : undefined,
          items: [
            {
              itemType: 'PRODUCT',
              productId: '55555555-5555-4555-8555-555555555555',
              variantId: '44444444-4444-4444-8444-444444444444',
              quantity: 1,
            },
          ],
        });
        const errors = await validate(dto);
        expect(errors).toHaveLength(0);
      }
    });
  });
});
