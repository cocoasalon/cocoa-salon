import { Transform, Type, instanceToPlain } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { validateCuboReturnUrl } from '../../../../../config/cubo.config';

@ValidatorConstraint({ name: 'cuboTrustedRedirectUri', async: false })
class CuboTrustedRedirectUriConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      validateCuboReturnUrl(value, process.env.NODE_ENV || 'development');
      return true;
    } catch {
      return false;
    }
  }

  defaultMessage(): string {
    return 'redirectUri debe ser una URL HTTPS válida sin credenciales ni fragmentos.';
  }
}

@ValidatorConstraint({ name: 'cuboInstallmentId', async: false })
class CuboInstallmentIdConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === undefined) return true;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'number') return Number.isInteger(value) && value > 0;
    return false;
  }

  defaultMessage(): string {
    return 'monthlyInstallmentId debe ser una cadena no vacía o entero positivo.';
  }
}

export class CuboPaymentMetadataDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'metadata.orderId es obligatorio.' })
  orderId!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'metadata.attemptId es obligatorio.' })
  attemptId!: string;
}

export class CuboPaymentItemDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'El nombre del ítem es obligatorio.' })
  name!: string;

  @IsString({ message: 'price debe ser una cadena decimal de dos posiciones.' })
  @Matches(/^\d+\.\d{2}$/, {
    message: 'price debe tener formato decimal exacto de dos posiciones (ej. 10.50).',
  })
  price!: string;

  @IsInt({ message: 'quantity debe ser un número entero.' })
  @Min(1, { message: 'quantity debe ser mayor que cero.' })
  quantity!: number;

  @IsOptional()
  @IsUrl(
    {
      protocols: ['https'],
      require_protocol: true,
      require_valid_protocol: true,
    },
    { message: 'url del ítem debe usar esquema https:// válido.' },
  )
  url?: string;
}

export class CuboCreatePaymentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'description es obligatorio.' })
  description!: string;

  @IsInt({ message: 'amount debe ser un entero positivo en centavos.' })
  @Min(1, { message: 'amount debe ser mayor o igual a 1 centavo.' })
  amount!: number;

  @IsString()
  @IsNotEmpty()
  @Validate(CuboTrustedRedirectUriConstraint)
  redirectUri!: string;

  @IsDefined({ message: 'metadata es obligatorio.' })
  @ValidateNested()
  @Type(() => CuboPaymentMetadataDto)
  metadata!: CuboPaymentMetadataDto;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'clientName no puede estar vacío cuando se envía.' })
  clientName?: string;

  @IsOptional()
  @IsEmail({}, { message: 'clientEmail debe tener un formato de correo válido.' })
  clientEmail?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{6,14}$/, {
    message: 'clientPhone debe cumplir formato internacional E.164 (ej. +50371234567).',
  })
  clientPhone?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'items debe contener al menos un artículo.' })
  @ValidateNested({ each: true })
  @Type(() => CuboPaymentItemDto)
  items?: CuboPaymentItemDto[];

  @IsOptional()
  @Validate(CuboInstallmentIdConstraint)
  monthlyInstallmentId?: string | number;

  @IsOptional()
  @IsInt({ message: 'branchId externo debe ser un entero numérico.' })
  branchId?: number;
}

/** Serializa el DTO omitiendo propiedades opcionales undefined. */
export function serializeCuboCreatePaymentDto(
  dto: CuboCreatePaymentDto,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(instanceToPlain(dto))) as Record<
    string,
    unknown
  >;
}
