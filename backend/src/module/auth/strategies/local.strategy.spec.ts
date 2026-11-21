import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  UnauthorizedException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { LocalStrategy } from './local.strategy';
import { User } from '../../users/entities/user.entity';
import { AuthService } from '../services/auth.service';

describe('LocalStrategy (ERP Username Authentication)', () => {
  let strategy: LocalStrategy;
  let userRepository: any;
  let authService: any;

  const hashedPassword = bcrypt.hashSync('password123', 10);

  const mockUser: User = {
    id: 'user-uuid-1',
    firstName: 'Juan',
    lastName: 'Pérez',
    email: 'juan@example.com',
    username: 'juan.perez',
    passwordHash: hashedPassword,
    isActive: true,
    isBlocked: false,
    mustChangePassword: false,
    failedLoginAttempts: 0,
    lockedUntil: null,
    tokenVersion: 0,
    totalOrders: 0,
    totalSpent: '0.00',
    lastOrderAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    deletedAt: null,
    carts: [],
    roles: [{ id: 'role-1', name: 'ADMIN' }] as any,
    refreshTokens: [],
    passwordResetTokens: [],
    addresses: [],
    modulePermissions: [],
    normalizeFields: jest.fn(),
  };

  beforeEach(async () => {
    userRepository = {
      createQueryBuilder: jest.fn().mockReturnValue({
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn(),
      }),
    };

    authService = {
      checkLockout: jest.fn().mockImplementation((user: User) => {
        if (user.isBlocked) {
          throw new HttpException(
            'La cuenta se encuentra bloqueada por múltiples intentos fallidos',
            HttpStatus.LOCKED,
          );
        }
        if (!user.isActive) {
          throw new UnauthorizedException('La cuenta se encuentra inactiva');
        }
      }),
      handleFailedLogin: jest.fn().mockResolvedValue(undefined),
      checkLoginRateLimit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LocalStrategy,
        { provide: getRepositoryToken(User), useValue: userRepository },
        { provide: AuthService, useValue: authService },
      ],
    }).compile();

    strategy = module.get<LocalStrategy>(LocalStrategy);
  });

  it('debe autenticar exitosamente por username insensible a mayúsculas (JUAN.PEREZ -> juan.perez)', async () => {
    const qb = userRepository.createQueryBuilder();
    qb.getOne.mockResolvedValue(mockUser);

    const req = { ip: '127.0.0.1' };
    const result = await strategy.validate(req, 'JUAN.PEREZ', 'password123');

    expect(result).toBeDefined();
    expect(result.username).toBe('juan.perez');
    expect(result.passwordHash).toBeUndefined();
    expect(qb.where).toHaveBeenCalledWith(
      'LOWER(user.username) = :username',
      { username: 'juan.perez' },
    );
    expect(authService.checkLoginRateLimit).toHaveBeenCalledWith(
      '127.0.0.1:juan.perez',
    );
  });

  it('debe permitir autenticación transitoria por email si se ingresa correo', async () => {
    const qb = userRepository.createQueryBuilder();
    qb.getOne.mockResolvedValue(mockUser);

    const req = { ip: '127.0.0.1' };
    const result = await strategy.validate(req, 'JUAN@EXAMPLE.COM', 'password123');

    expect(result).toBeDefined();
    expect(result.username).toBe('juan.perez');
    expect(qb.where).toHaveBeenCalledWith(
      'LOWER(user.username) = :username OR LOWER(user.email) = :username',
      { username: 'juan@example.com' },
    );
  });

  it('debe lanzar UnauthorizedException (401) si el username no existe', async () => {
    const qb = userRepository.createQueryBuilder();
    qb.getOne.mockResolvedValue(null);

    const req = { ip: '127.0.0.1' };
    await expect(
      strategy.validate(req, 'inexistente.user', 'password123'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('debe registrar intento fallido y lanzar 401 si la contraseña es incorrecta sin exponer el password', async () => {
    const qb = userRepository.createQueryBuilder();
    qb.getOne.mockResolvedValue(mockUser);

    const req = { ip: '127.0.0.1' };
    await expect(
      strategy.validate(req, 'juan.perez', 'wrongpassword'),
    ).rejects.toThrow(UnauthorizedException);

    expect(authService.handleFailedLogin).toHaveBeenCalledWith(
      mockUser,
      expect.objectContaining({ ip: '127.0.0.1' }),
    );
  });

  it('debe lanzar HttpException (423 - Locked) si la cuenta del usuario está bloqueada', async () => {
    const blockedUser = { ...mockUser, isBlocked: true };
    const qb = userRepository.createQueryBuilder();
    qb.getOne.mockResolvedValue(blockedUser);

    const req = { ip: '127.0.0.1' };
    await expect(
      strategy.validate(req, 'juan.perez', 'password123'),
    ).rejects.toThrow(HttpException);
  });
});
