import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { User } from '../src/module/users/entities/user.entity';
import { Role } from '../src/module/roles/entities/role.entity';
import { UserModulePermission } from '../src/module/users/entities/user-module-permission.entity';
import { RefreshToken } from '../src/module/users/entities/refresh-token.entity';
import { PasswordResetToken } from '../src/module/users/entities/password-reset-token.entity';
import { UsersService } from '../src/module/users/users.service';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

describe('Users Create Integration, Concurrency & PostgreSQL (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let usersService: UsersService;

  let adminUser: User;
  let ordinaryUser: User;
  let employeeRole: Role;
  let adminToken: string;
  let ordinaryToken: string;
  const createdUserIds: string[] = [];

  const uniqueSuffix = Date.now();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        errorHttpStatusCode: HttpStatus.BAD_REQUEST,
      }),
    );
    app.useGlobalInterceptors(new ResponseInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();

    dataSource = app.get(DataSource);
    jwtService = app.get(JwtService);
    usersService = app.get(UsersService);

    const roleRepo = dataSource.getRepository(Role);
    const userRepo = dataSource.getRepository(User);

    let adminRole = await roleRepo.findOne({ where: { name: 'ADMIN' } });
    if (!adminRole) {
      adminRole = await roleRepo.save(
        roleRepo.create({ name: 'ADMIN', description: 'Admin E2E' }),
      );
    }

    const foundEmployeeRole = await roleRepo.findOne({
      where: { name: 'EMPLEADO' },
    });
    employeeRole =
      foundEmployeeRole ??
      (await roleRepo.save(
        roleRepo.create({ name: 'EMPLEADO', description: 'Empleado E2E' }),
      ));

    adminUser = await userRepo.save(
      userRepo.create({
        firstName: 'Admin',
        lastName: 'E2E',
        email: `admin.e2e.${uniqueSuffix}@salon.local`,
        username: `admin_e2e_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [adminRole],
      }),
    );
    createdUserIds.push(adminUser.id);

    ordinaryUser = await userRepo.save(
      userRepo.create({
        firstName: 'Operador',
        lastName: 'E2E',
        email: `operador.e2e.${uniqueSuffix}@salon.local`,
        username: `operador_e2e_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [employeeRole],
      }),
    );
    createdUserIds.push(ordinaryUser.id);

    adminToken = await jwtService.signAsync({
      sub: adminUser.id,
      email: adminUser.email,
      username: adminUser.username,
      roles: ['ADMIN'],
      tokenVersion: adminUser.tokenVersion ?? 0,
    });

    ordinaryToken = await jwtService.signAsync({
      sub: ordinaryUser.id,
      email: ordinaryUser.email,
      username: ordinaryUser.username,
      roles: ['EMPLEADO'],
      tokenVersion: ordinaryUser.tokenVersion ?? 0,
    });
  }, 30000);

  afterAll(async () => {
    if (dataSource && createdUserIds.length > 0) {
      await dataSource.query(
        'DELETE FROM "user_module_permissions" WHERE "user_id" = ANY($1)',
        [createdUserIds],
      );
      await dataSource.query(
        'DELETE FROM "user_roles" WHERE "user_id" = ANY($1)',
        [createdUserIds],
      );
      await dataSource.query(
        'DELETE FROM "notifications" WHERE "user_id" = ANY($1)',
        [createdUserIds],
      );
      await dataSource.query(
        'DELETE FROM "users" WHERE "id" = ANY($1)',
        [createdUserIds],
      );
    }
    if (app) {
      await app.close();
    }
  });

  it('literalidad de guion bajo (_): crea juan_perez y luego juanaperez, y rechaza juan_perez duplicado con 409 USERNAME_ALREADY_EXISTS', async () => {
    const uname1 = `juan_perez_${uniqueSuffix}`;
    const uname2 = `juanaperez_${uniqueSuffix}`;

    const res1 = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Juan',
        lastName: 'Perez',
        email: `juan.perez.${uniqueSuffix}@salon.local`,
        username: uname1,
        phone: '',
        roleIds: [employeeRole.id],
        modulePermissions: ['pos'],
      })
      .expect(201);

    createdUserIds.push(res1.body.data.data.id);
    expect(res1.body.data.data.phone).toBeNull();
    expect(res1.body.data.temporaryPassword).toHaveLength(16);

    const res2 = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Juana',
        lastName: 'Perez',
        email: `juana.perez.${uniqueSuffix}@salon.local`,
        username: uname2,
        roleIds: [employeeRole.id],
        modulePermissions: ['pos', 'sales'],
      })
      .expect(201);

    createdUserIds.push(res2.body.data.data.id);

    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Juan',
        lastName: 'Duplicado',
        email: `juan.dup.${uniqueSuffix}@salon.local`,
        username: uname1.toUpperCase(),
        roleIds: [employeeRole.id],
      })
      .expect(409);

    expect(dupRes.body.error.code).toBe('USERNAME_ALREADY_EXISTS');
  });

  it('matriz HTTP: 404 rol inexistente, 400 etiqueta UI en modulePermissions, 400 campo desconocido, 403 actor sin permisos, 409 soft-deleted', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Rol',
        lastName: 'Inexistente',
        email: `no.role.${uniqueSuffix}@salon.local`,
        username: `no_role_${uniqueSuffix}`,
        roleIds: ['a2b16384-c113-49cd-b5d6-8c4d5865de99'],
      })
      .expect(404);

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'UI',
        lastName: 'Label',
        email: `ui.label.${uniqueSuffix}@salon.local`,
        username: `ui_label_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
        modulePermissions: ['Punto de Venta'],
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Extra',
        lastName: 'Field',
        email: `extra.field.${uniqueSuffix}@salon.local`,
        username: `extra_field_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
        unknownField: true,
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${ordinaryToken}`)
      .send({
        firstName: 'Sin',
        lastName: 'Permiso',
        email: `no.perm.${uniqueSuffix}@salon.local`,
        username: `no_perm_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(403);

    const createdForSoftDelete = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Soft',
        lastName: 'Delete',
        email: `soft.del.${uniqueSuffix}@salon.local`,
        username: `soft_del_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(201);

    const softId = createdForSoftDelete.body.data.data.id;
    createdUserIds.push(softId);
    await dataSource.getRepository(User).softDelete(softId);

    const softDup = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Soft',
        lastName: 'Again',
        email: `soft.del.${uniqueSuffix}@salon.local`,
        username: `soft_del_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(409);

    expect(['EMAIL_ALREADY_EXISTS', 'USERNAME_ALREADY_EXISTS']).toContain(
      softDup.body.error.code,
    );
  });

  it('concurrencia PostgreSQL: Promise.all con mismo username y mismo email crea 1 fila y rechaza 1 con 409', async () => {
    const concUsername = `conc_user_${uniqueSuffix}`;
    const concEmail1 = `conc.a.${uniqueSuffix}@salon.local`;
    const concEmail2 = `conc.b.${uniqueSuffix}@salon.local`;

    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Conc',
          lastName: 'Uno',
          email: concEmail1,
          username: concUsername,
          roleIds: [employeeRole.id],
        }),
      request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Conc',
          lastName: 'Dos',
          email: concEmail2,
          username: concUsername,
          roleIds: [employeeRole.id],
        }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const winner = r1.status === 201 ? r1 : r2;
    const loser = r1.status === 409 ? r1 : r2;
    createdUserIds.push(winner.body.data.data.id);
    expect(loser.body.error.code).toBe('USERNAME_ALREADY_EXISTS');

    const sharedEmail = `conc.shared.${uniqueSuffix}@salon.local`;
    const [e1, e2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Email',
          lastName: 'Uno',
          email: sharedEmail,
          username: `conc_em1_${uniqueSuffix}`,
          roleIds: [employeeRole.id],
        }),
      request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          firstName: 'Email',
          lastName: 'Dos',
          email: sharedEmail,
          username: `conc_em2_${uniqueSuffix}`,
          roleIds: [employeeRole.id],
        }),
    ]);

    const emailStatuses = [e1.status, e2.status].sort();
    expect(emailStatuses).toEqual([201, 409]);
    const emailWinner = e1.status === 201 ? e1 : e2;
    const emailLoser = e1.status === 409 ? e1 : e2;
    createdUserIds.push(emailWinner.body.data.data.id);
    expect(emailLoser.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
  });

  it('rollback transaccional completo si falla la inserción de user_module_permissions', async () => {
    const rbEmail = `rollback.${uniqueSuffix}@salon.local`;
    const rbUsername = `rollback_user_${uniqueSuffix}`;

    const origTransaction = dataSource.transaction.bind(dataSource);
    const txSpy = jest
      .spyOn(dataSource, 'transaction')
      .mockImplementationOnce(async (cb: any) =>
        origTransaction(async (manager) => {
          const origGetRepo = manager.getRepository.bind(manager);
          jest
            .spyOn(manager, 'getRepository')
            .mockImplementation((entity: any) => {
              const repo = origGetRepo(entity);
              if (entity === UserModulePermission) {
                return {
                  ...repo,
                  create: repo.create.bind(repo),
                  save: jest
                    .fn()
                    .mockRejectedValueOnce(new Error('Simulated UMP failure')),
                } as any;
              }
              return repo;
            });
          return cb(manager);
        }),
      );

    await expect(
      usersService.create(
        {
          firstName: 'Rollback',
          lastName: 'Test',
          email: rbEmail,
          username: rbUsername,
          roleIds: [employeeRole.id],
          modulePermissions: ['pos'],
        },
        adminUser,
      ),
    ).rejects.toThrow('Simulated UMP failure');

    txSpy.mockRestore();

    const orphan = await dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .withDeleted()
      .where('LOWER(u.email) = :email', { email: rbEmail })
      .getOne();
    expect(orphan).toBeNull();
  });

  it('rotación (generate-temporary-password): HTTP 200, Cache-Control: no-store, bcrypt.compare, tokenVersion++, revoca tokens y conserva bloqueo', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Rotar',
        lastName: 'User',
        email: `rotar.${uniqueSuffix}@salon.local`,
        username: `rotar_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(201);

    const targetId = createRes.body.data.data.id;
    createdUserIds.push(targetId);
    const oldTempPassword = createRes.body.data.temporaryPassword;

    const lockDate = new Date(Date.now() + 30 * 60 * 1000);
    await dataSource.getRepository(User).update(targetId, {
      isBlocked: true,
      lockedUntil: lockDate,
      failedLoginAttempts: 5,
      mustChangePassword: false,
    });

    await dataSource.getRepository(RefreshToken).save(
      dataSource.getRepository(RefreshToken).create({
        userId: targetId,
        tokenHash: 'active-rt-hash',
        expiresAt: new Date(Date.now() + 86400000),
        revoked: false,
      }),
    );

    await dataSource.getRepository(PasswordResetToken).save(
      dataSource.getRepository(PasswordResetToken).create({
        userId: targetId,
        tokenHash: 'pending-prt-hash',
        expiresAt: new Date(Date.now() + 86400000),
        used: false,
      }),
    );

    const rotRes = await request(app.getHttpServer())
      .post(`/api/v1/users/${targetId}/generate-temporary-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(rotRes.headers['cache-control']).toContain('no-store');
    const newTempPassword = rotRes.body.data.temporaryPassword;
    expect(newTempPassword).toHaveLength(16);
    expect(newTempPassword).not.toBe(oldTempPassword);

    const dbUser = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(await bcrypt.compare(newTempPassword, dbUser.passwordHash)).toBe(true);
    expect(await bcrypt.compare(oldTempPassword, dbUser.passwordHash)).toBe(false);
    expect(dbUser.mustChangePassword).toBe(true);
    expect(dbUser.tokenVersion).toBe(1);
    expect(dbUser.isBlocked).toBe(true);
    expect(dbUser.failedLoginAttempts).toBe(5);

    const activeRTs = await dataSource
      .getRepository(RefreshToken)
      .count({ where: { userId: targetId, revoked: false } });
    expect(activeRTs).toBe(0);

    const pendingPRTs = await dataSource
      .getRepository(PasswordResetToken)
      .count({ where: { userId: targetId, used: false } });
    expect(pendingPRTs).toBe(0);
  });

  it('unlock vs unlock-and-reset-password y rechazo 409 en isActive = false sin reactivar', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Unlock',
        lastName: 'Test',
        email: `unlock.${uniqueSuffix}@salon.local`,
        username: `unlock_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(201);

    const targetId = createRes.body.data.data.id;
    createdUserIds.push(targetId);

    await dataSource.getRepository(User).update(targetId, {
      isBlocked: true,
      lockedUntil: new Date(Date.now() + 60000),
      failedLoginAttempts: 5,
      mustChangePassword: false,
    });
    const beforeUnlock = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });

    const simpleUnlockRes = await request(app.getHttpServer())
      .patch(`/api/v1/users/${targetId}/unlock`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(simpleUnlockRes.body.data.data.isBlocked).toBe(false);
    expect(simpleUnlockRes.body.data.temporaryPassword).toBeUndefined();

    const afterSimpleUnlock = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(afterSimpleUnlock.passwordHash).toBe(beforeUnlock.passwordHash);
    expect(afterSimpleUnlock.mustChangePassword).toBe(false);
    expect(afterSimpleUnlock.tokenVersion).toBe(beforeUnlock.tokenVersion);

    await dataSource.getRepository(User).update(targetId, {
      isBlocked: true,
      failedLoginAttempts: 5,
    });

    const resetUnlockRes = await request(app.getHttpServer())
      .patch(`/api/v1/users/${targetId}/unlock-and-reset-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(resetUnlockRes.headers['cache-control']).toContain('no-store');
    expect(resetUnlockRes.body.data.temporaryPassword).toHaveLength(16);
    const afterResetUnlock = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(afterResetUnlock.isBlocked).toBe(false);
    expect(afterResetUnlock.failedLoginAttempts).toBe(0);
    expect(afterResetUnlock.tokenVersion).toBe(beforeUnlock.tokenVersion + 1);
    expect(
      await bcrypt.compare(
        resetUnlockRes.body.data.temporaryPassword,
        afterResetUnlock.passwordHash,
      ),
    ).toBe(true);

    // Usuario inactivo -> 409 Conflict sin reactivar isActive
    await dataSource.getRepository(User).update(targetId, { isActive: false });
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
      .findOneByOrFail({ id: targetId });
    expect(stillInactive.isActive).toBe(false);
  });

  it('concurrencia Promise.all en generate-temporary-password y rollback si falla revocación de RefreshToken', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'ConcRot',
        lastName: 'Test',
        email: `conc.rot.${uniqueSuffix}@salon.local`,
        username: `conc_rot_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(201);

    const targetId = createRes.body.data.data.id;
    createdUserIds.push(targetId);

    const [p1, p2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/v1/users/${targetId}/generate-temporary-password`)
        .set('Authorization', `Bearer ${adminToken}`),
      request(app.getHttpServer())
        .post(`/api/v1/users/${targetId}/generate-temporary-password`)
        .set('Authorization', `Bearer ${adminToken}`),
    ]);

    expect(p1.status).toBe(200);
    expect(p2.status).toBe(200);

    const dbAfterConc = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(dbAfterConc.tokenVersion).toBe(2);

    const pwd1 = p1.body.data.temporaryPassword;
    const pwd2 = p2.body.data.temporaryPassword;
    const match1 = await bcrypt.compare(pwd1, dbAfterConc.passwordHash);
    const match2 = await bcrypt.compare(pwd2, dbAfterConc.passwordHash);
    expect(match1 !== match2).toBe(true);

    // Rollback al fallar revocación de RefreshToken
    const origTx = dataSource.transaction.bind(dataSource);
    const txSpy = jest
      .spyOn(dataSource, 'transaction')
      .mockImplementationOnce(async (cb: any) =>
        origTx(async (manager) => {
          const origGetRepo = manager.getRepository.bind(manager);
          jest
            .spyOn(manager, 'getRepository')
            .mockImplementation((entity: any) => {
              const repo = origGetRepo(entity);
              if (entity === RefreshToken) {
                return {
                  ...repo,
                  update: jest
                    .fn()
                    .mockRejectedValueOnce(new Error('Simulated RT SQL failure')),
                } as any;
              }
              return repo;
            });
          return cb(manager);
        }),
      );

    await expect(
      usersService.generateTemporaryPassword(targetId, adminUser),
    ).rejects.toThrow('Simulated RT SQL failure');

    txSpy.mockRestore();

    const dbAfterRollback = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(dbAfterRollback.passwordHash).toBe(dbAfterConc.passwordHash);
    expect(dbAfterRollback.tokenVersion).toBe(2);
  });
});
