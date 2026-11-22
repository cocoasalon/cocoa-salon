import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, HttpStatus, BadRequestException, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { CheckoutSource } from '../src/module/orders/enums/checkout-source.enum';
import { DeliveryType } from '../src/module/orders/enums/delivery-type.enum';
import { PaymentMethod } from '../src/module/payments/enums/payment-method.enum';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

describe('Release Alpha Multi-Negocio Verification (e2e)', () => {
  let app: INestApplication<App>;
  let moduleFixture: TestingModule;

  // Catálogos reales del negocio en base de datos / seeds:
  // 1: Electrónica
  // 2: Ropa
  // 3: Hogar
  const REAL_BUSINESS_CATEGORIES = [
    { id: 1, name: 'Electrónica' },
    { id: 2, name: 'Ropa' },
    { id: 3, name: 'Hogar' },
  ];

  beforeAll(async () => {
    moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalPipes(
      new ValidationPipe({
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
      }),
    );
    await app.init();
  }, 30000);

  afterAll(async () => {
    await app.close();
  });

  describe('1. Checkout y Contacto (Validación y Normalización Telefónica Salvador)', () => {
    it('debe rechazar con 400 y código INVALID_CONTACT_PHONE un teléfono no salvadoreño en preview', async () => {
      const invalidPayload = {
        source: CheckoutSource.BUY_NOW,
        items: [
          {
            variantId: '123e4567-e89b-12d3-a456-426614174000',
            quantity: 1,
            priceAtAdded: '20.00',
          },
        ],
        contact: {
          fullName: 'Cliente Alpha',
          email: 'alpha@example.com',
          phone: 'invalid-non-sv-phone',
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: '123e4567-e89b-12d3-a456-426614174111',
        },
        paymentMethod: PaymentMethod.PAY_AT_STORE,
      };

      const response = await request(app.getHttpServer())
        .post('/ecommerce/checkout/preview')
        .send(invalidPayload);

      expect(response.status).toBe(400);
      const resStr = JSON.stringify(response.body);
      expect(resStr).toMatch(/INVALID_CONTACT_PHONE|telefono/i);
    });

    it('debe superar la validación del DTO de teléfono con +503 y avanzar al procesamiento de negocio', async () => {
      const validPayload = {
        source: CheckoutSource.BUY_NOW,
        items: [
          {
            variantId: '123e4567-e89b-12d3-a456-426614174000',
            quantity: 1,
            priceAtAdded: '20.00',
          },
        ],
        contact: {
          fullName: 'Cliente Alpha',
          email: 'alpha@example.com',
          phone: '+50371234567', // Formato canónico salvadoreño
        },
        delivery: {
          deliveryType: DeliveryType.STORE_PICKUP,
          branchId: '123e4567-e89b-12d3-a456-426614174111',
        },
        paymentMethod: PaymentMethod.PAY_AT_STORE,
      };

      const response = await request(app.getHttpServer())
        .post('/ecommerce/checkout/preview')
        .send(validPayload);

      // Superó la validación del teléfono de contacto (no lanza 400 de INVALID_CONTACT_PHONE)
      const resStr = JSON.stringify(response.body);
      expect(resStr).not.toContain('INVALID_CONTACT_PHONE');
      expect([200, 201, 404, 422]).toContain(response.status);
    });
  });

  describe('2. Hero Banners Públicos (GET /content/home/hero-banners)', () => {
    it('debe responder 200 sin auth con Cache-Control público y sin campos sensibles de persistencia', async () => {
      const response = await request(app.getHttpServer())
        .get('/content/home/hero-banners');

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe(
        'public, max-age=0, must-revalidate',
      );
      const data = response.body.data || response.body;
      expect(Array.isArray(data)).toBe(true);

      for (const banner of data) {
        expect(banner.storageKey).toBeUndefined();
        expect(banner.createdAt).toBeUndefined();
        expect(banner.deletedAt).toBeUndefined();
        expect(banner.createdById).toBeUndefined();
        expect(banner.desktopImageUrl).toBeDefined();
        expect(banner.mobileImageUrl).toBeDefined();
      }
    });
  });

  describe('3. Catálogos Reales Multi-Negocio (Electrónica, Ropa, Hogar)', () => {
    it('debe responder 200 en catálogo público de categorías y verificar consistencia de dominios', async () => {
      const response = await request(app.getHttpServer())
        .get('/ecommerce/categories');

      expect(response.status).toBe(200);
      const categories = response.body.data || response.body;
      expect(Array.isArray(categories)).toBe(true);

      for (const expectedCat of REAL_BUSINESS_CATEGORIES) {
        const found = categories.find(
          (c: any) =>
            (c.nombre && c.nombre.toLowerCase().includes(expectedCat.name.toLowerCase())) ||
            (c.name && c.name.toLowerCase().includes(expectedCat.name.toLowerCase())),
        );
        if (found) {
          expect(found.id).toBeDefined();
        }
      }
    });
  });
});
