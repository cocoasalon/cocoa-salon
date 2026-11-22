import {
  normalizeUsername,
  isValidUsername,
  deriveUsernameBase,
} from './username.util';

describe('UsernameUtil (BE-ERP-USERNAME)', () => {
  describe('normalizeUsername', () => {
    it('debe colapsar mayúsculas y espacios extremos a minúsculas canónicas', () => {
      expect(normalizeUsername('  Fernando  ')).toBe('fernando');
      expect(normalizeUsername('FERNANDO')).toBe('fernando');
      expect(normalizeUsername('feRnAnDo.dev')).toBe('fernando.dev');
    });

    it('debe retornar cadena vacía si no es string', () => {
      expect(normalizeUsername(null as any)).toBe('');
      expect(normalizeUsername(undefined as any)).toBe('');
    });
  });

  describe('isValidUsername', () => {
    it('debe aceptar nombres de usuario válidos de 3 a 30 caracteres alfanuméricos, punto, guion o guion bajo', () => {
      expect(isValidUsername('usr')).toBe(true);
      expect(isValidUsername('fernando.dev')).toBe(true);
      expect(isValidUsername('carlos_lopez-99')).toBe(true);
      expect(isValidUsername('a'.repeat(30))).toBe(true);
    });

    it('debe rechazar nombres de usuario inválidos (longitud, caracteres prohibidos, mayúsculas no normalizadas)', () => {
      expect(isValidUsername('ab')).toBe(false); // muy corto
      expect(isValidUsername('a'.repeat(31))).toBe(false); // muy largo
      expect(isValidUsername('fernando@dev')).toBe(false); // carácter prohibido
      expect(isValidUsername('carlos lopez')).toBe(false); // espacio intermedio
      expect(isValidUsername('FERNANDO')).toBe(false); // mayúscula no normalizada
    });
  });

  describe('deriveUsernameBase', () => {
    it('debe derivar base sanitizada a partir del email', () => {
      expect(deriveUsernameBase('carlos.lopez@empresa.local')).toBe('carlos.lopez');
      expect(deriveUsernameBase('a+tag@empresa.local')).toBe('atag');
      expect(deriveUsernameBase('ab@empresa.local')).toBe('abuser');
    });
  });
});
