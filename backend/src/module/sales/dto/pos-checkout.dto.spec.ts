import { ValidationPipe, BadRequestException, HttpStatus } from '@nestjs/common';
import { PosCheckoutDto } from './pos-checkout.dto';
import { PosPaymentMethod } from '../enums/pos-payment-method.enum';
import { PosItemType } from '../enums/pos-item-type.enum';

describe('PosCheckoutDto - Endurecimiento de Validación de paymentMethod y amountReceived', () => {
  let targetPipe: ValidationPipe;

  beforeEach(() => {
    targetPipe = new ValidationPipe({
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

  const baseItem = {
    itemType: PosItemType.PRODUCT,
    productId: '123e4567-e89b-42d3-a456-426614174001',
    quantity: 1,
  };

  describe('Validación estricta de CASH y amountReceived (HTTP 400 VALIDATION_ERROR con details[].field === "amountReceived")', () => {
    it('debe rechazar cuando paymentMethod es CASH y amountReceived está ausente (undefined)', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        items: [baseItem],
      };

      try {
        await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
        fail('Debería haber lanzado BadRequestException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        expect(resp.code).toBe('VALIDATION_ERROR');
        const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
        expect(fieldErr).toBeDefined();
        expect(fieldErr.errors.length).toBeGreaterThan(0);
      }
    });

    it('debe rechazar cuando amountReceived es null en CASH', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: null,
        items: [baseItem],
      };

      try {
        await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
        fail('Debería haber lanzado BadRequestException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
        expect(fieldErr).toBeDefined();
      }
    });

    it('debe rechazar cuando amountReceived es string vacío "" o espacios en CASH', async () => {
      for (const emptyVal of ['', '   ']) {
        const payload = {
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: emptyVal,
          items: [baseItem],
        };

        try {
          await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
          fail(`Debería haber rechazado valor vacío: "${emptyVal}"`);
        } catch (err: any) {
          expect(err).toBeInstanceOf(BadRequestException);
          const resp = err.getResponse();
          const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
          expect(fieldErr).toBeDefined();
        }
      }
    });

    it('debe rechazar explícitamente booleanos (true y false) sin coerción silenciosa a números', async () => {
      for (const boolVal of [true, false]) {
        const payload = {
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: boolVal,
          items: [baseItem],
        };

        try {
          await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
          fail(`Debería haber rechazado booleano: ${boolVal}`);
        } catch (err: any) {
          expect(err).toBeInstanceOf(BadRequestException);
          const resp = err.getResponse();
          const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
          expect(fieldErr).toBeDefined();
        }
      }
    });

    it('debe rechazar amountReceived cuando se envía como string numérico "20.00"', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: '20.00',
        items: [baseItem],
      };

      try {
        await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
        fail('Debería haber rechazado string numérico');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
        expect(fieldErr).toBeDefined();
      }
    });

    it('debe rechazar amountReceived igual a 0 o negativo', async () => {
      for (const invalidAmount of [0, -5, -0.01]) {
        const payload = {
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: invalidAmount,
          items: [baseItem],
        };

        try {
          await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
          fail(`Debería haber rechazado monto: ${invalidAmount}`);
        } catch (err: any) {
          expect(err).toBeInstanceOf(BadRequestException);
          const resp = err.getResponse();
          const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
          expect(fieldErr).toBeDefined();
        }
      }
    });

    it('debe rechazar amountReceived con más de 2 decimales (ej. 10.123)', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 10.123,
        items: [baseItem],
      };

      try {
        await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
        fail('Debería haber rechazado precisión mayor a 2 decimales');
      } catch (err: any) {
        expect(err).toBeInstanceOf(BadRequestException);
        const resp = err.getResponse();
        const fieldErr = resp.details.find((d: any) => d.field === 'amountReceived');
        expect(fieldErr).toBeDefined();
      }
    });

    it('debe aceptar amountReceived válido en CASH (número finito con hasta 2 decimales)', async () => {
      const payload = {
        paymentMethod: PosPaymentMethod.CASH,
        amountReceived: 50.0,
        items: [baseItem],
      };

      const transformed = await targetPipe.transform(payload, {
        type: 'body',
        metatype: PosCheckoutDto,
      });

      expect(transformed.amountReceived).toBe(50.0);
      expect(typeof transformed.amountReceived).toBe('number');
    });
  });

  describe('Validación estricta de paymentMethod (Enum y no-array)', () => {
    it('debe rechazar métodos de pago desconocidos o arrays (pagos mixtos)', async () => {
      for (const invalidMethod of ['BITCOIN', ['CASH', 'CARD'], null, 123]) {
        const payload = {
          paymentMethod: invalidMethod,
          amountReceived: 50.0,
          items: [baseItem],
        };

        try {
          await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
          fail(`Debería haber rechazado paymentMethod: ${JSON.stringify(invalidMethod)}`);
        } catch (err: any) {
          expect(err).toBeInstanceOf(BadRequestException);
          const resp = err.getResponse();
          const fieldErr = resp.details.find((d: any) => d.field === 'paymentMethod');
          expect(fieldErr).toBeDefined();
        }
      }
    });

    it('debe aceptar CARD y TRANSFER sin exigir amountReceived', async () => {
      for (const method of [PosPaymentMethod.CARD, PosPaymentMethod.TRANSFER]) {
        const payload = {
          paymentMethod: method,
          items: [baseItem],
        };

        const transformed = await targetPipe.transform(payload, {
          type: 'body',
          metatype: PosCheckoutDto,
        });

        expect(transformed.paymentMethod).toBe(method);
        expect(transformed.amountReceived).toBeUndefined();
      }
    });
  });

  describe('Rechazo de propiedades manipulables (forbidNonWhitelisted: true)', () => {
    it('debe rechazar campos prohibidos enviados por el cliente (totalAmount, change, tax, stock)', async () => {
      const forbiddenProperties = ['totalAmount', 'change', 'tax', 'stock'];

      for (const prop of forbiddenProperties) {
        const payload = {
          paymentMethod: PosPaymentMethod.CASH,
          amountReceived: 50.0,
          items: [baseItem],
          [prop]: 100,
        };

        try {
          await targetPipe.transform(payload, { type: 'body', metatype: PosCheckoutDto });
          fail(`Debería haber rechazado propiedad prohibida: ${prop}`);
        } catch (err: any) {
          expect(err).toBeInstanceOf(BadRequestException);
          const resp = err.getResponse();
          expect(resp.code).toBe('VALIDATION_ERROR');
          const hasForbiddenErr = resp.details.some(
            (d: any) => d.field === prop || d.errors.some((e: string) => e.includes(prop)),
          );
          expect(hasForbiddenErr).toBe(true);
        }
      }
    });
  });
});
