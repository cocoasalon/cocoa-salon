import { Type, plainToInstance } from 'class-transformer';
import {
  IsDefined,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  validateSync,
} from 'class-validator';

const AUTHORIZED_CUBO_PAYMENT_HOST_REGEX = /^([a-z0-9-]+\.)*cubopago\.com$/i;

@ValidatorConstraint({ name: 'cuboAuthorizedRedirectUri', async: false })
class CuboAuthorizedRedirectUriConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown): boolean {
    if (typeof value !== 'string' || !value.trim()) return false;
    const trimmed = value.trim();
    if (trimmed.includes('#')) return false;

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return false;
    }

    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password || parsed.hash) return false;
    return AUTHORIZED_CUBO_PAYMENT_HOST_REGEX.test(parsed.hostname);
  }

  defaultMessage(): string {
    return 'cuboRedirectUri debe ser una URL HTTPS perteneciente al dominio autorizado de Cubo (*.cubopago.com).';
  }
}

export class CuboCurrencyDto {
  @IsString()
  @IsNotEmpty({ message: 'currency.iso es obligatorio.' })
  iso!: string;

  @IsOptional()
  @IsString()
  symbol?: string;

  @IsOptional()
  @IsString()
  name?: string;
}

export class CuboPaymentResponseDto {
  @IsString()
  @IsNotEmpty({ message: 'paymentIntentToken es obligatorio en la respuesta de Cubo.' })
  paymentIntentToken!: string;

  @IsString()
  @Matches(/^\d+\.\d{2}$/, {
    message: 'amount en respuesta debe ser una cadena decimal de dos posiciones.',
  })
  amount!: string;

  @IsDefined({ message: 'currency es obligatorio en la respuesta de Cubo.' })
  @ValidateNested()
  @Type(() => CuboCurrencyDto)
  currency!: CuboCurrencyDto;

  @IsString()
  @IsNotEmpty()
  @Validate(CuboAuthorizedRedirectUriConstraint)
  cuboRedirectUri!: string;

  /** Metadatos opacos devueltos por Cubo; no inferir ni calcular expiraciones locales. */
  @IsOptional()
  @IsString()
  startingDate?: string;

  /** Metadatos opacos devueltos por Cubo; no inferir ni calcular expiraciones locales. */
  @IsOptional()
  @IsString()
  endingDate?: string;
}

export function parseAndValidateCuboPaymentResponse(
  raw: unknown,
): CuboPaymentResponseDto {
  const instance = plainToInstance(CuboPaymentResponseDto, raw, {
    enableImplicitConversion: false,
  });
  const errors = validateSync(instance, {
    whitelist: false,
    skipMissingProperties: false,
  });
  if (errors.length > 0) {
    const details = errors
      .map((err) => Object.values(err.constraints || {}).join('; '))
      .filter(Boolean)
      .join(' | ');
    throw new Error(`Respuesta externa de Cubo inválida: ${details}`);
  }
  return instance;
}
