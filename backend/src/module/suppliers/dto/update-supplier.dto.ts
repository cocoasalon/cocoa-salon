import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  normalizeNullableTrimmed,
  normalizeSalvadoranSupplierPhone,
  SUPPLIER_NAME_REGEX,
  SUPPLIER_TAXPAYER_TYPES,
  SupplierTaxpayerType,
} from './create-supplier.dto';

export class UpdateSupplierDto {
  @ApiPropertyOptional({
    description:
      'Nombre o razón social del proveedor (opcional en PATCH; si se envía, no puede ser null ni vacío)',
    minLength: 2,
    maxLength: 150,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsDefined({ message: 'El nombre del proveedor no puede ser nulo' })
  @IsString({ message: 'El nombre del proveedor debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El nombre del proveedor no puede estar vacío' })
  @MinLength(2)
  @MaxLength(150)
  @Matches(SUPPLIER_NAME_REGEX, {
    message:
      'El nombre del proveedor solo debe contener letras, espacios, tildes y ñ/Ñ',
  })
  name?: string;

  @ApiPropertyOptional({
    description:
      'Nombre de la persona de contacto (opcional en PATCH; si se envía, no puede ser null ni vacío)',
    minLength: 2,
    maxLength: 150,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsDefined({ message: 'El nombre de contacto no puede ser nulo' })
  @IsString({ message: 'El nombre de contacto debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El nombre de contacto no puede estar vacío' })
  @MinLength(2)
  @MaxLength(150)
  @Matches(SUPPLIER_NAME_REGEX, {
    message:
      'El nombre de contacto solo debe contener letras, espacios, tildes y ñ/Ñ',
  })
  contactName?: string;

  @ApiPropertyOptional({
    description:
      'Teléfono de contacto de El Salvador (opcional en PATCH; si se envía, no puede ser null ni vacío)',
    example: '+50375943334',
  })
  @ValidateIf((_o, value) => value !== undefined)
  @Transform(({ value }) => normalizeSalvadoranSupplierPhone(value))
  @IsDefined({ message: 'El teléfono del proveedor no puede ser nulo' })
  @IsString({ message: 'El teléfono del proveedor debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El teléfono del proveedor no puede estar vacío' })
  @Matches(/^\+503\d{8}$/, {
    message:
      'El teléfono debe tener 8 dígitos válidos de El Salvador (con o sin prefijo +503)',
  })
  phone?: string;

  @ApiPropertyOptional({
    description:
      'Correo electrónico de contacto (opcional en PATCH; si se envía, no puede ser null ni vacío)',
    maxLength: 150,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsDefined({ message: 'El correo electrónico no puede ser nulo' })
  @IsString({ message: 'El correo electrónico debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El correo electrónico no puede estar vacío' })
  @MaxLength(150, {
    message: 'El correo electrónico no debe exceder 150 caracteres',
  })
  @IsEmail({}, { message: 'El correo electrónico no tiene un formato válido' })
  email?: string;

  @ApiPropertyOptional({
    description:
      'Dirección física del proveedor (opcional en PATCH; si se envía, no puede ser null ni vacía, máx. 100 chars)',
    maxLength: 100,
  })
  @ValidateIf((_o, value) => value !== undefined)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsDefined({ message: 'La dirección del proveedor no puede ser nula' })
  @IsString({ message: 'La dirección del proveedor debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'La dirección del proveedor no puede estar vacía' })
  @MaxLength(100, {
    message: 'La dirección no debe exceder 100 caracteres',
  })
  address?: string;

  @ApiPropertyOptional({
    description: 'Número de Registro de Contribuyente (NRC)',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(/^\d{1,12}(-\d)?$/, {
    message: 'El NRC debe tener un formato válido (ej. 123456-7)',
  })
  nrc?: string | null;

  @ApiPropertyOptional({
    description: 'Tipo de contribuyente fiscal',
    enum: SUPPLIER_TAXPAYER_TYPES,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    const clean = normalizeNullableTrimmed(value);
    return typeof clean === 'string' ? clean.toUpperCase() : clean;
  })
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsIn(SUPPLIER_TAXPAYER_TYPES, {
    message: `El tipo de contribuyente debe ser uno de: ${SUPPLIER_TAXPAYER_TYPES.join(', ')}`,
  })
  taxpayerType?: SupplierTaxpayerType | null;

  @ApiPropertyOptional({
    description: 'Número de Identificación Tributaria (NIT)',
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @Matches(/^\d{4}-\d{6}-\d{3}-\d$|^\d{14}$/, {
    message: 'El NIT debe tener 14 dígitos (con o sin guiones)',
  })
  nit?: string | null;

  @ApiPropertyOptional({
    description: 'Actividad o giro económico del proveedor',
    maxLength: 150,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeNullableTrimmed(value))
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(150, {
    message: 'La actividad económica no debe exceder 150 caracteres',
  })
  economicActivity?: string | null;
}
