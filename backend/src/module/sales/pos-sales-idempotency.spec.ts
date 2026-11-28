import { createHash } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, UnprocessableEntityException, ValidationPipe } from '@nestjs/common';
import { PosSalesService } from './sales.service';
import { PosSalesController } from './pos-sales.controller';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { PosPaymentMethod } from './enums/pos-payment-method.enum';
import { PosItemType } from './enums/pos-item-type.enum';
import { DteType } from './enums/dte-type.enum';
import { PosDomainException } from './exceptions/pos-domain.exception';
import { CheckoutIdempotencyStatus } from '../orders/enums/checkout-idempotency-status.enum';
import { PosTaxCalculationService } from './services/pos-tax-calculation.service';
import { PosCashCalculationService } from './services/pos-cash-calculation.service';
import { Sale } from './entities/sale.entity';
import { SaleDetail } from './entities/sale-detail.entity';
import { SalePayment } from './entities/sale-payment.entity';
import { PosService } from '../services/entities/pos-service.entity';
import { Customer } from '../customers/entities/customer.entity';
import { Inventory } from '../inventory/entities/inventory.entity';
import { InventoryDetail } from '../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { PosCartLineValidator } from '../products/validators/pos-cart-line.validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { UsersService } from '../users/users.service';

describe('POS Security, Idempotency and Mass Assignment Specification', () => {
  let service: PosSalesService;
  let controller: PosSalesController;

  const mockQueryRunner = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    manager: {
      findOne: jest.fn(),
      save: jest.fn(),
      create: jest.fn((entity, data) => ({ ...data })),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    },
  };

  const mockDataSource = {
    manager: mockQueryRunner.manager,
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  const mockPosTaxCalculationService = {
    calculatePosTotals: jest.fn(),
  };

  const mockPosCartLineValidator = {
    validateLines: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PosSalesController],
      providers: [
        PosSalesService,
        PosTaxCalculationService,
        PosCashCalculationService,
        { provide: getRepositoryToken(Sale), useValue: {} },
        { provide: getRepositoryToken(SaleDetail), useValue: {} },
        { provide: getRepositoryToken(SalePayment), useValue: {} },
        { provide: getRepositoryToken(PosService), useValue: {} },
        { provide: getRepositoryToken(Customer), useValue: {} },
        { provide: getRepositoryToken(Inventory), useValue: {} },
        { provide: getRepositoryToken(InventoryDetail), useValue: {} },
        { provide: getRepositoryToken(InventoryMovement), useValue: {} },
        { provide: PosCartLineValidator, useValue: mockPosCartLineValidator },
        { provide: DataSource, useValue: mockDataSource },
        { provide: UsersService, useValue: { findOne: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    service = module.get<PosSalesService>(PosSalesService);
    controller = module.get<PosSalesController>(PosSalesController);
  });

  describe('1. Idempotency Key Atomic Support', () => {
    const validDto: PosCheckoutDto = {
      items: [
        {
          itemType: PosItemType.PRODUCT,
          productId: '123e4567-e89b-12d3-a456-426614174001',
          variantId: '123e4567-e89b-12d3-a456-426614174002',
          quantity: 2,
        },
      ],
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 100,
      dteType: DteType.FACTURA,
    };

    const idempotencyKey = '123e4567-e89b-42d3-a456-426614174999';

    it('debe rechazar claves de idempotencia que no cumplan formato UUIDv4 estricto antes de iniciar transacción', async () => {
      await expect(
        service.processCheckout(validDto, 'user-1', ['pos:checkout'], 'clave-invalida-no-uuid'),
      ).rejects.toThrow(BadRequestException);

      expect(mockDataSource.createQueryRunner).not.toHaveBeenCalled();
    });

    it('debe retornar la respuesta cacheada en la segunda llamada con la misma Idempotency-Key y payload idéntico, reconstruyendo amountReceived y change en memoria', async () => {
      const expectedHash = (service as any).generateRequestHash(validDto, 'user-1');

      mockQueryRunner.manager.findOne.mockImplementation((entity, opts) => {
        if (opts?.where?.key === idempotencyKey) {
          return Promise.resolve({
            key: idempotencyKey,
            requestHash: expectedHash,
            status: CheckoutIdempotencyStatus.COMPLETED,
            response: {
              id: 'sale-999',
              saleNumber: 'SALE-999',
              paymentMethod: PosPaymentMethod.CASH,
              status: 'COMPLETED',
              totalAmount: 100,
              amountReceived: null,
              change: 0,
            },
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        }
        return Promise.resolve(null);
      });

      const res = await service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey);
      expect(res.id).toBe('sale-999');
      expect(res.totalAmount).toBe(100);
      expect(res.amountReceived).toBe(100);
      expect(res.change).toBe(0);
      expect(mockQueryRunner.startTransaction).not.toHaveBeenCalled();
    });

    it('debe lanzar ConflictException (IDEMPOTENCY_CONFLICT) si se reutiliza la misma Idempotency-Key con un payload diferente', async () => {
      mockQueryRunner.manager.findOne.mockImplementation((entity, opts) => {
        if (opts?.where?.key === idempotencyKey) {
          return Promise.resolve({
            key: idempotencyKey,
            requestHash: 'different-hash-123',
            status: CheckoutIdempotencyStatus.COMPLETED,
            response: {},
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        }
        return Promise.resolve(null);
      });

      await expect(
        service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey),
      ).rejects.toThrow(ConflictException);
    });

    it('debe aislar por usuario (actorId) lanzando IDEMPOTENCY_CONFLICT si otro usuario envía la misma clave', async () => {
      const hashUser1 = (service as any).generateRequestHash(validDto, 'user-1');

      mockQueryRunner.manager.findOne.mockImplementation((entity, opts) => {
        if (opts?.where?.key === idempotencyKey) {
          return Promise.resolve({
            key: idempotencyKey,
            requestHash: hashUser1,
            status: CheckoutIdempotencyStatus.COMPLETED,
            response: { id: 'sale-1', totalAmount: 100 },
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        }
        return Promise.resolve(null);
      });

      await expect(
        service.processCheckout(validDto, 'user-2', ['pos:checkout'], idempotencyKey),
      ).rejects.toThrow(ConflictException);
    });

    it('debe lanzar IDEMPOTENCY_CONFLICT si cambia amountReceived, ítems o discountPercentage con la misma clave', async () => {
      const originalHash = (service as any).generateRequestHash(validDto, 'user-1');

      mockQueryRunner.manager.findOne.mockImplementation((entity, opts) => {
        if (opts?.where?.key === idempotencyKey) {
          return Promise.resolve({
            key: idempotencyKey,
            requestHash: originalHash,
            status: CheckoutIdempotencyStatus.COMPLETED,
            response: { id: 'sale-1', totalAmount: 100 },
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          });
        }
        return Promise.resolve(null);
      });

      // Cambio en amountReceived
      await expect(
        service.processCheckout(
          { ...validDto, amountReceived: 150 },
          'user-1',
          ['pos:checkout'],
          idempotencyKey,
        ),
      ).rejects.toThrow(ConflictException);

      // Cambio en ítems
      await expect(
        service.processCheckout(
          {
            ...validDto,
            items: [{ ...validDto.items[0], quantity: 5 }],
          },
          'user-1',
          ['pos:checkout'],
          idempotencyKey,
        ),
      ).rejects.toThrow(ConflictException);

      // Cambio en discountPercentage
      await expect(
        service.processCheckout(
          { ...validDto, discountPercentage: 10 },
          'user-1',
          ['pos:checkout', 'pos.discounts.apply'],
          idempotencyKey,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('debe responder CHECKOUT_ALREADY_PROCESSING si la clave ya está en proceso dentro de la ventana de 24h', async () => {
      const hash = (service as any).generateRequestHash(validDto, 'user-1');
      mockQueryRunner.manager.findOne.mockResolvedValueOnce({
        key: idempotencyKey,
        requestHash: hash,
        status: CheckoutIdempotencyStatus.PROCESSING,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });

      await expect(
        service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey),
      ).rejects.toThrow(ConflictException);
    });

    it('debe manejar colisión concurrente PostgreSQL 23505 y retornar replay si el registro concurrentemente completó', async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(null) // Primer lookup fuera de tx: no existe
        .mockResolvedValueOnce({ // Lookup tras colisión 23505: ya completó
          key: idempotencyKey,
          requestHash: (service as any).generateRequestHash(validDto, 'user-1'),
          status: CheckoutIdempotencyStatus.COMPLETED,
          response: {
            id: 'sale-concurrent-1',
            totalAmount: 100,
            amountReceived: null,
            change: 0,
          },
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });

      mockQueryRunner.manager.save.mockImplementationOnce(async (entityClass) => {
        const error: any = new Error('duplicate key value violates unique constraint');
        error.code = '23505';
        throw error;
      });

      const res = await service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey);
      expect(res.id).toBe('sale-concurrent-1');
      expect(res.amountReceived).toBe(100);
      expect(res.change).toBe(0);
      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
    });

    it('debe manejar colisión concurrente PostgreSQL 23505 y lanzar CHECKOUT_ALREADY_PROCESSING si sigue en curso', async () => {
      mockQueryRunner.manager.findOne
        .mockResolvedValueOnce(null) // Primer lookup fuera de tx
        .mockResolvedValueOnce({ // Lookup tras colisión: aún en PROCESSING
          key: idempotencyKey,
          requestHash: (service as any).generateRequestHash(validDto, 'user-1'),
          status: CheckoutIdempotencyStatus.PROCESSING,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        });

      mockQueryRunner.manager.save.mockImplementationOnce(async () => {
        const error: any = new Error('duplicate key value violates unique constraint');
        error.code = '23505';
        throw error;
      });

      await expect(
        service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey),
      ).rejects.toThrow(ConflictException);

      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
    });

    it('debe limpiar la clave de idempotency en rollback si ocurre un fallo durante la transacción', async () => {
      mockQueryRunner.manager.findOne.mockResolvedValue(null);
      mockPosCartLineValidator.validateLines.mockRejectedValue(
        PosDomainException.insufficientStock('Stock insuficiente'),
      );

      await expect(
        service.processCheckout(validDto, 'user-1', ['pos:checkout'], idempotencyKey),
      ).rejects.toThrow(ConflictException);

      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
    });
  });

  describe('2. Mass Assignment Protection', () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });

    it('debe rechazar intentos de mass assignment con campos calculados (price, total, tax, stock)', async () => {
      const maliciousPayload = {
        items: [
          {
            itemType: PosItemType.PRODUCT,
            productId: '123e4567-e89b-12d3-a456-426614174001',
            quantity: 1,
            price: 0.01,
          },
        ],
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 10,
        dteType: DteType.FACTURA,
        subtotal: 0.01,
        total: 0.01,
      };

      await expect(
        pipe.transform(maliciousPayload, { type: 'body', metatype: PosCheckoutDto }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('3. Standardized Domain Exception Catalog', () => {
    it('debe generar excepciones tipadas de dominio con códigos estructurados', () => {
      expect(PosDomainException.notFound('No encontrado').getResponse()).toEqual({
        code: 'NOT_FOUND',
        message: 'No encontrado',
      });

      expect(PosDomainException.invalidQuantity('Cantidad inválida').getResponse()).toEqual({
        code: 'INVALID_QUANTITY',
        message: 'Cantidad inválida',
      });

      expect(PosDomainException.insufficientStock('Stock insuficiente').getResponse()).toEqual({
        code: 'INSUFFICIENT_STOCK',
        message: 'Stock insuficiente',
      });

      expect(PosDomainException.nonSellable('Producto no vendible').getResponse()).toEqual({
        code: 'NON_SELLABLE',
        message: 'Producto no vendible',
      });

      expect(PosDomainException.invalidDte('DTE inválido').getResponse()).toEqual({
        code: 'INVALID_DTE',
        message: 'DTE inválido',
      });

      expect(PosDomainException.insufficientPayment('Pago insuficiente').getResponse()).toEqual({
        code: 'INSUFFICIENT_PAYMENT',
        message: 'Pago insuficiente',
      });
    });
  });
});
