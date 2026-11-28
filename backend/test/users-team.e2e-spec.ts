import {
  BadRequestException,
  HttpStatus,
  INestApplication,
  ValidationPipe,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { DataSource, InsertQueryBuilder } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { RefreshToken } from '../src/module/users/entities/refresh-token.entity';
import { Role } from '../src/module/roles/entities/role.entity';
import { User } from '../src/module/users/entities/user.entity';
import { UserModulePermission } from '../src/module/users/entities/user-module-permission.entity';
import { PasswordResetToken } from '../src/module/users/entities/password-reset-token.entity';

describe('Users Team Integral E2E (PostgreSQL, Auth, Concurrency & States)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;

  let adminUser: User;
  let ordinaryUser: User;
  let employeeRole: Role;
  let adminToken: string;
  let ordinaryToken: string;
  const createdUserIds: string[] = [];
  const uniqueSuffix = Date.now();

  const buildTokenForUser = (user: User, roles: string[]): string =>
    jwtService.sign({
      sub: user.id,
      email: user.email,
      username: user.username,
      rol: roles[0] ?? 'EMPLEADO',
      roles,
      tokenVersion: user.tokenVersion,
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        errorHttpStatusCode: HttpStatus.BAD_REQUEST,
        exceptionFactory: (errors) => {
          const formattedErrors = errors.map((error) => ({
            field: error.property,
            errors: error.constraints ? Object.values(error.constraints) : [],
          }));

          return new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Los datos enviados no son válidos',
            details: formattedErrors,
          });
        },
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();

    dataSource = app.get(DataSource);
    jwtService = app.get(JwtService);

    const roleRepo = dataSource.getRepository(Role);
    const userRepo = dataSource.getRepository(User);

    let adminRole = await roleRepo.findOne({ where: { name: 'ADMIN' } });
    if (!adminRole) {
      adminRole = await roleRepo.save(
        roleRepo.create({ name: 'ADMIN', description: 'Admin E2E' }),
      );
    }

    const existingEmployeeRole = await roleRepo.findOne({
      where: { name: 'EMPLEADO' },
    });
    employeeRole =
      existingEmployeeRole ??
      (await roleRepo.save(
        roleRepo.create({ name: 'EMPLEADO', description: 'Empleado E2E' }),
      ));

    adminUser = await userRepo.save(
      userRepo.create({
        firstName: 'AdminTeam',
        lastName: 'E2E',
        email: `admin.team.e2e.${uniqueSuffix}@salon.local`,
        username: `admin_team_e2e_${uniqueSuffix}`,
        passwordHash:
          '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        tokenVersion: 1,
        roles: [adminRole],
      }),
    );
    createdUserIds.push(adminUser.id);
    adminToken = buildTokenForUser(adminUser, ['ADMIN']);

    ordinaryUser = await userRepo.save(
      userRepo.create({
        firstName: 'OrdinaryTeam',
        lastName: 'E2E',
        email: `ordinary.team.e2e.${uniqueSuffix}@salon.local`,
        username: `ordinary_team_e2e_${uniqueSuffix}`,
        passwordHash:
          '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        tokenVersion: 1,
        roles: [employeeRole],
      }),
    );
    createdUserIds.push(ordinaryUser.id);
    ordinaryToken = buildTokenForUser(ordinaryUser, ['EMPLEADO']);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized && createdUserIds.length > 0) {
      await dataSource
        .createQueryBuilder()
        .delete()
        .from(RefreshToken)
        .where('user_id IN (:...ids)', { ids: createdUserIds })
        .execute();
      await dataSource
        .createQueryBuilder()
        .delete()
        .from(PasswordResetToken)
        .where('user_id IN (:...ids)', { ids: createdUserIds })
        .execute();
      await dataSource
        .createQueryBuilder()
        .delete()
        .from(UserModulePermission)
        .where('user_id IN (:...ids)', { ids: createdUserIds })
        .execute();
      await dataSource
        .createQueryBuilder()
        .delete()
        .from('user_roles')
        .where('user_id IN (:...ids)', { ids: createdUserIds })
        .execute();
      await dataSource
        .createQueryBuilder()
        .delete()
        .from('notifications')
        .where('user_id IN (:...ids)', { ids: createdUserIds })
        .execute();
      await dataSource
        .createQueryBuilder()
        .delete()
        .from(User)
        .where('id IN (:...ids)', { ids: createdUserIds })
        .execute();
    }

    if (app) {
      await app.close();
    }
  });

  describe('1. Ciclo completo de alta, primer acceso, bloqueo por guardia y cambio de contraseña', () => {
    it('crea colaborador, autentica con username + temporaryPassword, bloquea rutas con MustChangePasswordGuard, cambia clave, invalida sesión previa y lista usuario limpio', async () => {
      const username = `team_cycle_${uniqueSuffix}`;
      const email = `team.cycle.${uniqueSuffix}@salon.local`;

      // 1. Alta administrativa sin dependencia de correo
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Lucia',
          lastName: 'Castro',
          email,
          username,
          phone: '+503 7011-2233',
          roleIds: [employeeRole.id],
          modulePermissions: ['pos', 'sales'],
        })
        .expect(201);

      expect(createRes.headers['cache-control']).toContain('no-store');
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.invitationSent).toBeUndefined();
      expect(createRes.body.data.data.passwordHash).toBeUndefined();

      const createdId: string = createRes.body.data.data.id;
      const temporaryPassword: string = createRes.body.data.temporaryPassword;
      createdUserIds.push(createdId);

      expect(typeof temporaryPassword).toBe('string');
      expect(temporaryPassword).toHaveLength(16);

      // 2. Login inicial usando username + temporaryPassword
      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: username,
          password: temporaryPassword,
        })
        .expect(200);

      const initialAccessToken: string =
        loginRes.body.data?.accessToken ?? loginRes.body.data?.access_token;
      expect(typeof initialAccessToken).toBe('string');
      expect(loginRes.body.data?.user?.mustChangePassword).toBe(true);

      // 3. MustChangePasswordGuard bloquea acceso a endpoints protegidos antes del cambio
      const blockedMeRes = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${initialAccessToken}`)
        .expect(403);

      expect(blockedMeRes.body.success).toBe(false);
      expect(blockedMeRes.body.error.code).toBe('FORBIDDEN');

      // 4. Cambio obligatorio de contraseña
      const nextPassword = `Cocoa#Team${uniqueSuffix}`;
      await request(app.getHttpServer())
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${initialAccessToken}`)
        .send({
          currentPassword: temporaryPassword,
          newPassword: nextPassword,
        })
        .expect(200);

      // 5. Token previo y contraseña temporal quedan invalidados
      await request(app.getHttpServer())
        .get('/api/v1/users/profile')
        .set('Authorization', `Bearer ${initialAccessToken}`)
        .expect(401);

      const activeRefreshTokens = await dataSource
        .getRepository(RefreshToken)
        .count({ where: { userId: createdId, revoked: false } });
      expect(activeRefreshTokens).toBe(0);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: username,
          password: temporaryPassword,
        })
        .expect(401);

      const secondLoginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: username,
          password: nextPassword,
        })
        .expect(200);

      const activeToken: string =
        secondLoginRes.body.data?.accessToken ??
        secondLoginRes.body.data?.access_token;
      expect(secondLoginRes.body.data?.user?.mustChangePassword).toBe(false);

      // 6. Perfil ya accesible y listado limpio en GET /api/v1/users
      const profileRes = await request(app.getHttpServer())
        .get('/api/v1/users/profile')
        .set('Authorization', `Bearer ${activeToken}`)
        .expect(200);

      expect(profileRes.body.data.user.email).toBe(email);
      expect(profileRes.body.data.user.mustChangePassword).toBe(false);
      expect(JSON.stringify(profileRes.body)).not.toContain('passwordHash');
      expect(JSON.stringify(profileRes.body)).not.toContain(
        'temporaryPassword',
      );

      const listRes = await request(app.getHttpServer())
        .get(`/api/v1/users?search=${encodeURIComponent(username)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      const found = listRes.body.data.data.find((u: any) => u.id === createdId);
      expect(found).toBeDefined();
      expect(found.username).toBe(username);
      expect(found.mustChangePassword).toBe(false);
      expect(found.modulePermissions).toEqual(
        expect.arrayContaining(['pos', 'sales']),
      );
      expect(JSON.stringify(listRes.body)).not.toContain('passwordHash');
      expect(JSON.stringify(listRes.body)).not.toContain('temporaryPassword');
    });
  });

  describe('2. Casos negativos, concurrencia, rollback y recuperación segura', () => {
    it('retorna 400 VALIDATION_ERROR ante payload inválido, 404 ante rol inexistente y 403 ante actor sin privilegios', async () => {
      const invalidRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: '',
          email: 'correo-invalido',
          unexpectedField: 'hack',
        })
        .expect(400);

      expect(invalidRes.body.success).toBe(false);
      expect(invalidRes.body.error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(invalidRes.body.error.details)).toBe(true);

      const missingRoleRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Mario',
          lastName: 'Lopez',
          email: `missing.role.${uniqueSuffix}@salon.local`,
          username: `missing_role_${uniqueSuffix}`,
          roleIds: ['00000000-0000-4000-8000-000000000999'],
        })
        .expect(404);

      expect(missingRoleRes.body.success).toBe(false);

      const forbiddenRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${ordinaryToken}`)
        .send({
          firstName: 'Mario',
          lastName: 'Lopez',
          email: `forbidden.${uniqueSuffix}@salon.local`,
          username: `forbidden_${uniqueSuffix}`,
          roleIds: [employeeRole.id],
        })
        .expect(403);

      expect(forbiddenRes.body.success).toBe(false);
    });

    it('serializa altas concurrentes con mismo username case-insensitive (1 creación 201 y 1 conflicto 409)', async () => {
      const baseUsername = `concurrent_user_${uniqueSuffix}`;

      const [resA, resB] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            firstName: 'Uno',
            lastName: 'Concurrente',
            email: `concurrent.a.${uniqueSuffix}@salon.local`,
            username: baseUsername,
            roleIds: [employeeRole.id],
          }),
        request(app.getHttpServer())
          .post('/api/v1/users')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            firstName: 'Dos',
            lastName: 'Concurrente',
            email: `concurrent.b.${uniqueSuffix}@salon.local`,
            username: baseUsername.toUpperCase(),
            roleIds: [employeeRole.id],
          }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      expect(statuses).toEqual([201, 409]);

      const created =
        resA.status === 201 ? resA.body.data.data : resB.body.data.data;
      createdUserIds.push(created.id);
    });

    it('hace rollback atómico ante fallo interno y permite recuperación por generate-temporary-password sin duplicar usuario', async () => {
      const rollbackEmail = `rollback.team.${uniqueSuffix}@salon.local`;
      const rollbackUsername = `rollback_team_${uniqueSuffix}`;

      const insertSpy = jest
        .spyOn(InsertQueryBuilder.prototype, 'execute')
        .mockRejectedValueOnce(
          new Error('Fallo simulado dentro de transacción'),
        );

      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Rollback',
          lastName: 'User',
          email: rollbackEmail,
          username: rollbackUsername,
          roleIds: [employeeRole.id],
          modulePermissions: ['pos'],
        })
        .expect(500);

      insertSpy.mockRestore();

      const persistedAfterFailure = await dataSource
        .getRepository(User)
        .findOne({ where: { email: rollbackEmail } });
      expect(persistedAfterFailure).toBeNull();

      // Simulación de alta exitosa cuya respuesta se perdió: recuperación con generate-temporary-password
      const createdRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Recuperado',
          lastName: 'Equipo',
          email: `recover.${uniqueSuffix}@salon.local`,
          username: `recover_team_${uniqueSuffix}`,
          roleIds: [employeeRole.id],
        })
        .expect(201);

      const userId = createdRes.body.data.data.id;
      const firstTempPassword = createdRes.body.data.temporaryPassword;
      createdUserIds.push(userId);

      const regenRes = await request(app.getHttpServer())
        .post(`/api/v1/users/${userId}/generate-temporary-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(regenRes.headers['cache-control']).toContain('no-store');
      const recoveredTempPassword = regenRes.body.data.temporaryPassword;
      expect(recoveredTempPassword).toHaveLength(16);
      expect(recoveredTempPassword).not.toBe(firstTempPassword);

      // La clave anterior ya no autentica y la recuperada sí autentica sin duplicados
      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: `recover_team_${uniqueSuffix}`,
          password: firstTempPassword,
        })
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({
          email: `recover_team_${uniqueSuffix}`,
          password: recoveredTempPassword,
        })
        .expect(200);
    });
  });

  describe('3. Estados de cuenta (bloqueada, inactiva, eliminada) y no exposición de secretos', () => {
    it('gestiona desbloqueo simple, desbloqueo con reset, rechazo 409 en inactivos, baja lógica 204 y 404 en eliminados sin exponer credenciales', async () => {
      const createRes = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Estado',
          lastName: 'Cuenta',
          email: `state.${uniqueSuffix}@salon.local`,
          username: `state_user_${uniqueSuffix}`,
          roleIds: [employeeRole.id],
        })
        .expect(201);

      const targetId = createRes.body.data.data.id;
      createdUserIds.push(targetId);

      // Simular cuenta bloqueada
      await dataSource.getRepository(User).update(targetId, {
        isBlocked: true,
        failedLoginAttempts: 5,
        lockedUntil: new Date(Date.now() + 15 * 60 * 1000),
      });

      // Desbloqueo simple
      const unlockRes = await request(app.getHttpServer())
        .patch(`/api/v1/users/${targetId}/unlock`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(unlockRes.body.data.data.isBlocked).toBe(false);
      expect(JSON.stringify(unlockRes.body)).not.toContain('passwordHash');
      expect(JSON.stringify(unlockRes.body)).not.toContain('temporaryPassword');

      // Bloquear de nuevo y ejecutar unlock-and-reset-password
      await dataSource.getRepository(User).update(targetId, {
        isBlocked: true,
        failedLoginAttempts: 5,
      });

      const resetUnlockRes = await request(app.getHttpServer())
        .patch(`/api/v1/users/${targetId}/unlock-and-reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(resetUnlockRes.headers['cache-control']).toContain('no-store');
      expect(resetUnlockRes.body.data.data.isBlocked).toBe(false);
      expect(resetUnlockRes.body.data.temporaryPassword).toHaveLength(16);
      expect(JSON.stringify(resetUnlockRes.body)).not.toContain('passwordHash');

      // Cuenta inactiva: unlock y unlock-and-reset-password deben responder 409 sin reactivar
      await dataSource.getRepository(User).update(targetId, {
        isActive: false,
        isBlocked: true,
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${targetId}/unlock`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${targetId}/unlock-and-reset-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(409);

      const stillInactive = await dataSource
        .getRepository(User)
        .findOne({ where: { id: targetId } });
      expect(stillInactive?.isActive).toBe(false);

      // GET /:id y PATCH /:id nunca exponen credenciales
      const detailRes = await request(app.getHttpServer())
        .get(`/api/v1/users/${targetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(JSON.stringify(detailRes.body)).not.toContain('passwordHash');
      expect(JSON.stringify(detailRes.body)).not.toContain('temporaryPassword');
      expect(JSON.stringify(detailRes.body)).not.toContain('tokenVersion');

      const patchRes = await request(app.getHttpServer())
        .patch(`/api/v1/users/${targetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ firstName: 'EstadoActualizado' })
        .expect(200);

      expect(patchRes.body.data.data.firstName).toBe('EstadoActualizado');
      expect(JSON.stringify(patchRes.body)).not.toContain('passwordHash');
      expect(JSON.stringify(patchRes.body)).not.toContain('temporaryPassword');

      // Baja lógica 204 y posteriores 404
      await request(app.getHttpServer())
        .delete(`/api/v1/users/${targetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);

      await request(app.getHttpServer())
        .get(`/api/v1/users/${targetId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .post(`/api/v1/users/${targetId}/generate-temporary-password`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    }, 20000);
  });
});
