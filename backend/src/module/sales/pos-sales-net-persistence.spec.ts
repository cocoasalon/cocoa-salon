import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PosSalesService } from './sales.service';
import { Sale } from './entities/sale.entity';
import { SaleDetail } from './entities/sale-detail.entity';
import { SalePayment } from './entities/sale-payment.entity';
import { PosService } from '../services/entities/pos-service.entity';
import { Customer } from '../customers/entities/customer.entity';
import { Inventory } from '../inventory/entities/inventory.entity';
import { InventoryDetail } from '../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { CheckoutIdempotency } from '../orders/entities/checkout-idempotency.entity';
import { CheckoutIdempotencyStatus } from '../orders/enums/checkout-idempotency-status.enum';
import { PosTaxCalculationService } from './services/pos-tax-calculation.service';
import { PosCashCalculationService } from './services/pos-cash-calculation.service';
import { PosCartLineValidator } from '../products/validators/pos-cart-line.validator';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { CreatePosSaleDto } from './dto/create-pos-sale.dto';
import { PosItemType } from './enums/pos-item-type.enum';
import { PosPaymentMethod } from './enums/pos-payment-method.enum';
import { DteType } from './enums/dte-type.enum';
import { MovementType } from '../inventory/enums/movement-type.enum';
import { ServiceStatus } from '../services/enums/service-status.enum';

