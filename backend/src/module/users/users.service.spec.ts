import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Repository, DataSource } from 'typeorm';
import { UsersService } from './users.service';
import { User } from './entities/user.entity';
import { Role } from '../roles/entities/role.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { UserModulePermission } from './entities/user-module-permission.entity';
import { RefreshToken } from './entities/refresh-token.entity';
import { RefreshTokenService } from '../auth/services/refresh-token.service';
import { MailService } from '../mail/services/mail.service';
import { ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import * as bcrypt from 'bcrypt';
import { PASSWORD_COMPLEXITY_REGEX } from '../auth/dto/change-password.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { FindUsersQueryDto } from './dto/find-users-query.dto';
import { AssignRolesDto } from './dto/assign-roles.dto';
import { ReplaceUserModulePermissionsDto } from './dto/replace-user-module-permissions.dto';

describe('UsersService', () => {
  let service: UsersService;
  let userRepository: Repository<User>;
  let roleRepository: Repository<Role>;
  let passwordResetTokenRepository: any;
  let mailService: any;

  const mockQueryBuilder = {
    innerJoin: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    withDeleted: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getCount: jest.fn(),
    getOne: jest.fn(),
    getManyAndCount: jest.fn().mockResolvedValue([[], 0]),
  };

  const mockUserRepository = {
    findOne: jest.fn(),
    findOneBy: jest.fn(),
    createQueryBuilder: jest.fn(() => mockQueryBuilder),
    save: jest.fn(),
    softRemove: jest.fn(),
    create: jest.fn((data) => ({ ...data })),
    query: jest.fn(),
  };

  const mockRoleRepository = {
    findBy: jest.fn(),
  };

  const mockPasswordResetTokenRepository = {
    create: jest.fn((data) => ({ id: 'token-uuid', ...data })),
    save: jest.fn((token) => Promise.resolve({ id: 'token-uuid', ...token })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const mockUserModulePermissionRepository = {
    create: jest.fn((data) => ({ id: 'ump-uuid', ...data })),
    save: jest.fn((data) => Promise.resolve({ id: 'ump-uuid', ...data })),
    find: jest.fn().mockResolvedValue([]),
    findBy: jest.fn().mockResolvedValue([]),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const mockMailService = {
    sendUserInvitationEmail: jest.fn().mockResolvedValue({
      providerMessageId: 'resend_inv_123',
      status: 'accepted',
      acceptedAt: new Date(),
      correlationId: 'corr-123',
    }),
    sendPasswordResetEmail: jest.fn().mockResolvedValue({
      providerMessageId: 'resend_reset_123',
      status: 'accepted',
      acceptedAt: new Date(),
      correlationId: 'corr-123',
    }),
  };

  const mockRefreshTokenRepository = {
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const mockEntityManager = {
    getRepository: jest.fn((entity) => {
      if (entity === User) return mockUserRepository;
      if (entity === Role) return mockRoleRepository;
      if (entity === PasswordResetToken)
        return mockPasswordResetTokenRepository;
      if (entity === UserModulePermission)
        return mockUserModulePermissionRepository;
      if (entity === RefreshToken) return mockRefreshTokenRepository;
      return null;
    }),
  };

  const mockDataSource = {
    transaction: jest.fn((cb) => cb(mockEntityManager)),
  };

  const mockRefreshTokenService = {
    revokeAllUserTokens: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepository,
        },
        {
          provide: getRepositoryToken(Role),
          useValue: mockRoleRepository,
        },
        {
          provide: getRepositoryToken(PasswordResetToken),
          useValue: mockPasswordResetTokenRepository,
        },
        {
          provide: getRepositoryToken(UserModulePermission),
          useValue: mockUserModulePermissionRepository,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: RefreshTokenService,
          useValue: mockRefreshTokenService,
        },
        {
          provide: getRepositoryToken(RefreshToken),
          useValue: mockRefreshTokenRepository,
        },
        {
          provide: MailService,
          useValue: mockMailService,
        },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
    userRepository = module.get<Repository<User>>(getRepositoryToken(User));
    roleRepository = module.get<Repository<Role>>(getRepositoryToken(Role));
    passwordResetTokenRepository = module.get(
      getRepositoryToken(PasswordResetToken),
    );
    mailService = module.get<MailService>(MailService);

    jest.clearAllMocks();
  });

  describe('create', () => {
    it('debe generar una contraseña temporal de 16 caracteres con crypto.randomInt cumpliendo PASSWORD_COMPLEXITY_REGEX', () => {
      const randomIntSpy = jest.spyOn(require('crypto'), 'randomInt');

      const generated = service.generateSecureTemporaryPassword(16);

      expect(randomIntSpy).toHaveBeenCalled();
      expect(generated).toHaveLength(16);
      expect(PASSWORD_COMPLEXITY_REGEX.test(generated)).toBe(true);

      randomIntSpy.mockRestore();
    });

    it('debe crear un usuario exitosamente devolviendo { user, temporaryPassword } post-commit sin invocar MailService ni exponer secretos en logs (DoD)', async () => {
      const createUserDto = {
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        roleIds: ['role-uuid'],
      };

      mockUserRepository.findOne.mockResolvedValue(null);
      mockRoleRepository.findBy.mockResolvedValue([
        { id: 'role-uuid', name: 'CLIENTE' },
      ]);
      mockUserRepository.save.mockImplementation((user) =>
        Promise.resolve({ id: 'new-user-uuid', ...user }),
      );
      mockUserRepository.query.mockResolvedValue([]);

      const loggerSpy = jest.spyOn((service as any).logger, 'log');

      const result = await service.create(createUserDto);

      expect(result.user.email).toBe(createUserDto.email);
      expect(result.user.firstName).toBe(createUserDto.firstName);
      expect(result.user.lastName).toBe(createUserDto.lastName);
      expect(result.user.mustChangePassword).toBe(true);
      expect((result as any).invitationSent).toBeUndefined();
      expect((result as any).deliveryStatus).toBeUndefined();

      expect(typeof result.temporaryPassword).toBe('string');
      expect(result.temporaryPassword).toHaveLength(16);
      expect(PASSWORD_COMPLEXITY_REGEX.test(result.temporaryPassword)).toBe(true);

      // Verificar que solo se almacena el hash bcrypt en users.password_hash y coincide con temporaryPassword
      const savedUserArg = mockUserRepository.save.mock.calls[0][0];
      expect(savedUserArg.passwordHash).toBeDefined();
      expect(savedUserArg.passwordHash).not.toBe(result.temporaryPassword);

      const isPasswordMatching = await bcrypt.compare(
        result.temporaryPassword,
        savedUserArg.passwordHash,
      );
      expect(isPasswordMatching).toBe(true);

      // No debe invocar MailService ni generar tokens de invitación en create()
      expect(mockMailService.sendUserInvitationEmail).not.toHaveBeenCalled();
      expect(mockPasswordResetTokenRepository.save).not.toHaveBeenCalled();

      // Verificar que Logger / auditoría USER_CREATED no contienen temporaryPassword ni passwordHash
      const loggedPayload = loggerSpy.mock.calls.map((c) => String(c[0])).join(' ');
      expect(loggedPayload).toContain('USER_CREATED');
      expect(loggedPayload).not.toContain(result.temporaryPassword);
      expect(loggedPayload).not.toContain(savedUserArg.passwordHash);

      expect(mockUserRepository.save).toHaveBeenCalled();
      expect(mockUserRepository.query).not.toHaveBeenCalled();
    });

    it('debe lanzar ConflictException si el correo electrónico ya existe', async () => {
      mockQueryBuilder.getOne = jest.fn().mockResolvedValueOnce({
        id: 'existing-id',
        email: 'john@example.com',
      });

      await expect(
        service.create({
          firstName: 'John',
          lastName: 'Doe',
          email: 'john@example.com',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe validar y rechazar username duplicado case-insensitive (Fernando vs fernando)', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      mockQueryBuilder.getOne = jest.fn().mockResolvedValue({ id: 'existing-user', username: 'fernando' });

      await expect(
        service.create({
          firstName: 'Fernando',
          lastName: 'Pérez',
          email: 'fernando2@example.com',
          username: 'FERNANDO',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe manejar violación de constraint 23505 en PostgreSQL mapeando USERNAME_ALREADY_EXISTS y EMAIL_ALREADY_EXISTS', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      mockQueryBuilder.getOne = jest.fn().mockResolvedValue(null);
      mockRoleRepository.findBy.mockResolvedValue([{ id: 'role-uuid', name: 'CLIENTE' }]);
      mockUserRepository.save.mockRejectedValueOnce({
        code: '23505',
        constraint: 'UQ_users_username_lower',
        message: 'duplicate key value violates unique constraint',
      });

      await expect(
        service.create({
          firstName: 'Fernando',
          lastName: 'Pérez',
          email: 'fernando@example.com',
          username: 'fernando',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'USERNAME_ALREADY_EXISTS',
        }),
      });

      mockUserRepository.save.mockRejectedValueOnce({
        code: '23505',
        constraint: 'UQ_97672ac88f789774dd47f7c8be3',
        detail: 'Key (email)=(fernando@example.com) already exists.',
        message: 'duplicate key value violates unique constraint',
      });

      await expect(
        service.create({
          firstName: 'Fernando',
          lastName: 'Pérez',
          email: 'fernando@example.com',
          username: 'fernando2',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'EMAIL_ALREADY_EXISTS',
        }),
      });
    });

    it('debe verificar unicidad incluyendo registros soft-deleted (withDeleted + LOWER) sin reactivarlos', async () => {
      mockQueryBuilder.getOne = jest.fn().mockResolvedValueOnce({
        id: 'soft-deleted-id',
        email: 'deleted@example.com',
        deletedAt: new Date(),
      });

      await expect(
        service.create({
          firstName: 'Deleted',
          lastName: 'User',
          email: 'deleted@example.com',
          username: 'deleted_user',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'EMAIL_ALREADY_EXISTS',
        }),
      });

      expect(mockQueryBuilder.withDeleted).toHaveBeenCalled();
    });

    it('debe lanzar NotFoundException si algún rol especificado no existe', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);
      mockQueryBuilder.getOne = jest.fn().mockResolvedValue(null);
      mockRoleRepository.findBy.mockResolvedValue([]); // No se encuentra el rol

      await expect(
        service.create({
          firstName: 'John',
          lastName: 'Doe',
          email: 'john@example.com',
          roleIds: ['role-uuid'],
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('CreateUserDto endurecido', () => {
    it('transforma phone "" y "   " a null antes de validar y permite phone omitido', async () => {
      const dtoEmpty = plainToInstance(CreateUserDto, {
        firstName: '  Ana  ',
        lastName: '  López  ',
        email: '  ANA@EXAMPLE.COM  ',
        username: '  Ana_Lopez.1  ',
        phone: '   ',
        roleIds: ['a2b16384-c113-49cd-b5d6-8c4d5865dec1'],
      });
      const errors = await validate(dtoEmpty);
      expect(errors).toHaveLength(0);
      expect(dtoEmpty.phone).toBeNull();
      expect(dtoEmpty.firstName).toBe('Ana');
      expect(dtoEmpty.lastName).toBe('López');
      expect(dtoEmpty.email).toBe('ana@example.com');
      expect(dtoEmpty.username).toBe('ana_lopez.1');
    });

    it('rechaza roleIds vacío, duplicado, username vacío tras trim, etiqueta UI en modulePermissions y campos desconocidos', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      await expect(
        pipe.transform(
          {
            firstName: 'Ana',
            lastName: 'López',
            email: 'ana@example.com',
            username: '   ',
            roleIds: [],
          },
          { type: 'body', metatype: CreateUserDto },
        ),
      ).rejects.toThrow();

      const dupRoleDto = plainToInstance(CreateUserDto, {
        firstName: 'Ana',
        lastName: 'López',
        email: 'ana@example.com',
        username: 'ana_lopez',
        roleIds: [
          'a2b16384-c113-49cd-b5d6-8c4d5865dec1',
          'a2b16384-c113-49cd-b5d6-8c4d5865dec1',
        ],
        modulePermissions: ['Punto de Venta'],
      });
      const dupErrors = await validate(dupRoleDto);
      const props = dupErrors.map((e) => e.property);
      expect(props).toContain('roleIds');
      expect(props).toContain('modulePermissions');

      await expect(
        pipe.transform(
          {
            firstName: 'Ana',
            lastName: 'López',
            email: 'ana@example.com',
            username: 'ana_lopez',
            roleIds: ['a2b16384-c113-49cd-b5d6-8c4d5865dec1'],
            unknownExtraField: 'evil',
          },
          { type: 'body', metatype: CreateUserDto },
        ),
      ).rejects.toThrow();
    });
  });

  describe('isLastActiveSuperadmin', () => {
    it('debe retornar true si el usuario es el único SUPERADMIN activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(1);

      const result = await service.isLastActiveSuperadmin('user-uuid');

      expect(result).toBe(true);
      expect(mockUserRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'user-uuid', isActive: true },
        relations: ['roles'],
      });
      expect(mockQueryBuilder.getCount).toHaveBeenCalled();
    });

    it('debe retornar false si hay múltiples SUPERADMIN activos', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(3); // Varios superadmins activos

      const result = await service.isLastActiveSuperadmin('user-uuid');

      expect(result).toBe(false);
    });

    it('debe retornar false si el usuario evaluado no tiene el rol de SUPERADMIN', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'CLIENTE' }], // Sin rol SUPERADMIN
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);

      const result = await service.isLastActiveSuperadmin('user-uuid');

      expect(result).toBe(false);
      expect(mockQueryBuilder.getCount).not.toHaveBeenCalled();
    });

    it('debe retornar false si el usuario evaluado está inactivo o no existe', async () => {
      mockUserRepository.findOne.mockResolvedValue(null); // Usuario inactivo o no existe

      const result = await service.isLastActiveSuperadmin('user-uuid');

      expect(result).toBe(false);
      expect(mockQueryBuilder.getCount).not.toHaveBeenCalled();
    });
  });

  describe('assignRoles (protección de SUPERADMIN)', () => {
    it('debe lanzar ConflictException al intentar remover el rol SUPERADMIN del último administrador activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(1); // Es el último activo

      const newRoles = [{ id: 'role-client-uuid', name: 'CLIENTE' }] as Role[];
      mockRoleRepository.findBy.mockResolvedValue(newRoles);

      await expect(
        service.assignRoles('user-uuid', { roleIds: ['role-client-uuid'] }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe permitir asignar roles si no se remueve SUPERADMIN o no es el último activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      let userState = { ...mockUser };
      mockUserRepository.findOne.mockImplementation(() =>
        Promise.resolve(userState),
      );
      mockQueryBuilder.getCount.mockResolvedValue(2); // Hay otro activo, por ende se le permite cambiar

      const newRoles = [
        { id: 'role-client-uuid', name: 'CLIENTE', permissions: [] },
      ] as unknown as Role[];
      mockRoleRepository.findBy.mockResolvedValue(newRoles);
      mockUserRepository.save.mockImplementation((user) => {
        userState = { ...user };
        return Promise.resolve(userState);
      });

      const result = await service.assignRoles('user-uuid', {
        roleIds: ['role-client-uuid'],
      });

      expect(result.roles).toEqual(newRoles);
      expect(mockUserRepository.save).toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('debe actualizar los datos básicos del usuario exitosamente', async () => {
      const mockUser = {
        id: 'user-uuid',
        firstName: 'John',
        lastName: 'Doe',
        email: 'john@example.com',
        roles: [{ name: 'CLIENTE' }],
      } as User;

      mockUserRepository.findOne.mockImplementation(({ where }) => {
        if (where.id === 'user-uuid') return Promise.resolve(mockUser);
        return Promise.resolve(null);
      });
      mockUserRepository.save.mockImplementation((user) =>
        Promise.resolve(user),
      );

      const result = await service.update('user-uuid', {
        firstName: 'Johnny',
        lastName: 'Smith',
        email: 'johnny@example.com',
      });

      expect(result.firstName).toBe('Johnny');
      expect(result.lastName).toBe('Smith');
      expect(result.email).toBe('johnny@example.com');
      expect(mockUserRepository.save).toHaveBeenCalled();
    });

    it('debe lanzar ConflictException si el email a actualizar ya existe', async () => {
      const mockUser = {
        id: 'user-uuid',
        email: 'john@example.com',
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getOne = jest.fn().mockResolvedValueOnce({
        id: 'other-uuid',
        email: 'duplicate@example.com',
      });

      await expect(
        service.update('user-uuid', { email: 'duplicate@example.com' }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe lanzar ConflictException si la actualización remueve el rol SUPERADMIN del último administrador activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(1); // Es el último activo

      const newRoles = [{ id: 'role-client-uuid', name: 'CLIENTE' }] as Role[];
      mockRoleRepository.findBy.mockResolvedValue(newRoles);

      await expect(
        service.update('user-uuid', { roleIds: ['role-client-uuid'] }),
      ).rejects.toThrow(ConflictException);
    });

    it('debe desactivar un usuario si no viola la protección del último SUPERADMIN', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'CLIENTE' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.save.mockImplementation((user) =>
        Promise.resolve(user),
      );

      const result = await service.update('user-uuid', { isActive: false });

      expect(result.isActive).toBe(false);
      expect(mockUserRepository.save).toHaveBeenCalled();
    });

    it('debe lanzar ConflictException si se intenta desactivar al último SUPERADMIN activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(1); // Es el último activo

      await expect(
        service.update('user-uuid', { isActive: false }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('remove (protección de SUPERADMIN)', () => {
    it('debe lanzar ConflictException al intentar eliminar al último SUPERADMIN activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(1); // Es el último activo

      await expect(service.remove('user-uuid')).rejects.toThrow(
        ConflictException,
      );
    });

    it('debe permitir la desactivación y softRemove si no es el último SUPERADMIN activo', async () => {
      const mockUser = {
        id: 'user-uuid',
        isActive: true,
        roles: [{ name: 'SUPERADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockQueryBuilder.getCount.mockResolvedValue(2); // Hay más de uno activo
      mockUserRepository.save.mockResolvedValue({
        ...mockUser,
        isActive: false,
      });
      mockUserRepository.softRemove.mockResolvedValue({
        ...mockUser,
        isActive: false,
        deletedAt: new Date(),
      });

      const result = await service.remove('user-uuid');

      expect(result.isActive).toBe(false);
      expect(mockUserRepository.save).toHaveBeenCalled();
      expect(mockUserRepository.softRemove).toHaveBeenCalled();
      expect(mockRefreshTokenService.revokeAllUserTokens).toHaveBeenCalledWith(
        'user-uuid',
        mockEntityManager,
      );
    });
  });

  describe('Team CRUD endurecido (update, findAll, DTOs)', () => {
    it('FindUsersQueryDto debe rechazar limit > 100 y normalizar search con trim', async () => {
      const invalidDto = plainToInstance(FindUsersQueryDto, {
        page: '1',
        limit: '101',
      });
      const errors = await validate(invalidDto);
      expect(errors.map((e) => e.property)).toContain('limit');

      const validDto = plainToInstance(FindUsersQueryDto, {
        limit: '100',
        search: '  juan_perez  ',
      });
      expect(await validate(validDto)).toHaveLength(0);
      expect(validDto.search).toBe('juan_perez');
    });

    it('UpdateUserDto debe rechazar campos sensibles y aceptar phone null/""', async () => {
      const pipe = new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      });

      for (const forbidden of [
        { password: 'Secret123!' },
        { passwordHash: 'hash' },
        { mustChangePassword: false },
        { isBlocked: false },
        { tokenVersion: 99 },
      ]) {
        await expect(
          pipe.transform(forbidden, { type: 'body', metatype: UpdateUserDto }),
        ).rejects.toThrow();
      }

      const cleanPhoneDto = await pipe.transform(
        { phone: '   ', username: '  Nuevo.User_1  ' },
        { type: 'body', metatype: UpdateUserDto },
      );
      expect(cleanPhoneDto.phone).toBeNull();
      expect(cleanPhoneDto.username).toBe('nuevo.user_1');
    });

    it('update() debe actualizar username sin conflicto al repetir el propio y mapear 23505 a USERNAME_ALREADY_EXISTS', async () => {
      const existing = {
        id: 'user-upd-1',
        firstName: 'Ana',
        lastName: 'Lopez',
        email: 'ana@salon.local',
        username: 'ana.lopez',
        isActive: true,
        roles: [{ id: 'r1', name: 'EMPLEADO' }],
        modulePermissions: [],
      } as unknown as User;

      mockUserRepository.findOne.mockResolvedValue(existing);
      mockUserRepository.save.mockResolvedValue(existing);
      mockQueryBuilder.getOne = jest.fn().mockResolvedValue(null);

      await service.update('user-upd-1', {
        username: 'ANA.LOPEZ',
        phone: null,
      });
      expect(existing.phone).toBeNull();

      mockUserRepository.save.mockRejectedValueOnce({
        code: '23505',
        constraint: 'UQ_users_username_lower',
      });

      await expect(
        service.update('user-upd-1', { username: 'otro.user' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'USERNAME_ALREADY_EXISTS' }),
      });
    });

    it('findAll() debe escapar comodines %/_ en search, usar EXISTS para roleId y ordenar por createdAt DESC, id DESC', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll(1, 10, {
        search: 'juan_50%\\',
        roleId: 'a2b16384-c113-49cd-b5d6-8c4d5865dec1',
      });

      const whereCalls = mockQueryBuilder.andWhere.mock.calls;
      const searchCall = whereCalls.find((c: any[]) =>
        String(c[0]).includes('user.username'),
      );
      expect(searchCall).toBeDefined();
      expect(searchCall![1].search).toBe('%juan\\_50\\%\\\\%');

      const roleCall = whereCalls.find((c: any[]) =>
        String(c[0]).includes('EXISTS'),
      );
      expect(roleCall).toBeDefined();

      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'user.createdAt',
        'DESC',
      );
      expect(mockQueryBuilder.addOrderBy).toHaveBeenCalledWith(
        'user.id',
        'DESC',
      );
    });
  });

  describe('Jerarquía de autorización ADMIN vs SUPERADMIN, DTOs y no-op de sesiones', () => {
    it('AssignRolesDto debe rechazar roleIds duplicados y ReplaceUserModulePermissionsDto debe normalizar y rechazar null', async () => {
      const dupAssign = plainToInstance(AssignRolesDto, {
        roleIds: [
          'b3b16384-c113-49cd-b5d6-8c4d5865dec2',
          'b3b16384-c113-49cd-b5d6-8c4d5865dec2',
        ],
      });
      const assignErrors = await validate(dupAssign);
      expect(assignErrors.map((e) => e.property)).toContain('roleIds');

      const nullMods = plainToInstance(ReplaceUserModulePermissionsDto, {
        modulePermissions: null,
      });
      const modErrors = await validate(nullMods);
      expect(modErrors.map((e) => e.property)).toContain('modulePermissions');
    });

    it('ADMIN debe recibir ForbiddenException (403) al intentar mutar, rotar clave o eliminar un SUPERADMIN', async () => {
      const targetSuper = {
        id: 'super-target-1',
        isActive: true,
        roles: [{ id: 'r-super', name: 'SUPERADMIN' }],
        modulePermissions: [],
      } as unknown as User;
      const adminActor = { id: 'admin-actor-1', roles: ['ADMIN'] };

      mockUserRepository.findOne.mockResolvedValue(targetSuper);

      await expect(
        service.update('super-target-1', { firstName: 'Hack' }, adminActor),
      ).rejects.toThrow(/SUPERADMIN/i);
      await expect(
        service.remove('super-target-1', adminActor),
      ).rejects.toThrow(/SUPERADMIN/i);
      await expect(
        service.generateTemporaryPassword('super-target-1', adminActor),
      ).rejects.toThrow(/SUPERADMIN/i);
      await expect(
        service.unlockUser('super-target-1', adminActor),
      ).rejects.toThrow(/SUPERADMIN/i);
    });

    it('PATCH no-op sin diferencias efectivas no debe incrementar tokenVersion ni revocar sesiones', async () => {
      const existing = {
        id: 'user-noop-1',
        firstName: 'Ana',
        lastName: 'Lopez',
        email: 'ana@salon.local',
        username: 'ana.lopez',
        isActive: true,
        tokenVersion: 5,
        roles: [{ id: 'b3b16384-c113-49cd-b5d6-8c4d5865dec2', name: 'EMPLEADO' }],
        modulePermissions: [{ moduleCode: 'pos' }],
      } as unknown as User;

      mockUserRepository.findOne.mockResolvedValue(existing);
      mockRoleRepository.findBy.mockResolvedValue([
        { id: 'b3b16384-c113-49cd-b5d6-8c4d5865dec2', name: 'EMPLEADO' },
      ]);
      mockUserRepository.save.mockResolvedValue(existing);

      await service.update(
        'user-noop-1',
        {
          roleIds: ['b3b16384-c113-49cd-b5d6-8c4d5865dec2'],
          modulePermissions: ['pos'],
        },
        { id: 'admin-1', roles: ['ADMIN'] },
      );

      expect(existing.tokenVersion).toBe(5);
      expect(mockRefreshTokenService.revokeAllUserTokens).not.toHaveBeenCalled();
    });
  });

  describe('generateTemporaryPassword y resendInvitation (rotación transaccional sin correo)', () => {
    it('debe rotar passwordHash, incrementar tokenVersion, revocar RefreshToken/PasswordResetToken, conservar bloqueo y retornar temporaryPassword sin llamar a MailService', async () => {
      const lockDate = new Date(Date.now() + 30 * 60 * 1000);
      const mockUser = {
        id: 'user-uuid-inv',
        email: 'collaborator@company.com',
        username: 'carlos.ruiz',
        firstName: 'Carlos',
        lastName: 'Ruiz',
        isActive: true,
        isBlocked: true,
        lockedUntil: lockDate,
        failedLoginAttempts: 4,
        tokenVersion: 2,
        passwordHash: 'old-hash',
        mustChangePassword: false,
        roles: [{ id: 'role-1', name: 'VENDEDOR' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockUser);
      mockUserRepository.save.mockImplementation((u) => Promise.resolve(u));

      const result = await service.generateTemporaryPassword('user-uuid-inv');

      expect(typeof result.temporaryPassword).toBe('string');
      expect(result.temporaryPassword).toHaveLength(16);
      expect(PASSWORD_COMPLEXITY_REGEX.test(result.temporaryPassword)).toBe(true);
      expect((result as any).invitationSent).toBeUndefined();

      expect(await bcrypt.compare(result.temporaryPassword, mockUser.passwordHash)).toBe(true);
      expect(mockUser.mustChangePassword).toBe(true);
      expect(mockUser.tokenVersion).toBe(3);
      // Conserva estado de bloqueo e inactividad intactos
      expect(mockUser.isBlocked).toBe(true);
      expect(mockUser.lockedUntil).toEqual(lockDate);
      expect(mockUser.failedLoginAttempts).toBe(4);

      expect(mockRefreshTokenService.revokeAllUserTokens).toHaveBeenCalledWith(
        'user-uuid-inv',
        mockEntityManager,
      );
      expect(mockPasswordResetTokenRepository.update).toHaveBeenCalledWith(
        { userId: 'user-uuid-inv', used: false },
        { used: true },
      );
      expect(mockMailService.sendUserInvitationEmail).not.toHaveBeenCalled();
    });

    it('debe lanzar NotFoundException si el usuario a rotar no existe', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(service.generateTemporaryPassword('non-existent-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('unlockUser y unlockAndResetPassword', () => {
    it('unlockAndResetPassword debe desbloquear usuario activo, rotar passwordHash, incrementar tokenVersion y revocar tokens sin MailService', async () => {
      const mockBlockedUser = {
        id: 'locked-id',
        email: 'locked@company.com',
        username: 'roberto.mendez',
        firstName: 'Roberto',
        lastName: 'Mendez',
        isBlocked: true,
        lockedUntil: new Date(),
        failedLoginAttempts: 5,
        isActive: true,
        tokenVersion: 1,
        passwordHash: 'old-hash',
        mustChangePassword: false,
        roles: [{ id: 'role-admin', name: 'ADMIN' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockBlockedUser);
      mockUserRepository.save.mockImplementation((u) => Promise.resolve(u));

      const result = await service.unlockAndResetPassword('locked-id');

      expect(result.user.isBlocked).toBe(false);
      expect(result.user.lockedUntil).toBeNull();
      expect(result.user.failedLoginAttempts).toBe(0);
      expect(result.user.mustChangePassword).toBe(true);
      expect(result.user.tokenVersion).toBe(2);
      expect(typeof result.temporaryPassword).toBe('string');
      expect(result.temporaryPassword).toHaveLength(16);
      expect((result as any).invitationSent).toBeUndefined();
      expect(await bcrypt.compare(result.temporaryPassword, result.user.passwordHash)).toBe(true);
      expect(mockRefreshTokenService.revokeAllUserTokens).toHaveBeenCalledWith(
        'locked-id',
        mockEntityManager,
      );
      expect(mockPasswordResetTokenRepository.update).toHaveBeenCalledWith(
        { userId: 'locked-id', used: false },
        { used: true },
      );
      expect(mockMailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('unlockUser debe limpiar bloqueo sin modificar passwordHash, mustChangePassword ni tokenVersion', async () => {
      const mockBlockedUser = {
        id: 'locked-simple-id',
        email: 'simple@company.com',
        isBlocked: true,
        lockedUntil: new Date(),
        failedLoginAttempts: 5,
        isActive: true,
        tokenVersion: 4,
        passwordHash: 'unchanged-hash',
        mustChangePassword: false,
        roles: [{ id: 'role-1', name: 'EMPLEADO' }],
      } as User;

      mockUserRepository.findOne.mockResolvedValue(mockBlockedUser);
      mockUserRepository.save.mockImplementation((u) => Promise.resolve(u));

      const result = await service.unlockUser('locked-simple-id');

      expect(result.isBlocked).toBe(false);
      expect(result.lockedUntil).toBeNull();
      expect(result.failedLoginAttempts).toBe(0);
      expect(result.passwordHash).toBe('unchanged-hash');
      expect(result.mustChangePassword).toBe(false);
      expect(result.tokenVersion).toBe(4);
    });

    it('unlockUser y unlockAndResetPassword deben rechazar con 409 Conflict si isActive === false sin reactivar', async () => {
      const inactiveUser = {
        id: 'inactive-id',
        isActive: false,
        isBlocked: true,
        failedLoginAttempts: 5,
      } as User;

      mockUserRepository.findOne.mockResolvedValue(inactiveUser);

      await expect(service.unlockUser('inactive-id')).rejects.toThrow(ConflictException);
      await expect(service.unlockAndResetPassword('inactive-id')).rejects.toThrow(ConflictException);
      expect(inactiveUser.isActive).toBe(false);
    });

    it('debe lanzar NotFoundException si el usuario no existe', async () => {
      mockUserRepository.findOne.mockResolvedValue(null);

      await expect(
        service.unlockAndResetPassword('invalid-id'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
