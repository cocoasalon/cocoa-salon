/**
 * Utilidades para la validación y normalización canónica de nombre de usuario (ERP).
 */

export const USERNAME_REGEX = /^[a-z0-9._-]{3,50}$/;

/**
 * Normaliza un nombre de usuario aplicando trim() y toLowerCase().
 */
export function normalizeUsername(rawUsername: string): string {
  if (typeof rawUsername !== 'string') {
    return '';
  }
  return rawUsername.trim().toLowerCase();
}

/**
 * Valida si una cadena cumple con la regla sintáctica de username:
 * 3 a 30 caracteres alfanuméricos en minúsculas, punto, guion o guion bajo.
 */
export function isValidUsername(username: string): boolean {
  if (typeof username !== 'string') {
    return false;
  }
  return USERNAME_REGEX.test(username);
}

/**
 * Sanitiza y deriva una base válida para username a partir del email o nombre.
 * Si el prefijo derivado tiene menos de 3 caracteres, se completa o ajusta.
 */
export function deriveUsernameBase(source: string): string {
  if (!source || typeof source !== 'string') {
    return 'user';
  }
  const prefix = source.split('@')[0] || '';
  const cleaned = prefix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');

  if (cleaned.length < 3) {
    return (cleaned + 'user').slice(0, 50);
  }
  return cleaned.slice(0, 50);
}
