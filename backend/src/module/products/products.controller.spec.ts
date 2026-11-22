import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductResponseDto } from './dto/product-response.dto';
import { ProductStatus } from './enums/product-status.enum';

describe('ProductsController', () => {
  let controller: ProductsController;
  let service: jest.Mocked<ProductsService>;

  const mockProductResponse: ProductResponseDto = {
    id: 'prod-uuid-1',
    inventoryId: 'inv-uuid-1',
    commercialName: 'Producto Test',
    description: 'Descripción Test',
    salePrice: 100,
    discount: 10,
    effectivePrice: 90,
    discountStartsAt: new Date(),
    discountEndsAt: new Date(Date.now() + 86400000),
    status: ProductStatus.ACTIVE,
    isPublished: true,
    publishedAt: new Date(),
    createdById: 'user-uuid-1',
    updatedById: 'user-uuid-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    inventory: null,
    images: [],
    tags: [],
    variantConfigs: [],
  };

  beforeEach(async () => {
    const serviceMock = {
      findAll: jest.fn(),
      findOne: jest.fn(),
      findOnePublished: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateStatus: jest.fn(),
      remove: jest.fn(),
      uploadProductImage: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [
        {
          provide: ProductsService,
          useValue: serviceMock,
        },
      ],
    }).compile();

    controller = module.get<ProductsController>(ProductsController);
    service = module.get(ProductsService);
  });

  describe('PATCH /api/v1/products/:id (update)', () => {
    it('debe actualizar exitosamente un producto con descuento y devolver respuesta con data', async () => {
      const updateDto: UpdateProductDto = {
        discount: 20,
        discountStartsAt: new Date().toISOString(),
        discountEndsAt: new Date(Date.now() + 86400000).toISOString(),
      };
      const expectedProduct = {
        ...mockProductResponse,
        discount: 20,
        effectivePrice: 80,
      };
      service.update.mockResolvedValue(expectedProduct);

      const user = { id: 'user-admin-1' };
      const response = await controller.update('prod-uuid-1', updateDto, user);

      expect(service.update).toHaveBeenCalledWith('prod-uuid-1', updateDto, user);
      expect(response).toEqual({ data: expectedProduct });
    });

    it('debe propagar BadRequestException ante porcentajes o fechas inválidas', async () => {
      service.update.mockRejectedValue(
        new BadRequestException('El descuento debe estar entre 0 y 100'),
      );

      await expect(
        controller.update('prod-uuid-1', { discount: 150 }, { id: 'u-1' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('debe propagar UnprocessableEntityException ante rangos invertidos o fechas pasadas', async () => {
      service.update.mockRejectedValue(
        new UnprocessableEntityException('La fecha fin de descuento debe ser posterior a la fecha de inicio'),
      );

      await expect(
        controller.update(
          'prod-uuid-1',
          {
            discount: 10,
            discountStartsAt: '2026-12-10T00:00:00.000Z',
            discountEndsAt: '2026-12-01T00:00:00.000Z',
          },
          { id: 'u-1' },
        ),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('debe propagar ConflictException si el producto está discontinuado', async () => {
      service.update.mockRejectedValue(
        new ConflictException('Un producto discontinuado no puede ser modificado'),
      );

      await expect(
        controller.update('prod-uuid-1', { discount: 5 }, { id: 'u-1' }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe propagar NotFoundException si el producto no existe', async () => {
      service.update.mockRejectedValue(
        new NotFoundException('Producto con id prod-uuid-999 no encontrado'),
      );

      await expect(
        controller.update('prod-uuid-999', { commercialName: 'Nuevo' }, { id: 'u-1' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
