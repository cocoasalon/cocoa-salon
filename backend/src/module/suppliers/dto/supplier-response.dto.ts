import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Supplier } from '../entities/supplier.entity';

export class SupplierResponseDto {
  @ApiProperty({
    description: 'UUID único del proveedor',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  id!: string;

  @ApiProperty({
    description: 'Nombre del proveedor',
    example: 'Distribuidora San Salvador',
  })
  name!: string;

  @ApiPropertyOptional({
    description: 'Nombre del contacto del proveedor',
    example: 'Juan Pérez',
    nullable: true,
  })
  contactName?: string | null;

  @ApiPropertyOptional({
    description:
      'Teléfono de contacto formateado E.164 para El Salvador (+503)',
    example: '+50375943334',
    nullable: true,
  })
  phone?: string | null;

  @ApiPropertyOptional({
    description: 'Correo electrónico de contacto',
    example: 'contacto@sansalvador.sv',
    nullable: true,
  })
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Dirección física del proveedor (máximo 100 caracteres)',
    example: 'Calle Principal #123, San Salvador',
    nullable: true,
  })
  address?: string | null;

  @ApiPropertyOptional({
    description: 'NRC del proveedor',
    example: '123456-7',
    nullable: true,
  })
  nrc?: string | null;

  @ApiPropertyOptional({
    description: 'Tipo de contribuyente',
    example: 'MEDIANO_CONTRIBUYENTE',
    nullable: true,
  })
  taxpayerType?: string | null;

  @ApiPropertyOptional({
    description: 'NIT del proveedor',
    example: '0614-123456-101-2',
    nullable: true,
  })
  nit?: string | null;

  @ApiPropertyOptional({
    description: 'Actividad económica del proveedor',
    example: 'Venta al por mayor de productos cosméticos',
    nullable: true,
  })
  economicActivity?: string | null;

  @ApiProperty({
    description: 'Fecha de creación del registro',
    example: '2026-01-01T00:00:00.000Z',
  })
  createdAt!: Date;

  @ApiProperty({
    description: 'Fecha de última actualización',
    example: '2026-01-01T00:00:00.000Z',
  })
  updatedAt!: Date;

  static fromEntity(entity: Supplier): SupplierResponseDto {
    return {
      id: entity.id,
      name: entity.name,
      contactName: entity.contactName ?? null,
      phone: entity.phone ?? null,
      email: entity.email ?? null,
      address: entity.address ?? null,
      nrc: entity.nrc ?? null,
      taxpayerType: entity.taxpayerType ?? null,
      nit: entity.nit ?? null,
      economicActivity: entity.economicActivity ?? null,
      createdAt: entity.createdAt,
      updatedAt: entity.updatedAt,
    };
  }
}
