import { BadRequestException } from '@nestjs/common';

export const SALVADORAN_PHONE_REGEX =
  /^(?:(\+503[1-9]\d{7})|([1-9]\d{7})|([1-9]\d{3} \d{4}))$/;

export function validateAndNormalizeSalvadoranPhone(phone: unknown): string {
  if (typeof phone !== 'string') {
    throw new BadRequestException({
      code: 'INVALID_CONTACT_PHONE',
      message: 'El teléfono de contacto debe ser una cadena de texto válida',
      details: { field: 'contact.phone' },
    });
  }

  if (/[\t\n\r\u200B\u00A0]/.test(phone)) {
    throw new BadRequestException({
      code: 'INVALID_CONTACT_PHONE',
      message: 'El formato del teléfono de contacto salvadoreño no es válido',
      details: { field: 'contact.phone' },
    });
  }

  const match = phone.match(SALVADORAN_PHONE_REGEX);
  if (!match) {
    throw new BadRequestException({
      code: 'INVALID_CONTACT_PHONE',
      message:
        'El formato del teléfono de contacto salvadoreño no es válido (ej. 71234567, 7123 4567, +50371234567)',
      details: { field: 'contact.phone' },
    });
  }

  if (match[1]) {
    return match[1];
  }

  if (match[2]) {
    return `+503${match[2]}`;
  }

  return `+503${match[3].replace(' ', '')}`;
}
