import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const SUPPLIER_TAXPAYER_TYPES = [
  'GRAN_CONTRIBUYENTE',
  'MEDIANO_CONTRIBUYENTE',
  'PEQUENO_CONTRIBUYENTE',
  'OTRO',
] as const;

export type SupplierTaxpayerType = (typeof SUPPLIER_TAXPAYER_TYPES)[number];

export function normalizeNullableTrimmed(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  return value;
}

export function normalizeSalvadoranSupplierPhone(value: unknown): unknown {
  if (value === null) return null;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const digits = trimmed.replace(/[^\d+]/g, '');
  if (/^\d{8}$/.test(digits)) {
    return `+503${digits}`;
  }
  if (/^\+503\d{8}$/.test(digits)) {
    return digits;
  }
  return trimmed;
}

export class CreateSupplierDto {
  @ApiProperty({
    description: 'Nombre o razón social del proveedor (mínimo 2 caracteres)',
    example: 'Distribuidora San Salvador',
    minLength: 2,
    maxLength: 150,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  name!: string;

  @ApiPropertyOptional({
    description: 'Nombre de la persona de contacto',
    example: 'Juan Pérez',
    maxLength: 150,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(150)
  contactName?: string | null;

  @ApiPropertyOptional({
    description:
      'Teléfono de contacto de El Salvador: 8 dígitos con o sin prefijo +503 (ej. 75943334 o +50375943334)',
    example: '+50375943334',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeSalvadoranSupplierPhone(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(/^\+503\d{8}$/, {
    message:
      'El teléfono debe tener 8 dígitos válidos de El Salvador (con o sin prefijo +503)',
  })
  phone?: string | null;

  @ApiPropertyOptional({
    description: 'Correo electrónico de contacto',
    example: 'contacto@sansalvador.sv',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    const clean = normalizeNullableTrimmed(value);
    return typeof clean === 'string' ? clean.toLowerCase() : clean;
  })
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsEmail()
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Dirección física del proveedor (máximo 100 caracteres)',
    example: 'Calle Principal #123, San Salvador',
    maxLength: 100,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(100, {
    message: 'La dirección no debe exceder 100 caracteres',
  })
  address?: string | null;

  @ApiPropertyOptional({
    description: 'Número de Registro de Contribuyente (NRC), opcional',
    example: '123456-7',
    maxLength: 30,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(/^\d{1,12}(-\d)?$/, {
    message: 'El NRC debe contener solo dígitos y guion opcional (ej. 123456-7)',
  })
  @MaxLength(30)
  nrc?: string | null;

  @ApiPropertyOptional({
    description: 'Tipo de contribuyente (opcional)',
    enum: SUPPLIER_TAXPAYER_TYPES,
    example: 'MEDIANO_CONTRIBUYENTE',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    const clean = normalizeNullableTrimmed(value);
    return typeof clean === 'string' ? clean.toUpperCase() : clean;
  })
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsIn(SUPPLIER_TAXPAYER_TYPES, {
    message: `taxpayerType debe ser uno de: ${SUPPLIER_TAXPAYER_TYPES.join(', ')}`,
  })
  taxpayerType?: SupplierTaxpayerType | null;

  @ApiPropertyOptional({
    description: 'NIT salvadoreño (14 dígitos con o sin guiones, opcional)',
    example: '0614-123456-101-2',
    maxLength: 30,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(/^(\d{4}-\d{6}-\d{3}-\d|\d{14})$/, {
    message:
      'El NIT debe tener 14 dígitos válidos (ej. 0614-123456-101-2 o 06141234561012)',
  })
  @MaxLength(30)
  nit?: string | null;

  @ApiPropertyOptional({
    description: 'Actividad económica registrada (opcional, máx. 150 caracteres)',
    example: 'Venta al por mayor de productos cosméticos',
    maxLength: 150,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(150)
  economicActivity?: string | null;
}
