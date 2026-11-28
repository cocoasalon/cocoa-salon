import { Test, TestingModule } from '@nestjs/testing';
import {
  ValidationPipe,
  BadRequestException,
  HttpStatus,
} from '@nestjs/common';
import { PosSalesController } from './pos-sales.controller';
import { PosSalesService } from './sales.service';
import { CreatePosSaleDto } from './dto/create-pos-sale.dto';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { PosSaleResponseDto } from './dto/pos-sale-response.dto';
import { PosCheckoutResponseDto } from './dto/pos-checkout-response.dto';
import { PosItemType } from './enums/pos-item-type.enum';
import { PosPaymentMethod } from './enums/pos-payment-method.enum';
import { TaxClassification } from './enums/tax-classification.enum';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { UsersService } from '../users/users.service';

describe('PosSalesController', () => {
  let controller: PosSalesController;
  let service: PosSalesService;

  const mockSaleResponse: PosSaleResponseDto = {
    id: 'sale-uuid-1',
    saleNumber: 'SALE-1001',
    branchId: null,
    customerId: null,
    summary: {
      subtotal: 35.0,
      discount: 0.0,
      taxableBase: 30.97,
      taxIncluded: 4.03,
      exemptAmount: 0.0,
      nonSubjectAmount: 0.0,
      total: 35.0,
    },
    subtotalAmount: 35.0,
    discountPercentage: 0,
    discountAmount: 0,
    taxableBase: 30.97,
    taxIncluded: 4.03,
    totalAmount: 35.0,
    status: 'COMPLETED',
    createdAt: new Date(),
    details: [
      {
        id: 'det-1',
        itemType: PosItemType.SERVICE,
        productId: null,
        variantId: null,
        serviceId: 'serv-uuid-1',
        itemName: 'Mantenimiento Preventivo',
        sku: null,
        unitPrice: 35.0,
        quantity: 1,
        originalSubtotal: 35.0,
        discountAmount: 0,
        subtotal: 35.0,
        taxClassification: TaxClassification.TAXABLE,
        taxableBase: 30.97,
        taxIncluded: 4.03,
        notes: 'Notas de servicio',
        createdAt: new Date(),
      },
    ],
  };

  const mockCheckoutResponse: PosCheckoutResponseDto = {
    ...mockSaleResponse,
    paymentMethod: PosPaymentMethod.CASH,
    dteType: '01',
    amountReceived: 50.0,
    change: 15.0,
  };

  const mockPosSalesService = {
    createSale: jest.fn().mockResolvedValue(mockSaleResponse),
    processCheckout: jest.fn().mockResolvedValue(mockCheckoutResponse),
  };

  const mockUsersService = {
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PosSalesController],
      providers: [
        {
          provide: PosSalesService,
          useValue: mockPosSalesService,
        },
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<PosSalesController>(PosSalesController);
    service = module.get<PosSalesService>(PosSalesService);
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('POST /api/v1/pos/sales', () => {
    it('debe procesar una venta POS con ítems de servicio y retornar el resumen del ticket', async () => {
      const dto: CreatePosSaleDto = {
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
            notes: 'Notas de servicio',
          },
        ],
      };

      const mockUser = {
        id: 'user-uuid-1',
        permissions: ['pos.sales.create', 'pos.discounts.apply'],
      };
      const result = await controller.create(dto, mockUser);

      expect(result).toEqual({ data: mockSaleResponse });
      expect(service.createSale).toHaveBeenCalledWith(dto, 'user-uuid-1', [
        'pos.sales.create',
        'pos.discounts.apply',
      ]);
    });
  });

  describe('POST /api/v1/pos/sales/checkout', () => {
    it('debe orquestar el checkout completo en POS con pago en efectivo y cálculo de vuelto', async () => {
      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
            notes: 'Notas de servicio',
          },
        ],
      };

      const mockUser = {
        id: 'user-uuid-1',
        permissions: ['pos.sales.create', 'pos.checkout.execute'],
      };
      const result = await controller.checkout(
        dto,
        undefined,
        undefined,
        mockUser,
      );

      expect(result).toEqual({ data: mockCheckoutResponse });
      expect(service.processCheckout).toHaveBeenCalledWith(
        dto,
        'user-uuid-1',
        ['pos.sales.create', 'pos.checkout.execute'],
        undefined,
      );
    });

    it('debe aceptar encabezado alternativo x-idempotency-key con UUIDv4 válido', async () => {
      const validKey = 'a0000000-0000-4000-8000-000000000001';
      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
          },
        ],
      };

      const mockUser = { id: 'user-uuid-1', permissions: ['pos:checkout'] };
      await controller.checkout(dto, undefined, validKey, mockUser);

      expect(service.processCheckout).toHaveBeenCalledWith(
        dto,
        'user-uuid-1',
        ['pos:checkout'],
        validKey,
      );
    });

    it('debe rechazar encabezados Idempotency-Key y X-Idempotency-Key contradictorios', async () => {
      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
          },
        ],
      };

      const mockUser = { id: 'user-uuid-1', permissions: ['pos:checkout'] };
      await expect(
        controller.checkout(
          dto,
          'a0000000-0000-4000-8000-000000000001',
          'b0000000-0000-4000-8000-000000000002',
          mockUser,
        ),
      ).rejects.toThrow();
    });

    it('debe rechazar encabezado de idempotencia si no es un UUIDv4 válido', async () => {
      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
          },
        ],
      };

      const mockUser = { id: 'user-uuid-1', permissions: ['pos:checkout'] };
      await expect(
        controller.checkout(dto, 'not-a-valid-uuid-v4', undefined, mockUser),
      ).rejects.toThrow();
    });

    it('debe procesar pagos con tarjeta (CARD) retornando amountReceived null y change 0', async () => {
      const cardResponse = {
        ...mockCheckoutResponse,
        paymentMethod: PosPaymentMethod.CARD,
        amountReceived: null,
        change: 0,
      };
      (service.processCheckout as jest.Mock).mockResolvedValueOnce(
        cardResponse,
      );

      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CARD,
        referenceNumber: 'REF-CARD-1234',
        cardLastFour: '4242',
        cardBrand: 'VISA',
        items: [
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            quantity: 1,
          },
        ],
      };

      const mockUser = { id: 'user-uuid-1', permissions: ['sales:create'] };
      const result = await controller.checkout(
        dto,
        undefined,
        undefined,
        mockUser,
      );

      expect(result.data.paymentMethod).toBe(PosPaymentMethod.CARD);
      expect(result.data.amountReceived).toBeNull();
      expect(result.data.change).toBe(0);
    });
  });

  describe('Validación HTTP 400 de amountReceived en PosCheckoutDto', () => {
    let validationPipe: ValidationPipe;

    beforeEach(() => {
      validationPipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        errorHttpStatusCode: HttpStatus.BAD_REQUEST,
        exceptionFactory: (errors) => {
          const formattedErrors = errors.map((error) => {
            const constraints = error.constraints
              ? Object.values(error.constraints)
              : [];
            return {
              field: error.property,
              errors: constraints,
            };
          });

          return new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Los datos enviados no son válidos',
            details: formattedErrors,
          });
        },
      });
    });

    const basePayload = {
      paymentMethod: PosPaymentMethod.CASH,
      items: [
        {
          itemType: PosItemType.SERVICE,
          serviceId: 'serv-uuid-1',
          quantity: 1,
        },
      ],
    };

    const expectValidationError = async (amountReceivedValue: any) => {
      const payload = {
        ...basePayload,
        amountReceived: amountReceivedValue,
      };

      try {
        await validationPipe.transform(payload, {
          type: 'body',
          metatype: PosCheckoutDto,
        });
        fail(
          `Debería haber fallado con VALIDATION_ERROR para amountReceived: ${amountReceivedValue}`,
        );
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        expect(resp.code).toBe('VALIDATION_ERROR');
        const fieldError = resp.details?.find(
          (d: any) => d.field === 'amountReceived',
        );
        expect(fieldError).toBeDefined();
        expect(fieldError.errors.length).toBeGreaterThan(0);
      }
    };

    it('debe rechazar cuando amountReceived está ausente (undefined)', async () => {
      const payload = { ...basePayload };
      delete (payload as any).amountReceived;
      try {
        await validationPipe.transform(payload, {
          type: 'body',
          metatype: PosCheckoutDto,
        });
        fail('Debería haber fallado para amountReceived ausente');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        expect(resp.code).toBe('VALIDATION_ERROR');
        const fieldError = resp.details?.find(
          (d: any) => d.field === 'amountReceived',
        );
        expect(fieldError).toBeDefined();
      }
    });

    it('debe rechazar cuando amountReceived es null', async () => {
      await expectValidationError(null);
    });

    it('debe rechazar cuando amountReceived es string vacío "" o espacios', async () => {
      await expectValidationError('');
      await expectValidationError('   ');
    });

    it('debe rechazar cuando amountReceived es texto no numérico', async () => {
      await expectValidationError('cien');
      await expectValidationError('10.50abc');
    });

    it('debe rechazar booleanos true y false sin coerción silenciosa a número', async () => {
      await expectValidationError(true);
      await expectValidationError(false);
    });

    it('debe rechazar montos negativos y cero (0)', async () => {
      await expectValidationError(-10.0);
      await expectValidationError(-0.01);
      await expectValidationError(0);
    });

    it('debe rechazar montos con exceso de decimales (> 2 decimales)', async () => {
      await expectValidationError(10.555);
      await expectValidationError(20.001);
      await expectValidationError(50.1234);
    });
  });
});
