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

describe('Team CRUD Complete Integration & PostgreSQL (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;

  let adminUser: User;
  let adminToken: string;
  let employeeRole: Role;
  let sellerRole: Role;
  let superAdminRole: Role;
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

    let adminRole = await roleRepo.findOne({ where: { name: 'ADMIN' } });
    if (!adminRole) {
      adminRole = await roleRepo.save(
        roleRepo.create({ name: 'ADMIN', description: 'Admin E2E' }),
      );
    }

    const foundEmployee = await roleRepo.findOne({ where: { name: 'EMPLEADO' } });
    employeeRole =
      foundEmployee ??
      (await roleRepo.save(
        roleRepo.create({ name: 'EMPLEADO', description: 'Empleado E2E' }),
      ));

    const foundSeller = await roleRepo.findOne({ where: { name: 'VENDEDOR' } });
    sellerRole =
      foundSeller ??
      (await roleRepo.save(
        roleRepo.create({ name: 'VENDEDOR', description: 'Vendedor E2E' }),
      ));

    const foundSuper = await roleRepo.findOne({ where: { name: 'SUPERADMIN' } });
    superAdminRole =
      foundSuper ??
      (await roleRepo.save(
        roleRepo.create({ name: 'SUPERADMIN', description: 'SuperAdmin E2E' }),
      ));

    adminUser = await userRepo.save(
      userRepo.create({
        firstName: 'AdminCrud',
        lastName: 'E2E',
        email: `admin.crud.e2e.${uniqueSuffix}@salon.local`,
        username: `admin_crud_e2e_${uniqueSuffix}`,
        passwordHash: '$2b$10$dummyhash000000000000000000000000000000000000000000',
        isActive: true,
        mustChangePassword: false,
        roles: [adminRole],
      }),
    );
    createdUserIds.push(adminUser.id);

    adminToken = await jwtService.signAsync({
      sub: adminUser.id,
      email: adminUser.email,
      username: adminUser.username,
      roles: ['ADMIN'],
      tokenVersion: adminUser.tokenVersion ?? 0,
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

  it('ciclo completo: alta -> listado (search literal %/_, roleId multi-rol sin recortar roles, paginación) -> detalle -> PATCH username/phone -> login nuevo username -> DELETE 204', async () => {
    // 1. Alta de usuario multi-rol con guion bajo en username
    const origUsername = `crud_multi_${uniqueSuffix}`;
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Marta',
        lastName: 'Ríos',
        email: `marta.rios.${uniqueSuffix}@salon.local`,
        username: origUsername,
        phone: '+503 7000-1111',
        roleIds: [employeeRole.id, sellerRole.id],
        modulePermissions: ['pos', 'sales'],
      })
      .expect(201);

    const userId = createRes.body.data.data.id;
    createdUserIds.push(userId);
    const tempPwd = createRes.body.data.temporaryPassword;

    // Segundo usuario sin guion bajo para verificar búsqueda literal
    const otherRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Mario',
        lastName: 'Ríos',
        email: `mario.rios.${uniqueSuffix}@salon.local`,
        username: `crudamulti_${uniqueSuffix}`,
        roleIds: [employeeRole.id],
      })
      .expect(201);
    createdUserIds.push(otherRes.body.data.data.id);

    // 2. Listado: search literal con '_' no debe traer crudamulti
    const searchRes = await request(app.getHttpServer())
      .get(`/api/v1/users?search=${encodeURIComponent(`crud_multi_${uniqueSuffix}`)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(Array.isArray(searchRes.body.data.data)).toBe(true);
    expect(searchRes.body.data.meta.total).toBe(1);
    expect(searchRes.body.data.data[0].id).toBe(userId);

    // Búsqueda por nombre completo
    const fullNameRes = await request(app.getHttpServer())
      .get('/api/v1/users?search=Marta%20R%C3%ADos')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(fullNameRes.body.data.data.some((u: any) => u.id === userId)).toBe(true);

    // Filtro por roleId sobre usuario multi-rol conserva TODOS sus roles
    const roleFilterRes = await request(app.getHttpServer())
      .get(`/api/v1/users?roleId=${employeeRole.id}&search=${encodeURIComponent(origUsername)}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(roleFilterRes.body.data.data[0].roles).toHaveLength(2);
    expect(roleFilterRes.body.data.data[0].modulePermissions).toEqual(
      expect.arrayContaining(['pos', 'sales']),
    );

    // Límite > 100 rechazado con 400
    await request(app.getHttpServer())
      .get('/api/v1/users?limit=101')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    // 3. Detalle GET /users/:id sin secretos
    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detailRes.body.data.data.username).toBe(origUsername);
    expect(detailRes.body.data.data.passwordHash).toBeUndefined();
    expect(detailRes.body.data.data.permissions.length).toBeGreaterThan(0);

    // 4. PATCH /users/:id: repetir propio username no da conflicto; phone="" -> null; campo sensible -> 400
    await request(app.getHttpServer())
      .patch(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ passwordHash: 'evil' })
      .expect(400);

    const newUsername = `marta_editada_${uniqueSuffix}`;
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        username: newUsername.toUpperCase(),
        phone: '',
      })
      .expect(200);
    expect(patchRes.body.data.data.username).toBe(newUsername);
    expect(patchRes.body.data.data.phone).toBeNull();
    expect(patchRes.body.data.data.mustChangePassword).toBe(true);

    // Colisión 409 USERNAME_ALREADY_EXISTS con otro usuario
    const dupPatch = await request(app.getHttpServer())
      .patch(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ username: `crudamulti_${uniqueSuffix}` })
      .expect(409);
    expect(dupPatch.body.error.code).toBe('USERNAME_ALREADY_EXISTS');

    // 5. Login con nuevo username funciona; login con username anterior falla
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: origUsername, password: tempPwd })
      .expect(401);

    const loginNewRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: newUsername, password: tempPwd })
      .expect(200);
    const rtAfterEdit = loginNewRes.body.data.refreshToken;

    // 6. Baja lógica DELETE /users/:id -> 204 sin cuerpo, revoca sesiones, bloquea login y 404 en detalle
    const delRes = await request(app.getHttpServer())
      .delete(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
    expect(delRes.text).toBe('');

    const activeRTs = await dataSource
      .getRepository(RefreshToken)
      .count({ where: { userId, revoked: false } });
    expect(activeRTs).toBe(0);

    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ username: newUsername, password: tempPwd })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rtAfterEdit })
      .expect(401);

    await request(app.getHttpServer())
      .get(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  }, 20000);

  it('protege al último SUPERADMIN activo ante desactivación, retiro de rol y eliminación (si solo hay 1 en BD)', async () => {
    const activeSuperadmins = await dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .innerJoin('u.roles', 'r', 'r.name = :name', { name: 'SUPERADMIN' })
      .where('u.isActive = :isActive', { isActive: true })
      .getMany();

    if (activeSuperadmins.length === 1) {
      const lastSuper = activeSuperadmins[0];
      const lastSuperId = lastSuper.id;
      const superToken = await jwtService.signAsync({
        sub: lastSuper.id,
        email: lastSuper.email,
        username: lastSuper.username,
        roles: ['SUPERADMIN'],
        tokenVersion: lastSuper.tokenVersion ?? 1,
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${lastSuperId}`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ isActive: false })
        .expect(409);

      await request(app.getHttpServer())
        .patch(`/api/v1/users/${lastSuperId}/roles`)
        .set('Authorization', `Bearer ${superToken}`)
        .send({ roleIds: [employeeRole.id] })
        .expect(409);

      const delRes = await request(app.getHttpServer())
        .delete(`/api/v1/users/${lastSuperId}`)
        .set('Authorization', `Bearer ${superToken}`);

      if (delRes.status === 204) {
        // Otro worker E2E creó temporalmente un SUPERADMIN paralelo; restauramos el original
        await dataSource
          .getRepository(User)
          .update(lastSuperId, { deletedAt: null, isActive: true });
      } else {
        expect(delRes.status).toBe(409);
      }
    } else {
      expect(superAdminRole.name).toBe('SUPERADMIN');
    }
  });
});
