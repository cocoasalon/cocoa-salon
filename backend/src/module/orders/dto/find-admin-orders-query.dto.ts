import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class FindAdminOrdersQueryDto {
  @ApiPropertyOptional({
    description: 'Búsqueda por número de orden/venta, cliente o correo',
    example: 'ORD-100',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filtro por estado (OrderStatus o Entregado/CANCELLED)',
    example: 'PENDING',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description: 'Filtro por canal de venta (ECOMMERCE o POS)',
    enum: ['ECOMMERCE', 'POS'],
    example: 'ECOMMERCE',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(['ECOMMERCE', 'POS'])
  channel?: 'ECOMMERCE' | 'POS';

  @ApiPropertyOptional({
    description:
      'Filtro por tipo de entrega (HOME_DELIVERY, STORE_PICKUP, No aplica)',
    example: 'HOME_DELIVERY',
  })
  @IsOptional()
  @IsString()
  deliveryType?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 10;
}