describe('PosSalesService - Net Amount Persistence, Neutral Schema & Transient Cash Flow', () => {
  let service: PosSalesService;

  let savedEntities: {
    sales: Sale[];
    details: SaleDetail[];
    payments: SalePayment[];
    movements: InventoryMovement[];
    idempotency: CheckoutIdempotency[];
  };

  const mockQueryRunner = {
    connect: jest.fn().mockResolvedValue(undefined),
    startTransaction: jest.fn().mockResolvedValue(undefined),
    commitTransaction: jest.fn().mockResolvedValue(undefined),
    rollbackTransaction: jest.fn().mockResolvedValue(undefined),
    release: jest.fn().mockResolvedValue(undefined),
    isTransactionActive: true,
    manager: {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn((entityClass, data) => ({ ...data })),
      save: jest.fn(async (entityClass, data) => {
        if (!data) return data;
        if (entityClass === Sale || data.saleNumber) {
          const s = { id: 'sale-uuid-1', ...data };
          savedEntities.sales.push(s);
          return s;
        }
        if (entityClass === SalePayment || data.paymentMethod) {
          const p = { id: 'payment-uuid-1', ...data };
          savedEntities.payments.push(p);
          return p;
        }
        if (entityClass === InventoryMovement || data.type === MovementType.OUT) {
          const m = { id: `mov-${savedEntities.movements.length + 1}`, ...data };
          savedEntities.movements.push(m);
          return m;
        }
        if (entityClass === CheckoutIdempotency || data.key) {
          savedEntities.idempotency.push(data);
          return data;
        }
        if (Array.isArray(data)) {
          return data.map((d, i) => ({ id: `id-${i}`, ...d }));
        }
        return { id: 'saved-id', ...data };
      }),
    },
  };

  const mockDataSource = {
    manager: mockQueryRunner.manager,
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  const mockPosCartLineValidator = {
    validateLines: jest.fn(),
  };

  beforeEach(async () => {
    savedEntities = {
      sales: [],
      details: [],
      payments: [],
      movements: [],
      idempotency: [],
    };
    jest.clearAllMocks();
    mockQueryRunner.isTransactionActive = true;
    mockDataSource.createQueryRunner.mockReturnValue(mockQueryRunner);

    const module: TestingModule = await Test.createTestingModule({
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
      ],
    }).compile();

    service = module.get<PosSalesService>(PosSalesService);
  });

  describe('1. Ítems mixtos (PRODUCT + SERVICE) y pago CASH', () => {
    it('debe persistir exclusivamente importes netos y valores neutros (amountReceived=null, changeAmount=0) en Sale y SalePayment, devolviendo efectivo/vuelto solo transitoriamente', async () => {
      // Setup producto e inventario
      const mockProductLockResult = {
        isValid: true,
        validatedLines: [
          {
            productId: 'prod-uuid-1',
            commercialName: 'Shampoo Especial',
            sku: 'SHP-001',
            effectivePrice: 20.0,
            quantity: 1,
            unitPrice: 20.0,
            subtotal: 20.0,
          },
        ],
      };

      mockPosCartLineValidator.validateLines.mockResolvedValueOnce(mockProductLockResult);

      mockQueryRunner.manager.find.mockResolvedValueOnce([
        { id: 'inv-det-1', inventoryId: 'inv-1', unitCost: 10.0 },
      ]);

      mockQueryRunner.manager.findOne.mockImplementation(async (entityClass, opts) => {
        if (entityClass === Inventory) {
          return {
            id: 'inv-1',
            productId: 'prod-uuid-1',
            productName: 'Shampoo Especial',
            stock: 10,
          };
        }
        if (entityClass === PosService) {
          return {
            id: 'serv-uuid-1',
            name: 'Tratamiento Capilar',
            status: ServiceStatus.ACTIVE,
            deletedAt: null,
          };
        }
        return null;
      });

      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        dteType: DteType.FACTURA,
        items: [
          {
            itemType: PosItemType.PRODUCT,
            productId: 'prod-uuid-1',
            quantity: 1,
          },
          {
            itemType: PosItemType.SERVICE,
            serviceId: 'serv-uuid-1',
            unitPrice: 15.0,
            quantity: 1,
          },
        ],
      };

      const result = await service.processCheckout(dto);

      // Verificación de retorno transitorio en DTO
      expect(result.totalAmount).toBe(35.0);
      expect(result.amountReceived).toBe(50.0);
      expect(result.change).toBe(15.0);

      // Verificación de persistencia neta en BD (Sale)
      expect(savedEntities.sales).toHaveLength(1);
      const persistedSale = savedEntities.sales[0];
      expect(persistedSale.totalAmount).toBe(35.0);
      expect(persistedSale.amountReceived).toBeNull();
      expect(persistedSale.changeAmount).toBe(0);

      // Verificación de persistencia neta en BD (SalePayment)
      expect(savedEntities.payments).toHaveLength(1);
      const persistedPayment = savedEntities.payments[0];
      expect(persistedPayment.amount).toBe(35.0);
      expect(persistedPayment.amountReceived).toBeNull();
      expect(persistedPayment.changeAmount).toBe(0);

      // Verificación de trazabilidad Kardex: solo para PRODUCT
      expect(savedEntities.movements).toHaveLength(1);
      expect(savedEntities.movements[0].productId).toBe('prod-uuid-1');
      expect(savedEntities.movements[0].type).toBe(MovementType.OUT);
      expect(savedEntities.movements[0].quantity).toBe(1);
    });
  });

  describe('2. Aislamiento de idempotencia sin filtración de efectivo en payload persistido', () => {
    it('debe almacenar respuesta neutralizada (amountReceived=null, change=0) en el registro de idempotencia persistido', async () => {
      mockQueryRunner.manager.findOne.mockImplementation(async (entityClass, opts) => {
        if (entityClass === PosService) {
          return {
            id: 'serv-1',
            name: 'Corte',
            status: ServiceStatus.ACTIVE,
            deletedAt: null,
          };
        }
        return null; // Idempotency check returns null first
      });

      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 30.0,
        items: [
          { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 20.0, quantity: 1 },
        ],
      };

      const idempotencyKey = 'b0000000-0000-4000-8000-000000000001';
      const result = await service.processCheckout(dto, 'user-1', ['pos:checkout'], idempotencyKey);

      // El llamador inmediato recibe el cálculo transitorio
      expect(result.amountReceived).toBe(30.0);
      expect(result.change).toBe(10.0);

      // El registro guardado en la tabla de idempotencia NO filtra montos reales
      expect(savedEntities.idempotency).toHaveLength(2); // processing + completed
      const completedRecord = savedEntities.idempotency.find(
        (r) => r.status === CheckoutIdempotencyStatus.COMPLETED,
      );
      expect(completedRecord).toBeDefined();
      expect((completedRecord!.response as any).amountReceived).toBeNull();
      expect((completedRecord!.response as any).change).toBe(0);
    });
  });

  describe('3. Rollback garantizado ante discrepancia o fallo', () => {
    it('debe ejecutar rollback completo y liberar queryRunner si el cálculo de efectivo falla', async () => {
      const mockServiceEntity = {
        id: 'serv-1',
        name: 'Corte',
        status: ServiceStatus.ACTIVE,
        deletedAt: null,
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

      const dto: PosCheckoutDto = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 10.0, // Insuficiente (precio 25.0)
        items: [
          { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 25.0, quantity: 1 },
        ],
      };

      await expect(service.processCheckout(dto)).rejects.toThrow();

      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
      expect(mockQueryRunner.commitTransaction).not.toHaveBeenCalled();
      expect(mockQueryRunner.release).toHaveBeenCalled();
      expect(savedEntities.sales).toHaveLength(0);
      expect(savedEntities.payments).toHaveLength(0);
    });
  });

  describe('4. Saneamiento de ruta heredada createSale() sin magic values', () => {
    it('debe procesar createSale() con persistencia neutral en BD sin usar amountReceived = 99999999', async () => {
      const mockServiceEntity = {
        id: 'serv-1',
        name: 'Manicure Express',
        status: ServiceStatus.ACTIVE,
        deletedAt: null,
      };
      mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

      const legacyDto: CreatePosSaleDto = {
        items: [
          { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 15.0, quantity: 1 },
        ],
      };

      const result = await service.createSale(legacyDto, 'user-1', ['sales:create']);

      expect(result).toBeDefined();
      expect(result.totalAmount).toBe(15.0);

      // Verificación en BD
      expect(savedEntities.sales).toHaveLength(1);
      expect(savedEntities.sales[0].amountReceived).toBeNull();
      expect(savedEntities.sales[0].changeAmount).toBe(0);
      expect(savedEntities.sales[0].totalAmount).toBe(15.0);
    });
  });
});
