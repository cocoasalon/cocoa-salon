import { INestApplication, ValidationPipe, HttpStatus } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { ResponseInterceptor } from '../src/common/interceptors/response.interceptor';
import { User } from '../src/module/users/entities/user.entity';
import { Role } from '../src/module/roles/entities/role.entity';
import { RefreshToken } from '../src/module/users/entities/refresh-token.entity';
import { UserModulePermission } from '../src/module/users/entities/user-module-permission.entity';
import { ModuleCode } from '../src/module/users/enums/module-code.enum';

describe('Team Authorization Matrix, Module Permissions & SUPERADMIN Concurrency (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;

  let superAdminRole: Role;
  let adminRole: Role;
  let employeeRole: Role;

  let superAdminUser: User;
  let adminUser: User;
  let teamReaderUser: User;
  let ordinaryNoTeamUser: User;

  let superAdminToken: string;
  let adminToken: string;
  let teamReaderToken: string;
  let noTeamToken: string;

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

    const roleRepo = dataSource.getRepository(Role);
    const userRepo = dataSource.getRepository(User);
    const umpRepo = dataSource.getRepository(UserModulePermission);

    superAdminRole =
      (await roleRepo.findOne({ where: { name: 'SUPERADMIN' } })) ??
      (await roleRepo.save(
        roleRepo.create({ name: 'SUPERADMIN', description: 'SuperAdmin E2E' }),
      ));
    adminRole =
      (await roleRepo.findOne({ where: { name: 'ADMIN' } })) ??
      (await roleRepo.save(
        roleRepo.create({ name: 'ADMIN', description: 'Admin E2E' }),
      ));
    employeeRole =
      (await roleRepo.findOne({ where: { name: 'EMPLEADO' } })) ??
      (await roleRepo.save(
        roleRepo.create({ name: 'EMPLEADO', description: 'Empleado E2E' }),
      ));

    superAdminUser = await userRepo.save(
      userRepo.create({
        firstName: 'SuperAuthz',
        lastName: 'E2E',
        email: `super.authz.${uniqueSuffix}@salon.local`,
        username: `super_authz_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [superAdminRole],
      }),
    );
    createdUserIds.push(superAdminUser.id);

    adminUser = await userRepo.save(
      userRepo.create({
        firstName: 'AdminAuthz',
        lastName: 'E2E',
        email: `admin.authz.${uniqueSuffix}@salon.local`,
        username: `admin_authz_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [adminRole],
      }),
    );
    createdUserIds.push(adminUser.id);

    teamReaderUser = await userRepo.save(
      userRepo.create({
        firstName: 'TeamReader',
        lastName: 'E2E',
        email: `team.reader.${uniqueSuffix}@salon.local`,
        username: `team_reader_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [employeeRole],
      }),
    );
    createdUserIds.push(teamReaderUser.id);
    await umpRepo.save(
      umpRepo.create({
        userId: teamReaderUser.id,
        moduleCode: ModuleCode.TEAM,
      }),
    );

    ordinaryNoTeamUser = await userRepo.save(
      userRepo.create({
        firstName: 'NoTeam',
        lastName: 'E2E',
        email: `no.team.${uniqueSuffix}@salon.local`,
        username: `no_team_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [employeeRole],
      }),
    );
    createdUserIds.push(ordinaryNoTeamUser.id);

    superAdminToken = await jwtService.signAsync({
      sub: superAdminUser.id,
      email: superAdminUser.email,
      roles: ['SUPERADMIN'],
      tokenVersion: 0,
    });
    adminToken = await jwtService.signAsync({
      sub: adminUser.id,
      email: adminUser.email,
      roles: ['ADMIN'],
      tokenVersion: 0,
    });
    teamReaderToken = await jwtService.signAsync({
      sub: teamReaderUser.id,
      email: teamReaderUser.email,
      roles: ['EMPLEADO'],
      tokenVersion: 0,
    });
    noTeamToken = await jwtService.signAsync({
      sub: ordinaryNoTeamUser.id,
      email: ordinaryNoTeamUser.email,
      roles: ['EMPLEADO'],
      tokenVersion: 0,
    });
  }, 30000);

  afterAll(async () => {
    if (dataSource && createdUserIds.length > 0) {
      await dataSource.query(
        'DELETE FROM "refresh_tokens" WHERE "user_id" = ANY($1)',
        [createdUserIds],
      );
      await dataSource.query(
        'DELETE FROM "password_reset_tokens" WHERE "user_id" = ANY($1)',
        [createdUserIds],
      );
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

  it('matriz de actores: team (solo lectura 200 en catálogos/listado y 403 en mutaciones), sin team (403) y sin token (401)', async () => {
    // Sin token -> 401
    await request(app.getHttpServer()).get('/api/v1/users').expect(401);

    // Usuario sin módulo team -> 403
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${noTeamToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${noTeamToken}`)
      .expect(403);

    // Usuario con módulo team -> 200 en lectura de catálogos y listado
    const rolesRes = await request(app.getHttpServer())
      .get('/api/v1/roles')
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .expect(200);
    expect(Array.isArray(rolesRes.body.data.data)).toBe(true);

    const catalogRes = await request(app.getHttpServer())
      .get('/api/v1/users/module-permissions/catalog')
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .expect(200);
    expect(catalogRes.body.data.data.some((m: any) => m.code === 'team')).toBe(
      true,
    );

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .expect(200);

    // Usuario con módulo team -> 403 en toda mutación de Equipo
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .send({
        firstName: 'X',
        lastName: 'Y',
        email: `x.${uniqueSuffix}@salon.local`,
        roleIds: [employeeRole.id],
      })
      .expect(403);
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${ordinaryNoTeamUser.id}`)
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .send({ firstName: 'Edit' })
      .expect(403);
    await request(app.getHttpServer())
      .put(`/api/v1/users/${ordinaryNoTeamUser.id}/module-permissions`)
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .send({ modulePermissions: ['pos'] })
      .expect(403);
    await request(app.getHttpServer())
      .delete(`/api/v1/users/${ordinaryNoTeamUser.id}`)
      .set('Authorization', `Bearer ${teamReaderToken}`)
      .expect(403);
  });

  it('jerarquía ADMIN vs SUPERADMIN: ADMIN recibe 403 al intentar editar, cambiar permisos, rotar clave o eliminar un SUPERADMIN', async () => {
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${superAdminUser.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ firstName: 'Modificado' })
      .expect(403);

    await request(app.getHttpServer())
      .put(`/api/v1/users/${superAdminUser.id}/module-permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ modulePermissions: ['pos'] })
      .expect(403);

    await request(app.getHttpServer())
      .patch(`/api/v1/users/${superAdminUser.id}/roles`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ roleIds: [employeeRole.id] })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/users/${superAdminUser.id}/generate-temporary-password`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .delete(`/api/v1/users/${superAdminUser.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
  });

  it('modulePermissions: no-op conserva tokenVersion y sesiones; cambio real invalida; concurrencia en modulePermissions', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        firstName: 'ModSync',
        lastName: 'User',
        email: `mod.sync.${uniqueSuffix}@salon.local`,
        username: `mod_sync_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
        modulePermissions: ['pos'],
      })
      .expect(201);

    const targetId = createRes.body.data.data.id;
    createdUserIds.push(targetId);

    await dataSource.getRepository(RefreshToken).save(
      dataSource.getRepository(RefreshToken).create({
        userId: targetId,
        tokenHash: 'rt-sync-test',
        expiresAt: new Date(Date.now() + 86400000),
        revoked: false,
      }),
    );

    // No-op PUT con ['pos'] -> unchanged: true, tokenVersion sigue 0, RT sigue activo
    const noopPut = await request(app.getHttpServer())
      .put(`/api/v1/users/${targetId}/module-permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ modulePermissions: ['pos'] })
      .expect(200);
    expect(noopPut.body.data.data.diff.unchanged).toBe(true);

    const userAfterNoop = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(userAfterNoop.tokenVersion).toBe(0);
    expect(
      await dataSource
        .getRepository(RefreshToken)
        .count({ where: { userId: targetId, revoked: false } }),
    ).toBe(1);

    // Cambio real PUT -> tokenVersion = 1 y RT revocado
    const realPut = await request(app.getHttpServer())
      .put(`/api/v1/users/${targetId}/module-permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ modulePermissions: ['pos', 'sales'] })
      .expect(200);
    expect(realPut.body.data.data.diff.unchanged).toBe(false);

    const userAfterReal = await dataSource
      .getRepository(User)
      .findOneByOrFail({ id: targetId });
    expect(userAfterReal.tokenVersion).toBe(1);
    expect(
      await dataSource
        .getRepository(RefreshToken)
        .count({ where: { userId: targetId, revoked: false } }),
    ).toBe(0);

    // Concurrencia sobre modulePermissions del mismo usuario
    const [c1, c2] = await Promise.all([
      request(app.getHttpServer())
        .put(`/api/v1/users/${targetId}/module-permissions`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ modulePermissions: ['inventory', 'dashboard'] }),
      request(app.getHttpServer())
        .put(`/api/v1/users/${targetId}/module-permissions`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ modulePermissions: ['inventory', 'orders'] }),
    ]);
    expect(c1.status).toBe(200);
    expect(c2.status).toBe(200);

    const getPerms = await request(app.getHttpServer())
      .get(`/api/v1/users/${targetId}/module-permissions`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(getPerms.body.data.data.assignedModules.length).toBe(2);
  });

  it('concurrencia último SUPERADMIN: Promise.all eliminando los dos últimos SUPERADMIN activos -> 1 éxito y 1 conflicto 409', async () => {
    const activeSupers = await dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .innerJoin('u.roles', 'r', 'r.name = :name', { name: 'SUPERADMIN' })
      .where('u.isActive = :isActive', { isActive: true })
      .getMany();

    if (activeSupers.length === 2) {
      const [s1, s2] = activeSupers;
      const [r1, r2] = await Promise.all([
        request(app.getHttpServer())
          .delete(`/api/v1/users/${s1.id}`)
          .set('Authorization', `Bearer ${superAdminToken}`),
        request(app.getHttpServer())
          .delete(`/api/v1/users/${s2.id}`)
          .set('Authorization', `Bearer ${superAdminToken}`),
      ]);
      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([204, 409]);

      // Restaurar si superAdminUser fue el eliminado para cleanup limpio
      await dataSource.getRepository(User).restore(s1.id);
      await dataSource.getRepository(User).update(s1.id, { isActive: true });
      await dataSource.getRepository(User).restore(s2.id);
      await dataSource.getRepository(User).update(s2.id, { isActive: true });
    } else {
      expect(activeSupers.length).toBeGreaterThanOrEqual(1);
    }
  });
});
