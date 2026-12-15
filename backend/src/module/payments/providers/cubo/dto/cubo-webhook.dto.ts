import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class CuboWebhookDto {
  @ApiProperty({
    description: 'Token identificador del intento de pago en Cubo',
    example: 'pi_cubo_fixture_001',
    maxLength: 128,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  identifier!: string;

  @ApiProperty({
    description: 'Estado del evento reportado por Cubo',
    enum: ['SUCCEEDED', 'REJECTED'],
    example: 'SUCCEEDED',
  })
  @IsIn(['SUCCEEDED', 'REJECTED'])
  status!: 'SUCCEEDED' | 'REJECTED';

  @ApiPropertyOptional({
    description: 'Referencia de transacción en Cubo (obligatoria cuando status = SUCCEEDED)',
    example: 'cubo_ref_001',
    maxLength: 128,
  })
  @ValidateIf(
    (o: CuboWebhookDto) =>
      o.status === 'SUCCEEDED' || o.referenceId !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  referenceId?: string;

  @ApiPropertyOptional({
    description: 'Código de autorización emitido por el procesador',
    example: 'AUTH001',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  authorizationCode?: string;

  @ApiProperty({
    description: 'Marca de tiempo ISO-8601 de procesamiento',
    example: '2026-12-15T16:00:00.000Z',
    maxLength: 64,
  })
  @IsISO8601()
  @MaxLength(64)
  processedAt!: string;

  @ApiPropertyOptional({
    description: 'Tipo de pago reportado por el proveedor',
    example: 'ONE_USE_LINK',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  paymentType?: string;

  @ApiProperty({
    description: 'Monto en centavos (entero positivo)',
    example: 5000,
    minimum: 1,
    maximum: 100000000,
  })
  @IsInt()
  @Min(1)
  @Max(100000000)
  amount!: number;

  @ApiPropertyOptional({
    description: 'Metadatos opcionales (tratados como dato no confiable)',
    type: Object,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  [extraKey: string]: unknown;
}
