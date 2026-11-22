import { BadRequestException } from '@nestjs/common';
import {
  validateAndNormalizeSalvadoranPhone,
  SALVADORAN_PHONE_REGEX,
} from './salvadoran-phone.validator';

describe('SalvadoranPhoneValidator', () => {
  describe('Formatos permitidos y normalizacion canonica', () => {
    const validCases = [
      { input: '71234567', expected: '+50371234567' },
      { input: '7123 4567', expected: '+50371234567' },
      { input: '+50371234567', expected: '+50371234567' },
      { input: '10000000', expected: '+50310000000' },
      { input: '99999999', expected: '+50399999999' },
    ];

    validCases.forEach(({ input, expected }) => {
      it(`debe aceptar y normalizar: ${input} -> ${expected}`, () => {
        const result = validateAndNormalizeSalvadoranPhone(input);
        expect(result).toBe(expected);
        expect(result.startsWith('+503')).toBe(true);
      });
    });
  });

  describe('Rechazos obligatorios y estructura de error INVALID_CONTACT_PHONE', () => {
    const invalidCases = [
      { input: '01234567', reason: 'Primer digito local 0' },
      { input: '+50301234567', reason: 'Prefijo +503 con primer digito local 0' },
      { input: '7123456', reason: 'Longitud de 7 digitos' },
      { input: '712345678', reason: 'Longitud de 9 digitos' },
      { input: '+50471234567', reason: 'Otro codigo de pais (+504)' },
      { input: '7123-4567', reason: 'Guiones intermedios' },
      { input: '+503-7123-4567', reason: 'Guiones con prefijo' },
      { input: '7123abcd', reason: 'Texto al final' },
      { input: 'texto', reason: 'Texto' },
      { input: '', reason: 'Cadena vacia' },
      { input: '   ', reason: 'Espacios' },
      { input: ' 71234567', reason: 'Espacio inicial malformado' },
      { input: '71234567 ', reason: 'Espacio final malformado' },
      { input: '  71234567  ', reason: 'Espacios en extremos malformados' },
      { input: '+503 71234567', reason: 'Espacio tras +503' },
      { input: '+503+50371234567', reason: 'Prefijo +503 duplicado' },
      { input: '7 123 4567', reason: 'Espacios fuera de regla' },
      { input: '7123  4567', reason: 'Multiples espacios consecutivos' },
      { input: '71234567\u200B', reason: 'Caracter invisible Zero-Width Space' },
      { input: '\t71234567', reason: 'Tabulacion' },
      { input: '71234567\n', reason: 'Salto de linea' },
      { input: 71234567, reason: 'Entrada no string: number' },
      { input: null, reason: 'Entrada no string: null' },
      { input: undefined, reason: 'Entrada no string: undefined' },
      { input: {}, reason: 'Entrada no string: object' },
      { input: ['71234567'], reason: 'Entrada no string: array' },
    ];

    invalidCases.forEach(({ input, reason }) => {
      it(`debe rechazar: ${reason} (${JSON.stringify(input)})`, () => {
        try {
          validateAndNormalizeSalvadoranPhone(input);
          fail(`Se esperaba que fallara para: ${reason}`);
        } catch (error: any) {
          expect(error).toBeInstanceOf(BadRequestException);
          const response = error.getResponse();
          expect(response).toMatchObject({
            code: 'INVALID_CONTACT_PHONE',
            details: { field: 'contact.phone' },
          });
        }
      });
    });
  });

  describe('Constante de regex centralizada', () => {
    it('debe estar definida la expresion regular sin duplicacion', () => {
      expect(SALVADORAN_PHONE_REGEX).toBeInstanceOf(RegExp);
    });
  });
});
