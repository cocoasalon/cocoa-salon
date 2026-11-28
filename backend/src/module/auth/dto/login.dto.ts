import { IsString, IsNotEmpty,IsOptional, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class LoginDto {

  @IsOptional()
  _username?: string;

  @ApiProperty({
    description: 'Nombre de usuario ERP (insensible a mayúsculas)',
    example: 'carlos.lopez',
    maxLength: 50,
  })
  @IsString({ message: 'El nombre de usuario debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'El nombre de usuario es obligatorio' })
  @MaxLength(50, {
    message: 'El nombre de usuario no puede exceder 50 caracteres',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  username!: string;

  @ApiProperty({
    description: 'Contraseña de acceso del colaborador',
    example: 'Colaborador123*',
    minLength: 6,
  })
  @IsString({ message: 'La contraseña debe ser una cadena de texto' })
  @IsNotEmpty({ message: 'La contraseña es obligatoria' })
  @MinLength(6, { message: 'La contraseña debe tener al menos 6 caracteres' })
  password!: string;
}
