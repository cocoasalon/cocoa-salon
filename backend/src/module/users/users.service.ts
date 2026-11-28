import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, DataSource, EntityManager } from 'typeorm';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';
import { User } from './entities/user.entity';
import { Role } from '../roles/entities/role.entity';
import { PasswordResetToken } from './entities/password-reset-token.entity';
import { UserModulePermission } from './entities/user-module-permission.entity';
import { AssignRolesDto } from './dto/assign-roles.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ReplaceUserModulePermissionsDto } from './dto/replace-user-module-permissions.dto';
import { RefreshTokenService } from '../auth/services/refresh-token.service';
import { ModuleCode } from './enums/module-code.enum';
import {
  normalizeUsername,
  isValidUsername,
  deriveUsernameBase,
} from '../../common/utils/username.util';
import {
  MODULE_DEFINITIONS,
  normalizeModuleCode,
} from '../permissions/constants/module-catalog.constant';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(Role)
    private readonly roleRepository: Repository<Role>,
    @InjectRepository(PasswordResetToken)
    private readonly passwordResetTokenRepository: Repository<PasswordResetToken>,
    @InjectRepository(UserModulePermission)
    private readonly userModulePermissionRepository: Repository<UserModulePermission>,
    private readonly dataSource: DataSource,
    private readonly refreshTokenService: RefreshTokenService,
  ) {}

  private isActorPrivileged(currentUser?: any): boolean {
    if (!currentUser) return false;
    const actorRoles: string[] = Array.isArray(currentUser.roles)
      ? currentUser.roles.map((r: any) =>
          typeof r === 'string' ? r : r?.name || '',
        )
      : currentUser.rol
        ? [currentUser.rol]
        : [];
    return actorRoles.some((r) => {
      const upper = r.trim().toUpperCase();
      return upper === 'ADMIN' || upper === 'SUPERADMIN';
    });
  }

  private isActorSuperadmin(currentUser?: any): boolean {
    if (!currentUser) return false;
    const actorRoles: string[] = Array.isArray(currentUser.roles)
      ? currentUser.roles.map((r: any) =>
          typeof r === 'string' ? r : r?.name || '',
        )
      : currentUser.rol
        ? [currentUser.rol]
        : [];
    return actorRoles.some((r) => r.trim().toUpperCase() === 'SUPERADMIN');
  }

  private assertCanMutateTargetUser(currentUser: any, targetUser: User): void {
    if (!currentUser) return;
    const targetIsSuperadmin = (targetUser.roles || []).some(
      (r) =>
        (typeof r === 'string' ? r : r?.name || '').trim().toUpperCase() ===
        'SUPERADMIN',
    );
    if (targetIsSuperadmin && !this.isActorSuperadmin(currentUser)) {
      throw new ForbiddenException(
        'Operación denegada: Un administrador estándar no puede modificar, rotar credenciales ni eliminar cuentas SUPERADMIN.',
      );
    }
  }

  private assertCanAssignRoles(currentUser: any, roles: Role[]): void {
    const hasPrivilegedRole = roles.some(
      (r) => r.name === 'ADMIN' || r.name === 'SUPERADMIN',
    );
    if (hasPrivilegedRole && !this.isActorPrivileged(currentUser)) {
      throw new ForbiddenException(
        'Operación denegada: No posees privilegios para asignar roles administrativos.',
      );
    }
    const hasSuperadminRole = roles.some((r) => r.name === 'SUPERADMIN');
    if (
      currentUser &&
      hasSuperadminRole &&
      !this.isActorSuperadmin(currentUser)
    ) {
      throw new ForbiddenException(
        'Operación denegada: Solo un SUPERADMIN puede asignar el rol SUPERADMIN.',
      );
    }
  }

  private async assertNotLastActiveSuperadminLocked(
    manager: EntityManager,
    targetUserId: string,
  ): Promise<boolean> {
    if (typeof manager.query === 'function') {
      await manager.query('SELECT pg_advisory_xact_lock(904904)');
    }
    return this.isLastActiveSuperadmin(targetUserId);
  }

  private async syncUserModulePermissionsInTransaction(
    manager: EntityManager,
    userId: string,
    existingCodesRaw: string[],
    requestedCodesRaw: string[],
  ): Promise<{
    added: string[];
    removed: string[];
    after: string[];
    hasChanges: boolean;
  }> {
    const targetCodesSet = new Set<ModuleCode>();
    for (const rawCode of requestedCodesRaw) {
      const normalized = normalizeModuleCode(rawCode);
      if (!normalized) {
        throw new BadRequestException(
          `El código de módulo '${rawCode}' no pertenece al catálogo canónico admitido`,
        );
      }
      targetCodesSet.add(normalized);
    }

    const beforeSet = new Set<string>(
      existingCodesRaw
        .map((c) => normalizeModuleCode(c))
        .filter((c): c is ModuleCode => Boolean(c)),
    );
    const before = Array.from(beforeSet).sort();
    const after = Array.from(targetCodesSet).sort();

    const added = after.filter((code) => !beforeSet.has(code));
    const removed = before.filter((code) => !targetCodesSet.has(code as ModuleCode));
    const hasChanges = added.length > 0 || removed.length > 0;

    if (removed.length > 0) {
      const deleteCriteria = {
        userId,
        moduleCode: In(removed as ModuleCode[]),
      };
      if (typeof manager.delete === 'function') {
        await manager.delete(UserModulePermission, deleteCriteria);
      } else {
        await manager
          .getRepository(UserModulePermission)
          .delete(deleteCriteria);
      }
    }

    if (added.length > 0) {
      const entitiesToInsert = added.map((code) => ({
        userId,
        moduleCode: code as ModuleCode,
      }));
      await manager
        .createQueryBuilder()
        .insert()
        .into(UserModulePermission)
        .values(entitiesToInsert)
        .orIgnore()
        .execute();
    }

    return { added, removed, after, hasChanges };
  }

  generateSecureTemporaryPassword(length: number = 16): string {
    const uppercase = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const lowercase = 'abcdefghijklmnopqrstuvwxyz';
    const digits = '0123456789';
    const specialChars = '!@#$%^&*()_+-=[]{}|;:,.<>?';
    const allChars = uppercase + lowercase + digits + specialChars;

    const pick = (charSet: string): string =>
      charSet[crypto.randomInt(0, charSet.length)];

    const chars: string[] = [
      pick(uppercase),
      pick(lowercase),
      pick(digits),
      pick(specialChars),
    ];

    for (let i = chars.length; i < length; i++) {
      chars.push(pick(allChars));
    }

    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(0, i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }

    return chars.join('');
  }

  private async findUserByEmailLiteral(
    repo: Repository<User>,
    normalizedEmail: string,
    excludeUserId?: string,
  ): Promise<User | null> {
    if (typeof repo.createQueryBuilder === 'function') {
      const qb = repo.createQueryBuilder('user');
      if (
        qb &&
        typeof qb.withDeleted === 'function' &&
        typeof qb.where === 'function' &&
        typeof qb.getOne === 'function'
      ) {
        qb.withDeleted().where('LOWER(user.email) = :email', {
          email: normalizedEmail,
        });
        if (excludeUserId && typeof qb.andWhere === 'function') {
          qb.andWhere('user.id != :excludeUserId', { excludeUserId });
        }
        return qb.getOne();
      }
    }
    if (typeof repo.findOne === 'function') {
      const found = await repo.findOne({
        where: { email: normalizedEmail },
        withDeleted: true,
      });
      if (found && excludeUserId && found.id === excludeUserId) {
        return null;
      }
      return found;
    }
    return null;
  }

  private async findUserByUsernameLiteral(
    repo: Repository<User>,
    normalizedUsername: string,
    excludeUserId?: string,
  ): Promise<User | null> {
    if (typeof repo.createQueryBuilder === 'function') {
      const qb = repo.createQueryBuilder('user');
      if (
        qb &&
        typeof qb.withDeleted === 'function' &&
        typeof qb.where === 'function' &&
        typeof qb.getOne === 'function'
      ) {
        qb.withDeleted().where('LOWER(user.username) = :username', {
          username: normalizedUsername,
        });
        if (excludeUserId && typeof qb.andWhere === 'function') {
          qb.andWhere('user.id != :excludeUserId', { excludeUserId });
        }
        return qb.getOne();
      }
    }
    if (typeof repo.findOne === 'function') {
      const found = await repo.findOne({
        where: { username: normalizedUsername },
        withDeleted: true,
      });
      if (found && excludeUserId && found.id === excludeUserId) {
        return null;
      }
      return found;
    }
    return null;
  }

  private mapUniqueViolationError(
    dbError: any,
    finalUsername: string,
  ): ConflictException {
    const constraint = String(dbError?.constraint || '').toLowerCase();
    const detail = String(dbError?.detail || '').toLowerCase();

    if (constraint.includes('username') || detail.includes('(username)')) {
      return new ConflictException({
        code: 'USERNAME_ALREADY_EXISTS',
        message: `El nombre de usuario "${finalUsername}" ya se encuentra registrado`,
      });
    }

    if (constraint.includes('email') || detail.includes('(email)')) {
      return new ConflictException({
        code: 'EMAIL_ALREADY_EXISTS',
        message: 'El correo electrónico ya está registrado',
      });
    }

    return new ConflictException({
      code: 'CONFLICT',
      message:
        'Conflicto de unicidad: el correo o nombre de usuario ya se encuentra registrado',
    });
  }

  async create(createUserDto: CreateUserDto, currentUser?: any) {
    const normalizedEmail = createUserDto.email.trim().toLowerCase();
    const explicitUsername = createUserDto.username
      ? normalizeUsername(createUserDto.username)
      : undefined;

    if (explicitUsername && !isValidUsername(explicitUsername)) {
      throw new BadRequestException(
        'El nombre de usuario debe tener entre 3 y 50 caracteres y contener solo letras minúsculas, números, punto, guion o guion bajo',
      );
    }

    const existingUser = await this.findUserByEmailLiteral(
      this.userRepository,
      normalizedEmail,
    );
    if (existingUser) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_EXISTS',
        message: existingUser.deletedAt
          ? 'El correo electrónico pertenece a una cuenta dada de baja y no puede reutilizarse'
          : 'El correo electrónico ya está registrado',
      });
    }

    if (explicitUsername) {
      const existingUsernameUser = await this.findUserByUsernameLiteral(
        this.userRepository,
        explicitUsername,
      );
      if (existingUsernameUser) {
        throw new ConflictException({
          code: 'USERNAME_ALREADY_EXISTS',
          message: existingUsernameUser.deletedAt
            ? `El nombre de usuario "${explicitUsername}" pertenece a una cuenta dada de baja y no puede reutilizarse`
            : `El nombre de usuario "${explicitUsername}" ya se encuentra registrado`,
        });
      }
    }

    const { savedUser, temporaryPassword } = await this.dataSource.transaction(
      async (manager) => {
        const userRepo = manager.getRepository(User);
        const roleRepo = manager.getRepository(Role);
        const umpRepo = manager.getRepository(UserModulePermission);

        const doubleCheck = await this.findUserByEmailLiteral(
          userRepo,
          normalizedEmail,
        );
        if (doubleCheck) {
          throw new ConflictException({
            code: 'EMAIL_ALREADY_EXISTS',
            message: doubleCheck.deletedAt
              ? 'El correo electrónico pertenece a una cuenta dada de baja y no puede reutilizarse'
              : 'El correo electrónico ya está registrado',
          });
        }

        let finalUsername = explicitUsername;
        if (!finalUsername) {
          const baseCandidate = deriveUsernameBase(normalizedEmail);
          let candidate = baseCandidate;
          let suffix = 1;

          while (true) {
            const exists = await this.findUserByUsernameLiteral(
              userRepo,
              candidate,
            );
            if (!exists) {
              finalUsername = candidate;
              break;
            }

            candidate = `${baseCandidate.slice(0, 50 - String(suffix).length)}${suffix}`;
            suffix += 1;
          }
        } else {
          const doubleCheckUsername = await this.findUserByUsernameLiteral(
            userRepo,
            finalUsername,
          );
          if (doubleCheckUsername) {
            throw new ConflictException({
              code: 'USERNAME_ALREADY_EXISTS',
              message: doubleCheckUsername.deletedAt
                ? `El nombre de usuario "${finalUsername}" pertenece a una cuenta dada de baja y no puede reutilizarse`
                : `El nombre de usuario "${finalUsername}" ya se encuentra registrado`,
            });
          }
        }

        const roles = await roleRepo.findBy({
          id: In(createUserDto.roleIds),
        });
        if (roles.length !== createUserDto.roleIds.length) {
          throw new NotFoundException(
            'Uno o más roles especificados no fueron encontrados',
          );
        }

        const hasPrivilegedRole = roles.some(
          (r) => r.name === 'ADMIN' || r.name === 'SUPERADMIN',
        );
        if (hasPrivilegedRole && !this.isActorPrivileged(currentUser)) {
          throw new ForbiddenException(
            'Operación denegada: No posees privilegios para asignar roles administrativos.',
          );
        }

        const temporaryPassword = this.generateSecureTemporaryPassword(16);
        const passwordHash = await bcrypt.hash(temporaryPassword, 10);

        const user = userRepo.create({
          firstName: createUserDto.firstName.trim(),
          lastName: createUserDto.lastName.trim(),
          email: normalizedEmail,
          username: finalUsername,
          phone: createUserDto.phone ? createUserDto.phone.trim() : null,
          passwordHash,
          isActive: true,
          mustChangePassword: true,
          failedLoginAttempts: 0,
          isBlocked: false,
          lockedUntil: null,
          roles,
        });

        let saved: User;
        try {
          saved = await userRepo.save(user);
        } catch (dbError: any) {
          if (dbError?.code === '23505') {
            throw this.mapUniqueViolationError(dbError, finalUsername);
          }
          throw dbError;
        }

        const assignedModules: string[] = [];
        if (
          createUserDto.modulePermissions &&
          createUserDto.modulePermissions.length > 0
        ) {
          const uniqueModules = Array.from(
            new Set(createUserDto.modulePermissions),
          );
          for (const rawCode of uniqueModules) {
            const normalizedCode = normalizeModuleCode(rawCode);
            if (!normalizedCode) {
              throw new BadRequestException(
                `Código de módulo inválido: ${rawCode}`,
              );
            }
            const ump = umpRepo.create({
              userId: saved.id,
              moduleCode: normalizedCode,
            });
            await umpRepo.save(ump);
            assignedModules.push(normalizedCode);
          }
        }

        (saved as any).modulePermissions = assignedModules;

        this.logger.log(
          JSON.stringify({
            event: 'USER_CREATED',
            actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
            targetUserId: saved.id,
            roles: roles.map((r) => r.name),
            addedPermissions: assignedModules,
            removedPermissions: [],
            timestamp: new Date().toISOString(),
          }),
        );

        return { savedUser: saved, temporaryPassword };
      },
    );

    return {
      user: savedUser,
      temporaryPassword,
    };
  }

  async findAll(
    page: number = 1,
    limit: number = 10,
    filters?: {
      search?: string;
      email?: string;
      isActive?: boolean;
      roleId?: string;
    },
  ) {
    const safePage = Math.max(1, page || 1);
    const safeLimit = Math.min(100, Math.max(1, limit || 10));
    const skip = (safePage - 1) * safeLimit;
    const escapeLike = (val: string) => val.replace(/[\\%_]/g, '\\$&');

    const queryBuilder = this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.roles', 'role')
      .leftJoinAndSelect('user.modulePermissions', 'modulePermission');

    if (filters) {
      const trimmedSearch =
        typeof filters.search === 'string' ? filters.search.trim() : '';
      if (trimmedSearch.length > 0) {
        queryBuilder.andWhere(
          `(LOWER(user.username) LIKE LOWER(:search) ESCAPE '\\' OR LOWER(user.firstName) LIKE LOWER(:search) ESCAPE '\\' OR LOWER(user.lastName) LIKE LOWER(:search) ESCAPE '\\' OR LOWER(CONCAT(user.firstName, ' ', user.lastName)) LIKE LOWER(:search) ESCAPE '\\' OR LOWER(user.email) LIKE LOWER(:search) ESCAPE '\\')`,
          { search: `%${escapeLike(trimmedSearch)}%` },
        );
      }

      const trimmedEmail =
        typeof filters.email === 'string' ? filters.email.trim() : '';
      if (trimmedEmail.length > 0) {
        queryBuilder.andWhere(
          `LOWER(user.email) LIKE LOWER(:email) ESCAPE '\\'`,
          { email: `%${escapeLike(trimmedEmail)}%` },
        );
      }

      if (filters.isActive !== undefined) {
        queryBuilder.andWhere('user.isActive = :isActive', {
          isActive: filters.isActive,
        });
      }

      if (filters.roleId) {
        queryBuilder.andWhere(
          'EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = user.id AND ur.role_id = :roleId)',
          { roleId: filters.roleId },
        );
      }
    }

    queryBuilder
      .skip(skip)
      .take(safeLimit)
      .orderBy('user.createdAt', 'DESC');
    if (typeof queryBuilder.addOrderBy === 'function') {
      queryBuilder.addOrderBy('user.id', 'DESC');
    }

    const [users, total] = await queryBuilder.getManyAndCount();
    const totalPages = Math.ceil(total / safeLimit);

    const serializedUsers = users.map((u) => {
      const { passwordHash: _, ...rest } = u;
      return {
        ...rest,
        modulePermissions:
          u.modulePermissions?.map((mp) => mp.moduleCode) || [],
      };
    });

    return {
      users: serializedUsers,
      meta: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages,
      },
    };
  }

  async findOne(id: string) {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: ['roles', 'roles.permissions', 'modulePermissions'],
    });

    if (!user) {
      throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
    }

    const permissionsSet = new Set<string>();
    if (user.roles) {
      for (const role of user.roles) {
        if (role.permissions) {
          for (const perm of role.permissions) {
            permissionsSet.add(perm.code);
          }
        }
      }
    }

    const { passwordHash: _, ...userWithoutPassword } = user;

    return {
      ...userWithoutPassword,
      modulePermissions:
        user.modulePermissions?.map((mp) => mp.moduleCode) || [],
      permissions: Array.from(permissionsSet),
    };
  }

  async isLastActiveSuperadmin(userId: string): Promise<boolean> {
    const user = await this.userRepository.findOne({
      where: { id: userId, isActive: true },
      relations: ['roles'],
    });

    if (!user) {
      return false;
    }

    const isSuperAdmin = user.roles.some((role) => role.name === 'SUPERADMIN');
    if (!isSuperAdmin) {
      return false;
    }

    const activeSuperadminsCount = await this.userRepository
      .createQueryBuilder('user')
      .innerJoin('user.roles', 'role', 'role.name = :roleName', {
        roleName: 'SUPERADMIN',
      })
      .where('user.isActive = :isActive', { isActive: true })
      .getCount();

    return activeSuperadminsCount === 1;
  }

  async assignRoles(
    userId: string,
    assignRolesDto: AssignRolesDto,
    currentUser?: any,
  ) {
    await this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      const roleRepo = manager.getRepository(Role);

      const user = await userRepo.findOne({
        where: { id: userId },
        relations: ['roles'],
      });

      if (!user) {
        throw new NotFoundException(`Usuario con ID ${userId} no encontrado`);
      }

      this.assertCanMutateTargetUser(currentUser, user);

      const roles = await roleRepo.findBy({ id: In(assignRolesDto.roleIds) });
      if (roles.length !== assignRolesDto.roleIds.length) {
        throw new NotFoundException(
          'Uno o más roles especificados no fueron encontrados',
        );
      }

      this.assertCanAssignRoles(currentUser, roles);

      // Regla de seguridad serializada: protección de no degradar al único SUPERADMIN activo
      const isLastSuper = await this.assertNotLastActiveSuperadminLocked(
        manager,
        userId,
      );
      if (isLastSuper) {
        const containsSuperAdmin = roles.some(
          (role) => role.name === 'SUPERADMIN',
        );
        if (!containsSuperAdmin) {
          throw new ConflictException(
            'Operación rechazada: No se puede remover el rol SUPERADMIN del último administrador activo en el sistema.',
          );
        }
      }

      const prevRoleIds = new Set((user.roles || []).map((r) => r.id));
      const nextRoleIds = new Set(roles.map((r) => r.id));
      const rolesChanged =
        prevRoleIds.size !== nextRoleIds.size ||
        Array.from(nextRoleIds).some((id) => !prevRoleIds.has(id));

      user.roles = roles;
      if (rolesChanged) {
        user.tokenVersion = (user.tokenVersion || 0) + 1;
        await this.refreshTokenService.revokeAllUserTokens(userId, manager);
      }
      await userRepo.save(user);

      this.logger.log(
        JSON.stringify({
          event: 'USER_ROLES_ASSIGNED',
          actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
          targetUserId: userId,
          roles: roles.map((r) => r.name),
          timestamp: new Date().toISOString(),
        }),
      );
    });

    return this.findOne(userId);
  }

  async update(id: string, updateUserDto: UpdateUserDto, currentUser?: any) {
    return this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      const roleRepo = manager.getRepository(Role);
      const umpRepo = manager.getRepository(UserModulePermission);

      const user = await userRepo.findOne({
        where: { id },
        relations: ['roles', 'modulePermissions'],
      });

      if (!user) {
        throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
      }

      this.assertCanMutateTargetUser(currentUser, user);

      if (updateUserDto.email !== undefined) {
        if (typeof updateUserDto.email !== 'string') {
          throw new BadRequestException(
            'El correo electrónico debe ser una cadena de texto',
          );
        }
        const normalizedEmail = updateUserDto.email.trim().toLowerCase();
        if (normalizedEmail !== user.email.toLowerCase()) {
          const existingUser = await this.findUserByEmailLiteral(
            userRepo,
            normalizedEmail,
            id,
          );
          if (existingUser) {
            throw new ConflictException({
              code: 'EMAIL_ALREADY_EXISTS',
              message: existingUser.deletedAt
                ? 'El correo electrónico pertenece a una cuenta dada de baja y no puede reutilizarse'
                : 'El correo electrónico ya está registrado',
            });
          }
          user.email = normalizedEmail;
        }
      }

      if (updateUserDto.username !== undefined) {
        if (typeof updateUserDto.username !== 'string') {
          throw new BadRequestException(
            'El nombre de usuario debe ser una cadena de texto',
          );
        }
        const normalizedUsername = normalizeUsername(updateUserDto.username);
        if (!isValidUsername(normalizedUsername)) {
          throw new BadRequestException(
            'El nombre de usuario debe tener entre 3 y 50 caracteres y contener solo letras minúsculas, números, punto, guion o guion bajo',
          );
        }
        if (normalizedUsername !== (user.username || '').toLowerCase()) {
          const existingUsername = await this.findUserByUsernameLiteral(
            userRepo,
            normalizedUsername,
            id,
          );
          if (existingUsername) {
            throw new ConflictException({
              code: 'USERNAME_ALREADY_EXISTS',
              message: existingUsername.deletedAt
                ? `El nombre de usuario "${normalizedUsername}" pertenece a una cuenta dada de baja y no puede reutilizarse`
                : `El nombre de usuario "${normalizedUsername}" ya se encuentra registrado`,
            });
          }
          user.username = normalizedUsername;
        }
      }

      if (updateUserDto.firstName !== undefined) {
        if (typeof updateUserDto.firstName !== 'string') {
          throw new BadRequestException(
            'El nombre debe ser una cadena de texto',
          );
        }
        const trimmedFirst = updateUserDto.firstName.trim();
        if (!trimmedFirst) {
          throw new BadRequestException('El nombre es obligatorio');
        }
        user.firstName = trimmedFirst;
      }

      if (updateUserDto.lastName !== undefined) {
        if (typeof updateUserDto.lastName !== 'string') {
          throw new BadRequestException(
            'El apellido debe ser una cadena de texto',
          );
        }
        const trimmedLast = updateUserDto.lastName.trim();
        if (!trimmedLast) {
          throw new BadRequestException('El apellido es obligatorio');
        }
        user.lastName = trimmedLast;
      }

      if (updateUserDto.phone !== undefined) {
        user.phone =
          typeof updateUserDto.phone === 'string'
            ? updateUserDto.phone.trim() || null
            : null;
      }

      if (
        updateUserDto.isActive !== undefined &&
        updateUserDto.isActive !== user.isActive
      ) {
        if (updateUserDto.isActive === false) {
          const isLastSuper = await this.assertNotLastActiveSuperadminLocked(
            manager,
            id,
          );
          if (isLastSuper) {
            throw new ConflictException(
              'Operación rechazada: No se puede desactivar al último administrador activo en el sistema.',
            );
          }
          user.tokenVersion = (user.tokenVersion || 0) + 1;
          await this.refreshTokenService.revokeAllUserTokens(id, manager);
        }
        user.isActive = updateUserDto.isActive;
      }

      let rolesChanged = false;
      let newRolesNames: string[] = user.roles?.map((r) => r.name) || [];
      if (updateUserDto.roleIds !== undefined) {
        const roles = await roleRepo.findBy({
          id: In(updateUserDto.roleIds),
        });
        if (roles.length !== updateUserDto.roleIds.length) {
          throw new NotFoundException(
            'Uno o más roles especificados no fueron encontrados',
          );
        }

        this.assertCanAssignRoles(currentUser, roles);

        const isLastSuper = await this.assertNotLastActiveSuperadminLocked(
          manager,
          id,
        );
        if (isLastSuper) {
          const containsSuperAdmin = roles.some(
            (role) => role.name === 'SUPERADMIN',
          );
          if (!containsSuperAdmin) {
            throw new ConflictException(
              'Operación rechazada: No se puede remover el rol SUPERADMIN del último administrador activo en el sistema.',
            );
          }
        }

        const prevRoleIds = new Set((user.roles || []).map((r) => r.id));
        const nextRoleIds = new Set(roles.map((r) => r.id));
        rolesChanged =
          prevRoleIds.size !== nextRoleIds.size ||
          Array.from(nextRoleIds).some((rid) => !prevRoleIds.has(rid));

        newRolesNames = roles.map((r) => r.name);
        if (rolesChanged) {
          user.roles = roles;
          user.tokenVersion = (user.tokenVersion || 0) + 1;
          await this.refreshTokenService.revokeAllUserTokens(id, manager);
        }
      }

      // Semántica PATCH: undefined conserva permisos previos; [] revoca todos; [...] reemplaza atómicamente vía helper común
      let addedPermissions: string[] = [];
      let removedPermissions: string[] = [];
      if (updateUserDto.modulePermissions !== undefined) {
        const existingPermissions = (user.modulePermissions || []).map(
          (p) => p.moduleCode,
        );
        const syncResult = await this.syncUserModulePermissionsInTransaction(
          manager,
          id,
          existingPermissions,
          updateUserDto.modulePermissions,
        );
        addedPermissions = syncResult.added;
        removedPermissions = syncResult.removed;

        if (syncResult.hasChanges) {
          user.tokenVersion = (user.tokenVersion || 0) + 1;
          await this.refreshTokenService.revokeAllUserTokens(id, manager);
        }
      }

      delete (user as any).modulePermissions;
      try {
        await userRepo.save(user);
      } catch (dbError: any) {
        if (dbError?.code === '23505') {
          throw this.mapUniqueViolationError(dbError, user.username);
        }
        throw dbError;
      }

      this.logger.log(
        JSON.stringify({
          event: 'USER_UPDATED',
          actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
          targetUserId: id,
          roles: newRolesNames,
          rolesChanged,
          addedPermissions,
          removedPermissions,
          timestamp: new Date().toISOString(),
        }),
      );

      const updatedUser = await userRepo.findOne({
        where: { id },
        relations: ['roles', 'roles.permissions', 'modulePermissions'],
      });

      const permissionsSet = new Set<string>();
      if (updatedUser?.roles) {
        for (const role of updatedUser.roles) {
          if (role.permissions) {
            for (const perm of role.permissions) {
              permissionsSet.add(perm.code);
            }
          }
        }
      }

      const { passwordHash: _, ...safeUpdated } = updatedUser!;
      return {
        ...safeUpdated,
        modulePermissions:
          updatedUser?.modulePermissions?.map((mp) => mp.moduleCode) || [],
        permissions: Array.from(permissionsSet),
      };
    });
  }

  async remove(id: string, currentUser?: any) {
    const removedUser = await this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);

      const user = await userRepo.findOne({
        where: { id },
        relations: ['roles'],
      });
      if (!user) {
        throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
      }

      this.assertCanMutateTargetUser(currentUser, user);

      const isLastSuper = await this.assertNotLastActiveSuperadminLocked(
        manager,
        id,
      );
      if (isLastSuper) {
        throw new ConflictException(
          'Operación rechazada: No se puede eliminar o desactivar al último administrador activo en el sistema.',
        );
      }

      user.isActive = false;
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      await userRepo.save(user);
      const removed = await userRepo.softRemove(user);
      await this.refreshTokenService.revokeAllUserTokens(id, manager);
      return removed;
    });

    this.logger.log(
      JSON.stringify({
        event: 'USER_DELETED',
        actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
        targetUserId: id,
        timestamp: new Date().toISOString(),
      }),
    );

    return removedUser;
  }

  private async rotateTemporaryPasswordInTransaction(
    id: string,
    options: {
      resetLockout: boolean;
      requireActive: boolean;
      event: string;
    },
    currentUser?: any,
  ): Promise<{ user: User; temporaryPassword: string }> {
    return this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);
      const resetTokenRepo = manager.getRepository(PasswordResetToken);

      const user = await userRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
        withDeleted: false,
      });
      if (!user) {
        throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
      }

      const userWithRolesForAuthz = await userRepo.findOne({
        where: { id },
        relations: ['roles'],
        withDeleted: false,
      });
      user.roles = userWithRolesForAuthz?.roles || [];

      this.assertCanMutateTargetUser(currentUser, user);

      this.assertCanMutateTargetUser(currentUser, user);

      if (options.requireActive && !user.isActive) {
        throw new ConflictException({
          code: 'USER_INACTIVE',
          message:
            'No se puede desbloquear una cuenta inactiva o dada de baja',
        });
      }

      const temporaryPassword = this.generateSecureTemporaryPassword(16);
      const passwordHash = await bcrypt.hash(temporaryPassword, 10);

      user.passwordHash = passwordHash;
      user.mustChangePassword = true;
      user.tokenVersion = (user.tokenVersion ?? 0) + 1;

      if (options.resetLockout) {
        user.failedLoginAttempts = 0;
        user.lockedUntil = null;
        user.isBlocked = false;
      }

      const savedUser = await userRepo.save(user);

      await this.refreshTokenService.revokeAllUserTokens(savedUser.id, manager);

      await resetTokenRepo.update(
        { userId: savedUser.id, used: false },
        { used: true },
      );

      const userWithRelations = await userRepo.findOne({
        where: { id: savedUser.id },
        relations: ['roles'],
        withDeleted: false,
      });

      this.logger.log(
        JSON.stringify({
          event: options.event,
          actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
          targetUserId: savedUser.id,
          tokenVersion: savedUser.tokenVersion,
          timestamp: new Date().toISOString(),
        }),
      );

      return {
        user: userWithRelations ?? savedUser,
        temporaryPassword,
      };
    });
  }

  /**
   * @deprecated Alias controlado hacia generateTemporaryPassword (sin envío de correo).
   */
  async resendInvitation(
    id: string,
    currentUser?: any,
  ): Promise<{ user: User; temporaryPassword: string }> {
    return this.generateTemporaryPassword(id, currentUser);
  }

  async generateTemporaryPassword(
    id: string,
    currentUser?: any,
  ): Promise<{ user: User; temporaryPassword: string }> {
    return this.rotateTemporaryPasswordInTransaction(
      id,
      {
        resetLockout: false,
        requireActive: false,
        event: 'USER_TEMP_PASSWORD_GENERATED',
      },
      currentUser,
    );
  }

  async unlockUser(id: string, currentUser?: any): Promise<User> {
    return this.dataSource.transaction(async (manager) => {
      const userRepo = manager.getRepository(User);

      const user = await userRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
        withDeleted: false,
      });
      if (!user) {
        throw new NotFoundException(`Usuario con ID ${id} no encontrado`);
      }

      const userWithRolesForAuthz = await userRepo.findOne({
        where: { id },
        relations: ['roles'],
        withDeleted: false,
      });
      user.roles = userWithRolesForAuthz?.roles || [];

      this.assertCanMutateTargetUser(currentUser, user);

      this.assertCanMutateTargetUser(currentUser, user);

      if (!user.isActive) {
        throw new ConflictException({
          code: 'USER_INACTIVE',
          message:
            'No se puede desbloquear una cuenta inactiva o dada de baja',
        });
      }

      user.failedLoginAttempts = 0;
      user.lockedUntil = null;
      user.isBlocked = false;

      const saved = await userRepo.save(user);
      const userWithRelations = await userRepo.findOne({
        where: { id: saved.id },
        relations: ['roles'],
        withDeleted: false,
      });

      this.logger.log(
        JSON.stringify({
          event: 'USER_UNLOCKED',
          actorId: currentUser?.id || currentUser?.userId || 'SYSTEM',
          targetUserId: id,
          timestamp: new Date().toISOString(),
        }),
      );

      return userWithRelations ?? saved;
    });
  }

  async unlockAndResetPassword(
    id: string,
    currentUser?: any,
  ): Promise<{ user: User; temporaryPassword: string }> {
    return this.rotateTemporaryPasswordInTransaction(
      id,
      {
        resetLockout: true,
        requireActive: true,
        event: 'USER_UNLOCKED_AND_PASSWORD_RESET',
      },
      currentUser,
    );
  }

  getModulePermissionsCatalog(): Array<{
    code: string;
    label: string;
    description: string;
  }> {
    return MODULE_DEFINITIONS.map((def) => ({
      code: def.code,
      label: def.label,
      description: def.description,
    }));
  }

  async getUserModulePermissions(userId: string): Promise<{
    userId: string;
    visualRoles: string[];
    isPrivileged: boolean;
    assignedModules: string[];
    modules: Array<{
      moduleCode: string;
      label: string;
      description: string;
      enabled: boolean;
    }>;
  }> {
    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: ['roles', 'modulePermissions'],
      withDeleted: false,
    });

    if (!user) {
      throw new NotFoundException(
        `Usuario con ID ${userId} no encontrado o ha sido dado de baja`,
      );
    }

    const visualRoles = (user.roles || []).map((r) => r.name);
    const isPrivileged = this.isActorPrivileged(user);
    const assignedSet = new Set(
      (user.modulePermissions || []).map((mp) => mp.moduleCode),
    );

    const modules = MODULE_DEFINITIONS.map((def) => ({
      moduleCode: def.code,
      label: def.label,
      description: def.description,
      enabled: isPrivileged || assignedSet.has(def.code),
    }));

    return {
      userId: user.id,
      visualRoles,
      isPrivileged,
      assignedModules: Array.from(assignedSet).sort(),
      modules,
    };
  }

  async replaceUserModulePermissions(
    userId: string,
    dto: ReplaceUserModulePermissionsDto,
    currentUser?: any,
  ): Promise<{
    userId: string;
    visualRoles: string[];
    isPrivileged: boolean;
    assignedModules: string[];
    modules: Array<{
      moduleCode: string;
      label: string;
      description: string;
      enabled: boolean;
    }>;
    diff: {
      added: string[];
      removed: string[];
      unchanged: boolean;
    };
  }> {
    for (const rawCode of dto.modulePermissions || []) {
      const normalized = normalizeModuleCode(rawCode);
      if (!normalized) {
        throw new BadRequestException(
          `El código de módulo '${rawCode}' no pertenece al catálogo canónico admitido`,
        );
      }
    }

    return this.dataSource.transaction(async (manager) => {
      // Bloqueo pesimista FOR UPDATE exclusivamente sobre la entidad principal User (sin outer joins)
      const user = await manager.findOne(User, {
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
        withDeleted: false,
      });

      if (!user) {
        throw new NotFoundException(
          `Usuario con ID ${userId} no encontrado o ha sido dado de baja`,
        );
      }

      // Carga separada de relaciones dentro de la transacción protegida por el lock
      const userRelations = await manager.findOne(User, {
        where: { id: userId },
        relations: ['roles', 'modulePermissions'],
        withDeleted: false,
      });

      user.roles = userRelations?.roles || [];
      this.assertCanMutateTargetUser(currentUser, user);
      const currentPermissions = userRelations?.modulePermissions || [];

      if (this.isActorPrivileged(user)) {
        throw new ForbiddenException(
          'No se pueden modificar permisos de módulo para cuentas con roles privilegiados (ADMIN o SUPERADMIN)',
        );
      }

      const { added, removed, after, hasChanges } =
        await this.syncUserModulePermissionsInTransaction(
          manager,
          user.id,
          currentPermissions.map((mp) => mp.moduleCode),
          dto.modulePermissions || [],
        );
      const afterSet = new Set<string>(after);

      if (hasChanges) {
        const nextTokenVersion = (user.tokenVersion || 0) + 1;
        user.tokenVersion = nextTokenVersion;
        await manager.update(User, { id: user.id }, { tokenVersion: nextTokenVersion });
        await this.refreshTokenService.revokeAllUserTokens(user.id, manager);
      }

      this.logger.log(
        JSON.stringify({
          event: 'USER_MODULE_PERMISSIONS_REPLACED',
          targetUserId: user.id,
          actorId: currentUser?.id || currentUser?.sub || 'system',
          added,
          removed,
          resultingCount: after.length,
          tokenVersionIncremented: hasChanges,
          timestamp: new Date().toISOString(),
        }),
      );

      const visualRoles = (user.roles || []).map((r) => r.name);
      const isPrivileged = false;

      const modules = MODULE_DEFINITIONS.map((def) => ({
        moduleCode: def.code,
        label: def.label,
        description: def.description,
        enabled: afterSet.has(def.code),
      }));

      return {
        userId: user.id,
        visualRoles,
        isPrivileged,
        assignedModules: after,
        modules,
        diff: {
          added,
          removed,
          unchanged: !hasChanges,
        },
      };
    });
  }
}
