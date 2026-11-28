import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';

export class RoleResponseDto {
  @Expose()
  id!: string;

  @Expose()
  name!: string;

  @Expose()
  description!: string | null;
}

export class UserResponseDto {
  @Expose()
  id!: string;

  @Expose()
  firstName!: string;

  @Expose()
  lastName!: string;

  @Expose()
  email!: string;

  @Expose()
  username!: string;

  @Expose()
  phone?: string | null;

  @Expose()
  isActive!: boolean;

  @Expose()
  isBlocked!: boolean;

  @Expose()
  mustChangePassword!: boolean;

  @Expose()
  failedLoginAttempts!: number;

  @Expose()
  lockedUntil!: Date | null;

  @Expose()
  createdAt!: Date;

  @Expose()
  updatedAt!: Date;

  @Expose()
  @Type(() => RoleResponseDto)
  roles!: RoleResponseDto[];

  @Expose()
  modulePermissions?: string[];

  @Expose()
  permissions?: string[];
}

export class CreateUserResponseDto {
  @ApiProperty({ example: 'success' })
  status!: string;

  @ApiProperty({ example: 'Usuario creado exitosamente.' })
  message!: string;

  @ApiProperty({ type: () => UserResponseDto })
  data!: UserResponseDto;

  @ApiProperty({
    description:
      'Contraseña temporal generada una única vez para entrega segura al colaborador',
    example: 'A1b2!C3d4#E5f6$G',
  })
  temporaryPassword!: string;
}
