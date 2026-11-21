import { ProductSpecification } from './product-specification.helper';
import { Product } from '../entities/product.entity';
import { ProductStatus } from '../enums/product-status.enum';
import { ProductResponseDto } from '../dto/product-response.dto';
import { PublicProductResponseDto } from '../dto/public-product-response.dto';
import { OrderPricingService } from '../../orders/services/order-pricing.service';

describe('Matriz de Estados de Promoción y Bordes Temporales', () => {
  const basePrice = 100.0;
  const discountRate = 20; // 20%
  const expectedEffective = 80.0;

  const tStart = new Date('2026-06-01T10:00:00.000Z');
  const tEnd = new Date('2026-06-10T18:00:00.000Z');

  describe('ProductSpecification.calculateEffectivePrice & isDiscountActive', () => {
    it('(1) Sin promoción: discount nulo o 0', () => {
      expect(ProductSpecification.calculateEffectivePrice(basePrice, 0)).toBe(100.0);
      expect(ProductSpecification.calculateEffectivePrice(basePrice, null)).toBe(100.0);
      expect(ProductSpecification.isDiscountActive(0)).toBe(false);
      expect(ProductSpecification.isDiscountActive(null)).toBe(false);
    });

    it('(2) Promoción activa dentro de ventana temporal', () => {
      const mid = new Date('2026-06-05T12:00:00.000Z');
      expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, mid)).toBe(true);
      expect(
        ProductSpecification.calculateEffectivePrice(basePrice, discountRate, tStart, tEnd, mid),
      ).toBe(expectedEffective);
    });

    it('(3) Promoción futura: referenceDate < startsAt', () => {
      const beforeStart = new Date('2026-05-31T23:59:59.999Z');
      expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, beforeStart)).toBe(
        false,
      );
      expect(
        ProductSpecification.calculateEffectivePrice(
          basePrice,
          discountRate,
          tStart,
          tEnd,
          beforeStart,
        ),
      ).toBe(basePrice);
    });

    it('(4) Promoción expirada: referenceDate > endsAt', () => {
      const afterEnd = new Date('2026-06-10T18:00:00.001Z');
      expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, afterEnd)).toBe(
        false,
      );
      expect(
        ProductSpecification.calculateEffectivePrice(
          basePrice,
          discountRate,
          tStart,
          tEnd,
          afterEnd,
        ),
      ).toBe(basePrice);
    });

    it('(5) Redondeo a 2 decimales exactos con punto flotante', () => {
      // Precio 19.99 con 15% desc -> 19.99 * 0.85 = 16.9915 -> 16.99
      expect(ProductSpecification.calculateEffectivePrice(19.99, 15)).toBe(16.99);
      // Precio 10.05 con 33% desc -> 10.05 * 0.67 = 6.7335 -> 6.73
      expect(ProductSpecification.calculateEffectivePrice(10.05, 33)).toBe(6.73);
    });

    describe('Bordes temporales exactos', () => {
      it('Exactamente 1ms antes de startsAt (no activa)', () => {
        const tMinus1 = new Date(tStart.getTime() - 1);
        expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, tMinus1)).toBe(
          false,
        );
        expect(
          ProductSpecification.calculateEffectivePrice(
            basePrice,
            discountRate,
            tStart,
            tEnd,
            tMinus1,
          ),
        ).toBe(basePrice);
      });

      it('Exactamente en startsAt (activa inclusiva)', () => {
        expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, tStart)).toBe(true);
        expect(
          ProductSpecification.calculateEffectivePrice(
            basePrice,
            discountRate,
            tStart,
            tEnd,
            tStart,
          ),
        ).toBe(expectedEffective);
      });

      it('Exactamente en endsAt (activa inclusiva)', () => {
        expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, tEnd)).toBe(true);
        expect(
          ProductSpecification.calculateEffectivePrice(
            basePrice,
            discountRate,
            tStart,
            tEnd,
            tEnd,
          ),
        ).toBe(expectedEffective);
      });

      it('Exactamente 1ms después de endsAt (no activa)', () => {
        const tPlus1 = new Date(tEnd.getTime() + 1);
        expect(ProductSpecification.isDiscountActive(discountRate, tStart, tEnd, tPlus1)).toBe(
          false,
        );
        expect(
          ProductSpecification.calculateEffectivePrice(
            basePrice,
            discountRate,
            tStart,
            tEnd,
            tPlus1,
          ),
        ).toBe(basePrice);
      });
    });
  });

  describe('Paridad DTOs (ProductResponseDto vs PublicProductResponseDto)', () => {
    it('deben proyectar exactamente la misma semántica de precio y vigencia', () => {
      const product = Object.assign(new Product(), {
        id: 'p-1',
        salePrice: 100.0,
        discount: 20,
        discountStartsAt: tStart,
        discountEndsAt: tEnd,
        status: ProductStatus.ACTIVE,
        isPublished: true,
        commercialName: 'Test Product',
        images: [],
        tags: [],
        variantConfigs: [],
      });

      const dtoAdmin = ProductResponseDto.fromEntity(product);
      const dtoPublic = PublicProductResponseDto.fromEntity(
        product,
        ProductSpecification.calculateEffectivePrice(
          product.salePrice,
          product.discount,
          product.discountStartsAt,
          product.discountEndsAt,
        ),
      );

      // Si hoy está fuera del rango [tStart, tEnd] (en 2026), ambos deben reflejar precio sin descuento o con descuento según now
      const isCurrentlyActive = ProductSpecification.isDiscountActive(
        product.discount,
        product.discountStartsAt,
        product.discountEndsAt,
      );

      const expectedEffectiveNow = isCurrentlyActive ? 80.0 : 100.0;
      expect(dtoAdmin.effectivePrice).toBe(expectedEffectiveNow);
      expect(Number(dtoPublic.effectivePrice)).toBe(expectedEffectiveNow);
      expect(Number(dtoPublic.salePrice)).toBe(100.0);
    });
  });

  describe('OrderPricingService.calculateItemPrice', () => {
    let service: OrderPricingService;

    beforeEach(() => {
      service = new OrderPricingService(null as any, null as any, null as any, null as any);
    });

    it('evalúa con referenceDate respetando extremos temporales y redondeo a 2 decimales', () => {
      const product = Object.assign(new Product(), {
        id: 'p-order-1',
        salePrice: 100.0,
        discount: 25,
        discountStartsAt: tStart,
        discountEndsAt: tEnd,
      });

      // En el borde de inicio
      const atStart = service.calculateItemPrice(product, 2, tStart);
      expect(atStart.effectivePrice).toBe(75.0);
      expect(atStart.lineTotal).toBe(150.0);
      expect(atStart.discountAmount).toBe(25.0);

      // 1ms antes del borde de inicio
      const beforeStart = service.calculateItemPrice(
        product,
        2,
        new Date(tStart.getTime() - 1),
      );
      expect(beforeStart.effectivePrice).toBe(100.0);
      expect(beforeStart.lineTotal).toBe(200.0);
      expect(beforeStart.discountAmount).toBe(0.0);

      // En el borde de fin
      const atEnd = service.calculateItemPrice(product, 2, tEnd);
      expect(atEnd.effectivePrice).toBe(75.0);
      expect(atEnd.lineTotal).toBe(150.0);

      // 1ms después del borde de fin
      const afterEnd = service.calculateItemPrice(
        product,
        2,
        new Date(tEnd.getTime() + 1),
      );
      expect(afterEnd.effectivePrice).toBe(100.0);
      expect(afterEnd.lineTotal).toBe(200.0);
    });
  });
});
