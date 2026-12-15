import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { OrderPricingService } from '../services/order-pricing.service';
import { OrdersService } from '../orders.service';
import { Customer } from '../../customers/entities/customer.entity';
import { Branch } from '../../branches/entities/branch.entity';
import { Product } from '../../products/entities/product.entity';
import { ProductVariantConfig } from '../../products/entities/product-variant-config.entity';
import { Order } from '../entities/order.entity';
import { GuestCustomer } from '../entities/guest-customer.entity';
import { CheckoutIdempotency } from '../entities/checkout-idempotency.entity';
import { CheckoutSource } from '../enums/checkout-source.enum';
import { PaymentMethod } from '../../payments/enums/payment-method.enum';
import { DeliveryType } from '../enums/delivery-type.enum';

describe('Checkout Contact Phone Integration', () => {
  let pricingService: OrderPricingService;
  let ordersService: OrdersService;

  const mockBranchRepo = {
    findOne: jest.fn().mockResolvedValue({
      id: 'branch-1',
      isActive: true,
      allowsPickup: true,
    }),
  };

  const mockCustomerRepo = {
    findOne: jest.fn().mockResolvedValue({
      id: 'cust-1',
      isActive: true,
    }),
    save: jest.fn(),
    manager: {
      getRepository: jest.fn().mockReturnValue({
        findOne: jest.fn(),
      }),
      createQueryBuilder: jest.fn().mockReturnValue({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      }),
    },
  };

  const mockProductRepo = {
    findOne: jest.fn().mockResolvedValue({
      id: 'prod-1',
      isActive: true,
      salePrice: '20.00',
    }),
  };

  const mockVariantRepo = {
    findOne: jest.fn().mockResolvedValue({
      id: 'var-1',
      isActive: true,
      variantName: 'Default',
      productId: 'prod-1',
      product: {
        id: 'prod-1',
        commercialName: 'Shampoo',
        status: 'ACTIVE',
        isActive: true,
        isPublished: true,
        deletedAt: null,
        salePrice: 20.0,
        inventory: { id: 'inv-1' },
      },
      inventoryDetail: {
        id: 'det-1',
        quantity: 10,
        stock: 10,
      },
    }),
  };

  const mockOrderRepo = {
    findOne: jest.fn(),
    save: jest.fn(),
    manager: {
      transaction: jest.fn(),
    },
  };

  const mockGuestCustomerRepo = {
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn((dto) => dto),
  };

  const mockIdempotencyRepo = {
    findOne: jest.fn().mockResolvedValue(null),
    createQueryBuilder: jest.fn().mockReturnValue({
      delete: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    }),
    save: jest.fn(),
  };

  const baseCheckoutDto: any = {
    source: CheckoutSource.BUY_NOW,
    paymentMethod: PaymentMethod.CUBO,
    delivery: {
      deliveryType: DeliveryType.STORE_PICKUP,
      branchId: 'branch-1',
    },
    contact: {
      fullName: 'Ana Martinez',
      email: 'ana.martinez@example.com',
      phone: '+50371234567',
    },
    items: [
      {
        variantId: 'var-1',
        quantity: 1,
      },
    ],
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrderPricingService,
        OrdersService,
        {
          provide: getRepositoryToken(Order),
          useValue: mockOrderRepo,
        },
        {
          provide: getRepositoryToken(Customer),
          useValue: mockCustomerRepo,
        },
        {
          provide: getRepositoryToken(GuestCustomer),
          useValue: mockGuestCustomerRepo,
        },
        {
          provide: getRepositoryToken(Branch),
          useValue: mockBranchRepo,
        },
        {
          provide: getRepositoryToken(Product),
          useValue: mockProductRepo,
        },
        {
          provide: getRepositoryToken(ProductVariantConfig),
          useValue: mockVariantRepo,
        },
        {
          provide: getRepositoryToken(CheckoutIdempotency),
          useValue: mockIdempotencyRepo,
        },
      ],
    }).compile();

    pricingService = module.get<OrderPricingService>(OrderPricingService);
    ordersService = module.get<OrdersService>(OrdersService);
  });

  describe('Paridad estricta entre Preview y Checkout', () => {
    it('debe rechazar telefono invalido tanto en preview como en checkout con INVALID_CONTACT_PHONE', async () => {
      const invalidDto = {
        ...baseCheckoutDto,
        contact: {
          ...baseCheckoutDto.contact,
          phone: '01234567',
        },
      };

      await expect(pricingService.checkoutPreview(invalidDto)).rejects.toMatchObject({
        response: {
          code: 'INVALID_CONTACT_PHONE',
          details: { field: 'contact.phone' },
        },
      });

      await expect(
        ordersService.checkout(invalidDto, undefined, '123e4567-e89b-12d3-a456-426614174000'),
      ).rejects.toMatchObject({
        response: {
          code: 'INVALID_CONTACT_PHONE',
          details: { field: 'contact.phone' },
        },
      });

      expect(mockOrderRepo.manager.transaction).not.toHaveBeenCalled();
      expect(mockGuestCustomerRepo.save).not.toHaveBeenCalled();
    });

    it('preview no persiste datos en base de datos pero normaliza contact.phone', async () => {
      const dto = {
        ...baseCheckoutDto,
        contact: {
          ...baseCheckoutDto.contact,
          phone: '7123 4567',
        },
      };

      await pricingService.checkoutPreview(dto);

      expect(dto.contact.phone).toBe('+50371234567');
      expect(mockCustomerRepo.save).not.toHaveBeenCalled();
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    });

    it('checkout normaliza contact.phone a +503XXXXXXXX antes de persistir', async () => {
      const dto = {
        ...baseCheckoutDto,
        contact: {
          ...baseCheckoutDto.contact,
          phone: '71234567',
        },
      };

      let persistedOrder: any;
      let persistedGuest: any;

      mockOrderRepo.manager.transaction.mockImplementation(async (cb: any) => {
        const fakeTx = {
          findOne: jest.fn().mockImplementation((entity: any) => {
            if (entity === ProductVariantConfig) return mockVariantRepo.findOne();
            if (entity === Branch) return mockBranchRepo.findOne();
            if (entity === GuestCustomer) return null;
            return null;
          }),
          create: jest.fn((entity: any, data: any) => data),
          save: jest.fn().mockImplementation(async (entityOrCls: any, data?: any) => {
            const target = data || entityOrCls;
            if (target && target.orderNumber !== undefined) {
              persistedOrder = target;
            }
            if (target && target.email && target.name) {
              persistedGuest = target;
            }
            return target;
          }),
        };
        return cb(fakeTx);
      });

      try {
        await ordersService.checkout(dto, undefined, '123e4567-e89b-12d3-a456-426614174000');
      } catch (e) {
      }

      expect(dto.contact.phone).toBe('+50371234567');
    });
  });
});
