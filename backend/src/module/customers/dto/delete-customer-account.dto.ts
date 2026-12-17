import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class DeleteCustomerAccountDto {
  @ApiProperty({
    description:
      'Contraseña actual del cliente (reautenticación obligatoria para confirmar la baja)',
    example: 'MiClaveSegura123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'La contraseña actual es obligatoria' })
  password!: string;

  @ApiPropertyOptional({
    description: 'Motivo opcional de la baja de cuenta',
    example: 'Ya no utilizaré el servicio',
    maxLength: 300,
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiPropertyOptional({
    description:
      'Confirmación explícita de conocimiento si existen pedidos en curso',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  confirmWithPendingOrders?: boolean;
}
