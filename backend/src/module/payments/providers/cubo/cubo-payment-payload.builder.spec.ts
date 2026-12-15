import { BadRequestException } from '@nestjs/common';
import { OrderPricingService } from '../../../orders/services/order-pricing.service';
import { Product } from '../../../products/entities/product.entity';
import { ProductStatus } from '../../../products/enums/product-status.enum';
import {
  CuboPaymentPayloadBuilder,
  sanitizePublicProductImageUrl,
} from './cubo-payment-payload.builder';

describe('BE-CUBO-07: CuboPaymentPayloadBuilder', () => {
  let builder: CuboPaymentPayloadBuilder;
  let mockOrderPricing: Pick<OrderPricingService, 'calculateItemPrice'>;

  const baseContact = {
    fullName: '  Ana María López  ',
    email: '  Ana.Lopez@EXAMPLE.COM  ',
    phone: '7123 4567',
  };

  beforeEach(() => {
    mockOrderPricing = {
      calculateItemPrice: jest.fn((product: Product, quantity: number) => {
        const salePrice = Number(product.salePrice);
        const pct = Number(product.discount || 0);
        const effectivePrice =
          Math.round((salePrice * (1 - pct / 100) + Number.EPSILON) * 100) / 100;
        const lineBaseTotal =
          Math.round((salePrice * quantity + Number.EPSILON) * 100) / 100;
        const lineTotal =
          Math.round((effectivePrice * quantity + Number.EPSILON) * 100) / 100;
        return {
          salePrice,
          discountPercentage: pct,
          discountAmount: salePrice - effectivePrice,
          effectivePrice,
          lineBaseTotal,
          lineTotal,
          lineDiscountTotal: lineBaseTotal - lineTotal,
        };
      }),
    };
    builder = new CuboPaymentPayloadBuilder(
      mockOrderPricing as unknown as OrderPricingService,
    );
  });

  it('calcula montos límite exactos sin errores binarios: $0.01 (1 centavo) y $80.00 (8000 centavos)', () => {
    const minResult = builder.build({
      orderId: 'ord-min',
      orderNumber: 'MIN00001',
      attemptId: 'att-min',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: baseContact,
      items: [{ name: 'Muestra', quantity: 1, unitPrice: '0.01' }],
    });

    expect(minResult.amountCents).toBe(1);
    expect(minResult.totalDecimal).toBe('0.01');
    expect(minResult.itemsIncluded).toBe(true);
    expect(minResult.payload.amount).toBe(1);
    expect(minResult.payload.items).toEqual([
      { name: 'Muestra', price: '0.01', quantity: 1 },
    ]);

    const eightyResult = builder.build({
      orderId: 'ord-80',
      orderNumber: 'ORD80000',
      attemptId: 'att-80',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: baseContact,
      items: [
        { name: 'Kit A', quantity: 2, unitPrice: '19.99' },
        { name: 'Kit B', quantity: 1, unitPrice: '40.02' },
      ],
    });

    expect(eightyResult.amountCents).toBe(8000);
    expect(eightyResult.totalDecimal).toBe('80.00');
    expect(eightyResult.itemsIncluded).toBe(true);
    expect(eightyResult.payload.description).toBe('Pedido COCOA #ORD80000');
  });

  it('reutiliza OrderPricingService con descuento por ítem e incluye items cuando sum(items) == amount', () => {
    const product = {
      id: 'prod-1',
      commercialName: 'Sérum Capilar',
      salePrice: '50.00',
      discount: 20,
      isPublished: true,
      isActive: true,
      status: ProductStatus.ACTIVE,
    } as unknown as Product;

    const result = builder.build({
      orderId: 'ord-disc',
      orderNumber: 'DISC0001',
      attemptId: 'att-disc',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: baseContact,
      items: [
        {
          name: 'Sérum Capilar',
          quantity: 2,
          product,
          imageUrl: 'https://cdn.example.com/img/serum.webp',
        },
      ],
      shippingTotal: '0.00',
    });

    expect(mockOrderPricing.calculateItemPrice).toHaveBeenCalledWith(product, 2);
    expect(result.amountCents).toBe(8000);
    expect(result.itemsIncluded).toBe(true);
    expect(result.payload.items).toEqual([
      {
        name: 'Sérum Capilar',
        price: '40.00',
        quantity: 2,
        url: 'https://cdn.example.com/img/serum.webp',
      },
    ]);
  });

  it('omite items limpiamente cuando envío o descuento global alteran el total respecto a sum(items)', () => {
    const withShipping = builder.build({
      orderId: 'ord-ship',
      orderNumber: 'SHIP0001',
      attemptId: 'att-ship',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: baseContact,
      items: [{ name: 'Crema', quantity: 1, unitPrice: '25.00' }],
      shippingTotal: '4.00',
    });

    expect(withShipping.amountCents).toBe(2900);
    expect(withShipping.itemsIncluded).toBe(false);
    expect('items' in withShipping.payload).toBe(false);

    const withGlobalDiscount = builder.build({
      orderId: 'ord-gdisc',
      orderNumber: 'GDSC0001',
      attemptId: 'att-gdisc',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: baseContact,
      items: [{ name: 'Crema', quantity: 1, unitPrice: '25.00' }],
      globalDiscountTotal: '5.00',
    });

    expect(withGlobalDiscount.amountCents).toBe(2000);
    expect(withGlobalDiscount.itemsIncluded).toBe(false);
    expect('items' in withGlobalDiscount.payload).toBe(false);
  });

  it('sanitiza URLs de imagen, normaliza teléfono +503 y adjunta metadata mínima sin PII', () => {
    expect(
      sanitizePublicProductImageUrl('https://cdn.example.com/a.jpg'),
    ).toBe('https://cdn.example.com/a.jpg');
    expect(
      sanitizePublicProductImageUrl('http://cdn.example.com/a.jpg'),
    ).toBeUndefined();
    expect(
      sanitizePublicProductImageUrl('https://localhost/a.jpg'),
    ).toBeUndefined();
    expect(
      sanitizePublicProductImageUrl(
        'https://storage.example.com/a.jpg?X-Amz-Signature=secret123',
      ),
    ).toBeUndefined();

    const result = builder.build({
      orderId: '00000000-0000-4000-8000-000000000101',
      orderNumber: 'A7K29P4Q',
      attemptId: '00000000-0000-4000-8000-000000000201',
      redirectUri: 'https://cocoa.example.com/checkout/resultado',
      contact: {
        fullName: 'Ana López',
        email: 'ANA@EXAMPLE.COM',
        phone: '71234567',
      },
      items: [
        {
          name: 'Tratamiento',
          quantity: 1,
          unitPrice: '15.00',
          imageUrl: 'http://insecure.example.com/img.png',
        },
      ],
    });

    expect(result.payload.clientPhone).toBe('+50371234567');
    expect(result.payload.clientEmail).toBe('ana@example.com');
    expect(result.payload.metadata).toEqual({
      orderId: '00000000-0000-4000-8000-000000000101',
      attemptId: '00000000-0000-4000-8000-000000000201',
    });
    expect(result.payload.items).toEqual([
      { name: 'Tratamiento', price: '15.00', quantity: 1 },
    ]);
  });

  it('rechaza total <= 0, moneda distinta de USD, cantidad <= 0 o producto no publicado', () => {
    expect(() =>
      builder.build({
        orderId: 'ord-0',
        orderNumber: 'ZERO0001',
        attemptId: 'att-0',
        redirectUri: 'https://cocoa.example.com/checkout/resultado',
        contact: baseContact,
        items: [{ name: 'Item', quantity: 1, unitPrice: '10.00' }],
        globalDiscountTotal: '10.00',
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      builder.build({
        orderId: 'ord-eur',
        orderNumber: 'EUR00001',
        attemptId: 'att-eur',
        currency: 'EUR',
        redirectUri: 'https://cocoa.example.com/checkout/resultado',
        contact: baseContact,
        items: [{ name: 'Item', quantity: 1, unitPrice: '10.00' }],
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      builder.build({
        orderId: 'ord-qty',
        orderNumber: 'QTY00001',
        attemptId: 'att-qty',
        redirectUri: 'https://cocoa.example.com/checkout/resultado',
        contact: baseContact,
        items: [{ name: 'Item', quantity: 0, unitPrice: '10.00' }],
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      builder.build({
        orderId: 'ord-unpub',
        orderNumber: 'UNP00001',
        attemptId: 'att-unpub',
        redirectUri: 'https://cocoa.example.com/checkout/resultado',
        contact: baseContact,
        items: [
          {
            name: 'Borrador',
            quantity: 1,
            product: {
              isPublished: false,
              isActive: true,
              salePrice: '10.00',
            } as unknown as Product,
          },
        ],
      }),
    ).toThrow(BadRequestException);
  });
});
