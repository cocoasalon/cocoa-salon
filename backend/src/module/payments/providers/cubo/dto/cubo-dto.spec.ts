import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CuboCreatePaymentDto,
  serializeCuboCreatePaymentDto,
} from './cubo-create-payment.dto';
import { parseAndValidateCuboPaymentResponse } from './cubo-payment-response.dto';
import {
  CUBO_WEBHOOK_REJECTED_FIXTURE,
  CUBO_WEBHOOK_SUCCEEDED_FIXTURE,
} from '../fixtures/cubo-webhooks.fixture';

const validCreatePayload = () => ({
  description: '  Compra Cocoa Salon  ',
  amount: 4051,
  redirectUri: 'https://cocoa.example.com/checkout/resultado',
  metadata: {
    orderId: '00000000-0000-4000-8000-000000000101',
    attemptId: '00000000-0000-4000-8000-000000000201',
  },
  clientName: 'Cliente Prueba',
  clientEmail: 'cliente@example.com',
  clientPhone: '+50371234567',
  items: [
    {
      name: 'Shampoo Hidratante',
      price: '40.51',
      quantity: 1,
      url: 'https://cdn.example.com/products/shampoo.webp',
    },
  ],
  branchId: 12,
});

describe('BE-CUBO-04: Cubo DTOs, Response Validator & Webhook Fixtures', () => {
  const prevNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
  });

  describe('CuboCreatePaymentDto', () => {
    it('valida payload completo, aplica trim y omite monthlyInstallmentId por defecto al serializar', async () => {
      const dto = plainToInstance(CuboCreatePaymentDto, validCreatePayload());
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.description).toBe('Compra Cocoa Salon');

      const serialized = serializeCuboCreatePaymentDto(dto);
      expect('monthlyInstallmentId' in serialized).toBe(false);
      expect(serialized.branchId).toBe(12);
    });

    it('acepta payload sin campos opcionales (clientName, monthlyInstallmentId, branchId, item.url)', async () => {
      const base = validCreatePayload();
      delete (base as any).clientName;
      delete (base as any).branchId;
      delete (base.items[0] as any).url;

      const dto = plainToInstance(CuboCreatePaymentDto, base);
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);

      const serialized = serializeCuboCreatePaymentDto(dto);
      expect('clientName' in serialized).toBe(false);
      expect('branchId' in serialized).toBe(false);
      expect('monthlyInstallmentId' in serialized).toBe(false);
    });

    it.each([
      ['description vacío', { description: '   ' }],
      ['amount decimal', { amount: 40.51 }],
      ['amount cero', { amount: 0 }],
      ['amount negativo', { amount: -100 }],
      ['redirectUri http:// en production', { redirectUri: 'http://cocoa.example.com/ret' }],
      ['redirectUri con credenciales', { redirectUri: 'https://u:p@cocoa.example.com/ret' }],
      ['redirectUri con fragmento', { redirectUri: 'https://cocoa.example.com/ret#x' }],
      ['metadata sin orderId', { metadata: { orderId: '', attemptId: 'att-1' } }],
      ['metadata sin attemptId', { metadata: { orderId: 'ord-1', attemptId: '' } }],
      ['clientEmail inválido', { clientEmail: 'correo-invalido' }],
      ['clientPhone sin prefijo +', { clientPhone: '71234567' }],
      ['items vacío', { items: [] }],
      ['item.price sin 2 decimales ("10")', { items: [{ name: 'A', price: '10', quantity: 1 }] }],
      ['item.price con 1 decimal ("10.5")', { items: [{ name: 'A', price: '10.5', quantity: 1 }] }],
      ['item.price numérico (10.5)', { items: [{ name: 'A', price: 10.5, quantity: 1 }] }],
      ['item.quantity <= 0', { items: [{ name: 'A', price: '10.00', quantity: 0 }] }],
      ['item.url con http://', { items: [{ name: 'A', price: '10.00', quantity: 1, url: 'http://cdn.example.com/a.jpg' }] }],
      ['branchId no numérico', { branchId: 'sucursal-1' }],
    ])('rechaza entrada inválida: %s', async (_label, patch) => {
      const payload = { ...validCreatePayload(), ...patch };
      const dto = plainToInstance(CuboCreatePaymentDto, payload);
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
    });
  });

  describe('CuboPaymentResponseDto & parseAndValidateCuboPaymentResponse', () => {
    it('valida respuesta externa de Cubo conservando startingDate y endingDate como metadatos opacos', () => {
      const parsed = parseAndValidateCuboPaymentResponse({
        paymentIntentToken: 'pi_cubo_123456',
        amount: '40.51',
        currency: { iso: 'USD', symbol: '$', name: 'US Dollar' },
        cuboRedirectUri: 'https://checkout.cubopago.com/session/pi_cubo_123456',
        startingDate: '2026-12-15T16:00:00Z',
        endingDate: '2026-12-15T16:15:00Z',
      });

      expect(parsed.paymentIntentToken).toBe('pi_cubo_123456');
      expect(parsed.amount).toBe('40.51');
      expect(parsed.currency.iso).toBe('USD');
      expect(parsed.cuboRedirectUri).toBe(
        'https://checkout.cubopago.com/session/pi_cubo_123456',
      );
      expect(parsed.startingDate).toBe('2026-12-15T16:00:00Z');
      expect(parsed.endingDate).toBe('2026-12-15T16:15:00Z');
    });

    it.each([
      'https://evil.example.com/phish',
      'http://checkout.cubopago.com/session/1',
      'https://user:pass@checkout.cubopago.com/session/1',
      'https://checkout.cubopago.com/session/1#frag',
    ])(
      'rechaza cuboRedirectUri hacia origen no autorizado o inseguro: %s',
      (badRedirect) => {
        expect(() =>
          parseAndValidateCuboPaymentResponse({
            paymentIntentToken: 'pi_cubo_123456',
            amount: '40.51',
            currency: { iso: 'USD' },
            cuboRedirectUri: badRedirect,
          }),
        ).toThrow();
      },
    );
  });

  describe('Fixtures sanitizados de Webhooks Cubo', () => {
    it('expone estructura consistente y sin secretos para SUCCEEDED y REJECTED', () => {
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.status).toBe('SUCCEEDED');
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.event).toBe('PAYMENT_SUCCEEDED');
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.authorizationCode).toBe('AUTH001');
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.currency.iso).toBe('USD');
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.metadata.orderId).toBeTruthy();
      expect(CUBO_WEBHOOK_SUCCEEDED_FIXTURE.metadata.attemptId).toBeTruthy();

      expect(CUBO_WEBHOOK_REJECTED_FIXTURE.status).toBe('REJECTED');
      expect(CUBO_WEBHOOK_REJECTED_FIXTURE.event).toBe('PAYMENT_REJECTED');
      expect(CUBO_WEBHOOK_REJECTED_FIXTURE.rejectionCode).toBe(
        'INSUFFICIENT_FUNDS',
      );
      expect(CUBO_WEBHOOK_REJECTED_FIXTURE.rejectionReason).toBeTruthy();
      expect(CUBO_WEBHOOK_REJECTED_FIXTURE.currency.iso).toBe('USD');
    });
  });
});
