import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PosCashCalculationService } from './pos-cash-calculation.service';

describe('PosCashCalculationService - Cálculo Determinista de Efectivo y Cambio', () => {
  let service: PosCashCalculationService;

  beforeEach(() => {
    service = new PosCashCalculationService();
  });

  describe('Cálculos válidos de pago y cambio', () => {
    it('debe calcular cambio exacto para pago mayor al total', () => {
      const result = service.calculate(17.5, 20.0);

      expect(result.amountReceived).toBe(20.0);
      expect(result.change).toBe(2.5);
      expect(result.totalCents).toBe(1750);
      expect(result.amountReceivedCents).toBe(2000);
      expect(result.changeCents).toBe(250);
    });

    it('debe retornar cambio 0 cuando el pago es exacto', () => {
      const result = service.calculate(39.1, 39.1);

      expect(result.amountReceived).toBe(39.1);
      expect(result.change).toBe(0);
      expect(result.totalCents).toBe(3910);
      expect(result.amountReceivedCents).toBe(3910);
      expect(result.changeCents).toBe(0);
    });

    it('debe evitar imprecisiones clásicas de coma flotante (ej. 19.99 vs 20.00)', () => {
      const result = service.calculate(19.99, 20.0);

      expect(result.amountReceived).toBe(20.0);
      expect(result.change).toBe(0.01);
      expect(result.totalCents).toBe(1999);
      expect(result.amountReceivedCents).toBe(2000);
      expect(result.changeCents).toBe(1);
    });

    it('debe manejar centavos únicos (ej. 0.01 de diferencia)', () => {
      const result = service.calculate(0.01, 1.0);

      expect(result.change).toBe(0.99);
      expect(result.totalCents).toBe(1);
      expect(result.amountReceivedCents).toBe(100);
      expect(result.changeCents).toBe(99);
    });
  });

  describe('Validaciones de pago insuficiente', () => {
    it('debe rechazar con INSUFFICIENT_PAYMENT si el monto recibido es menor al total', () => {
      expect.assertions(3);
      try {
        service.calculate(50.0, 49.99);
      } catch (err: any) {
        expect(err).toBeInstanceOf(UnprocessableEntityException);
        const response = err.getResponse();
        expect(response.code).toBe('INSUFFICIENT_PAYMENT');
        expect(response.message).toContain(
          'El monto recibido ($49.99) es inferior al total a cobrar ($50.00)',
        );
      }
    });

    it('debe rechazar si falta solo 1 centavo (17.50 vs 17.49)', () => {
      expect(() => service.calculate(17.5, 17.49)).toThrow(
        UnprocessableEntityException,
      );
    });
  });

  describe('Validaciones de formato numérico y precisión', () => {
    it('debe rechazar montos con más de 2 decimales en amountReceived sin redondear silenciosamente', () => {
      expect(() => service.calculate(20.0, 20.005)).toThrow(
        BadRequestException,
      );
      expect(() => service.calculate(20.0, 20.001)).toThrow(
        BadRequestException,
      );
    });

    it('debe rechazar montos con más de 2 decimales en total', () => {
      expect(() => service.calculate(19.999, 20.0)).toThrow(
        BadRequestException,
      );
    });

    it('debe rechazar valores no numéricos, NaN o Infinity', () => {
      expect(() => service.calculate(NaN, 20.0)).toThrow(BadRequestException);
      expect(() => service.calculate(20.0, NaN)).toThrow(BadRequestException);
      expect(() => service.calculate(Infinity, 20.0)).toThrow(
        BadRequestException,
      );
      expect(() => service.calculate(20.0, -Infinity)).toThrow(
        BadRequestException,
      );
      expect(() =>
        service.calculate('20.0' as unknown as number, 20.0),
      ).toThrow(BadRequestException);
      expect(() => service.calculate(20.0, null as unknown as number)).toThrow(
        BadRequestException,
      );
      expect(() =>
        service.calculate(20.0, undefined as unknown as number),
      ).toThrow(BadRequestException);
    });

    it('debe rechazar total <= 0', () => {
      expect(() => service.calculate(0, 20.0)).toThrow(BadRequestException);
      expect(() => service.calculate(-10.0, 20.0)).toThrow(BadRequestException);
    });

    it('debe rechazar amountReceived <= 0', () => {
      expect(() => service.calculate(20.0, 0)).toThrow(BadRequestException);
      expect(() => service.calculate(20.0, -5.0)).toThrow(BadRequestException);
    });

    it('debe manejar pagos con montos elevados manteniendo precisión en centavos', () => {
      const result = service.calculate(15420.75, 16000.0);
      expect(result.amountReceived).toBe(16000.0);
      expect(result.change).toBe(579.25);
      expect(result.totalCents).toBe(1542075);
      expect(result.amountReceivedCents).toBe(1600000);
      expect(result.changeCents).toBe(57925);
    });
  });
});
