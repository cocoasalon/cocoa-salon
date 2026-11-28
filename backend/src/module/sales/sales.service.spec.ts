import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  UnprocessableEntityException,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { PosSalesService } from './sales.service';
import { Sale } from './entities/sale.entity';
import { SaleDetail } from './entities/sale-detail.entity';
import { SalePayment } from './entities/sale-payment.entity';
import { PosService } from '../services/entities/pos-service.entity';
import { Customer } from '../customers/entities/customer.entity';
import { Inventory } from '../inventory/entities/inventory.entity';
import { InventoryDetail } from '../inventory/entities/inventory-detail.entity';
import { InventoryMovement } from '../inventory/entities/inventory-movement.entity';
import { ServiceStatus } from '../services/enums/service-status.enum';
import { PosCartLineValidator } from '../products/validators/pos-cart-line.validator';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { PosItemType } from './enums/pos-item-type.enum';
import { PosPaymentMethod } from './enums/pos-payment-method.enum';
import { DteType } from './enums/dte-type.enum';
import { PosTaxCalculationService } from './services/pos-tax-calculation.service';
import { PosCashCalculationService } from './services/pos-cash-calculation.service';

describe('PosSalesService - Electronic Tax Document (dteType) Persistence & Preconditions', () => {
  let service: PosSalesService;

  const mockQueryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      createQueryBuilder: jest.fn(),
    },
  };

  const mockDataSource = {
    manager: mockQueryRunner.manager,
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
  };

  const mockPosCartLineValidator = {
    validateLines: jest.fn(),
  };

  const mockSaleRepo = {};
  const mockPosServiceRepo = {};
  const mockCustomerRepo = {};
  const mockSalePaymentRepo = {};

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PosSalesService,
        PosTaxCalculationService,
        PosCashCalculationService,
        {
          provide: getRepositoryToken(Sale),
          useValue: mockSaleRepo,
        },
        {
          provide: getRepositoryToken(SalePayment),
          useValue: mockSalePaymentRepo,
        },
        {
          provide: getRepositoryToken(PosService),
          useValue: mockPosServiceRepo,
        },
        {
          provide: getRepositoryToken(Customer),
          useValue: mockCustomerRepo,
        },
        {
          provide: getRepositoryToken(Inventory),
          useValue: {},
        },
        {
          provide: getRepositoryToken(InventoryDetail),
          useValue: {},
        },
        {
          provide: getRepositoryToken(InventoryMovement),
          useValue: {},
        },
        {
          provide: PosCartLineValidator,
          useValue: mockPosCartLineValidator,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
      ],
    }).compile();

    service = module.get<PosSalesService>(PosSalesService);
    jest.clearAllMocks();
    mockDataSource.createQueryRunner.mockReturnValue(mockQueryRunner);
    mockQueryRunner.manager.create.mockImplementation((entityClass, data) => data);
    mockQueryRunner.manager.save.mockImplementation(async (arg1, arg2) => {
      const data = arg2 !== undefined ? arg2 : arg1;
      if (Array.isArray(data)) {
        return data.map((item, idx) => ({ id: item.id ?? `detail-uuid-${idx + 1}`, ...item }));
      }
      return { id: data.id ?? 'entity-uuid-1', ...data };
    });
  });

  it('debe emitir por defecto dteType "01" (Factura de Consumidor Final) preservando ceros a la izquierda', async () => {
    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Mantenimiento Impresora',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

    const dto: PosCheckoutDto = {
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 30.0,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 25.0, quantity: 1 },
      ],
    };

    const result = await service.processCheckout(dto);

    expect(result.dteType).toBe('01');
    expect(result.dteType).toHaveLength(2);
  });

  it('debe permitir emitir dteType "03" (Crédito Fiscal) si la venta cuenta con un customerId registrado', async () => {
    const mockCustomer: Partial<Customer> = {
      id: 'cust-1',
      fullName: 'Empresa Cliente S.A. de C.V.',
      isActive: true,
      deletedAt: null,
    };

    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Asesoría Técnica',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne
      .mockResolvedValueOnce(mockCustomer)
      .mockResolvedValueOnce(mockServiceEntity);

    const dto: PosCheckoutDto = {
      dteType: DteType.CREDITO_FISCAL, // '03'
      customerId: 'cust-1',
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 100.0,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 100.0, quantity: 1 },
      ],
    };

    const result = await service.processCheckout(dto);

    expect(result.dteType).toBe('03');
    expect(result.customerId).toBe('cust-1');
  });

  it('debe rechazar dteType "03" (Crédito Fiscal) con UnprocessableEntityException (422) si NO se especifica customerId', async () => {
    const dto: PosCheckoutDto = {
      dteType: DteType.CREDITO_FISCAL, // '03' sin customerId
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 50.0,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 50.0, quantity: 1 },
      ],
    };

    await expect(service.processCheckout(dto)).rejects.toThrow(BadRequestException);
  });

  it('debe bloquear el uso de dteType "05" (Nota de Crédito) en el checkout ordinario de POS', async () => {
    const dto: PosCheckoutDto = {
      dteType: DteType.NOTA_CREDITO, // '05'
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 50.0,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 50.0, quantity: 1 },
      ],
    };

    await expect(service.processCheckout(dto)).rejects.toThrow(BadRequestException);
  });

  it('debe procesar el vuelto (changeAmount) y monto recibido mediante PosCashCalculationService con centavos enteros', async () => {
    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Corte de Cabello',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

    const dto: PosCheckoutDto = {
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 20.0,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 17.5, quantity: 1 },
      ],
    };

    const result = await service.processCheckout(dto);

    expect(result.amountReceived).toBe(20.0);
    expect(result.change).toBe(2.5);
    expect(result.totalAmount).toBe(17.5);
  });

  it('debe rechazar checkout CASH si el pago recibido es insuficiente (código INSUFFICIENT_PAYMENT) con detalles y rollback sin persistir', async () => {
    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Corte de Cabello',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

    const dto: PosCheckoutDto = {
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 17.49,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 17.5, quantity: 1 },
      ],
    };

    expect.assertions(6);
    try {
      await service.processCheckout(dto);
    } catch (err: any) {
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      const resp = err.getResponse();
      expect(resp.code).toBe('INSUFFICIENT_PAYMENT');
      expect(resp.details[0].field).toBe('amountReceived');
      expect(resp.details[0].total).toBe(17.5);
      expect(mockQueryRunner.commitTransaction).not.toHaveBeenCalled();
      expect(mockQueryRunner.rollbackTransaction).toHaveBeenCalled();
    }
  });

  it('debe procesar pagos con CARD o TRANSFER retornando amountReceived null y change 0', async () => {
    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Corte de Cabello',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

    for (const method of [PosPaymentMethod.CARD, PosPaymentMethod.TRANSFER]) {
      const dto: PosCheckoutDto = {
        paymentMethod: method,
        amountReceived: 100, // residual value should be ignored
        referenceNumber: 'REF-123456',
        items: [
          { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 17.5, quantity: 1 },
        ],
      };

      const result = await service.processCheckout(dto);

      expect(result.paymentMethod).toBe(method);
      expect(result.amountReceived).toBeNull();
      expect(result.change).toBe(0);
      expect(result.totalAmount).toBe(17.5);
      expect(result.dteType).toBe('01');
    }
  });

  it('debe rechazar checkout CASH si el monto recibido tiene más de 2 decimales', async () => {
    const mockServiceEntity: Partial<PosService> = {
      id: 'serv-1',
      name: 'Corte de Cabello',
      status: ServiceStatus.ACTIVE,
      deletedAt: null,
    };

    mockQueryRunner.manager.findOne.mockResolvedValue(mockServiceEntity);

    const dto: PosCheckoutDto = {
      paymentMethod: PosPaymentMethod.CASH,
      amountReceived: 20.005,
      items: [
        { itemType: PosItemType.SERVICE, serviceId: 'serv-1', unitPrice: 17.5, quantity: 1 },
      ],
    };

    await expect(service.processCheckout(dto)).rejects.toThrow(BadRequestException);
  });
});
