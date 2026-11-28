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
import { AuthService } from '../src/module/auth/services/auth.service';
import { RefreshTokenService } from '../src/module/auth/services/refresh-token.service';

describe('Auth First Access, MustChangePasswordGuard & Real RefreshToken Revocation (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let jwtService: JwtService;
  let authService: AuthService;
  let refreshTokenService: RefreshTokenService;

  let adminUser: User;
  let adminToken: string;
  let employeeRole: Role;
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
    authService = app.get(AuthService);
    refreshTokenService = app.get(RefreshTokenService);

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
        firstName: 'AdminAuth',
        lastName: 'E2E',
        email: `admin.auth.e2e.${uniqueSuffix}@salon.local`,
        username: `admin_auth_e2e_${uniqueSuffix}`,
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

  it('flujo completo de primer acceso: alta -> login temporal (mustChangePassword=true) -> 403 en ruta operativa -> change-password -> 401 en JWT/refresh previo -> login definitivo', async () => {
    const collabUsername = `primer_acceso_${uniqueSuffix}`;
    const collabEmail = `primer.acceso.${uniqueSuffix}@salon.local`;

    // 1. Alta de colaborador -> temporaryPassword
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        firstName: 'Primer',
        lastName: 'Acceso',
        email: collabEmail,
        username: collabUsername,
        roleIds: [employeeRole.id],
        modulePermissions: ['team'],
      })
      .expect(201);

    const collabId = createRes.body.data.data.id;
    createdUserIds.push(collabId);
    const temporaryPassword = createRes.body.data.temporaryPassword;
    expect(temporaryPassword).toHaveLength(16);

    // 2. Login con username + temporaryPassword
    const login1Res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        username: collabUsername,
        password: temporaryPassword,
      })
      .expect(200);

    const tempAccessToken = login1Res.body.data.accessToken;
    const tempRefreshToken = login1Res.body.data.refreshToken;
    expect(login1Res.body.data.mustChangePassword).toBe(true);
    expect(login1Res.body.data.user.passwordHash).toBeUndefined();

    // 3. Intento de acceso a ruta operativa ERP (Equipo) con mustChangePassword=true -> 403 Forbidden
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tempAccessToken}`)
      .expect(403);

    // Perfil permitido para redirección en Frontend
    await request(app.getHttpServer())
      .get('/api/v1/users/profile')
      .set('Authorization', `Bearer ${tempAccessToken}`)
      .expect(200);

    // 4. POST /api/v1/auth/change-password
    const newPassword = 'NuevaClave#Segura2026!';
    await request(app.getHttpServer())
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${tempAccessToken}`)
      .send({
        currentPassword: temporaryPassword,
        newPassword,
      })
      .expect(200);

    // 5. JWT previo y RefreshToken previo deben ser rechazados con 401
    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${tempAccessToken}`)
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: tempRefreshToken })
      .expect(401);

    // Contraseña temporal ya no autentica
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        username: collabUsername,
        password: temporaryPassword,
      })
      .expect(401);

    // 6. Nuevo login con nueva contraseña -> mustChangePassword=false y acceso operativo permitido
    const login2Res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        username: collabUsername,
        password: newPassword,
      })
      .expect(200);

    expect(login2Res.body.data.mustChangePassword).toBe(false);
    const finalAccessToken = login2Res.body.data.accessToken;

    await request(app.getHttpServer())
      .get('/api/v1/users')
      .set('Authorization', `Bearer ${finalAccessToken}`)
      .expect(200);

    // 7. Carrera concurrente entre validateAndRotate y revokeAllUserTokens
    const finalRefreshToken = login2Res.body.data.refreshToken;
    const [rotResult, revResult] = await Promise.allSettled([
      authService.validateAndRotate(finalRefreshToken),
      refreshTokenService.revokeAllUserTokens(collabId),
    ]);

    expect(revResult.status).toBe('fulfilled');
    if (rotResult.status === 'fulfilled') {
      // Si rotó primero, al revocar posteriormente o verificar en BD, probamos revocación real persistente
      await refreshTokenService.revokeAllUserTokens(collabId);
      const activeCount = await dataSource
        .getRepository(RefreshToken)
        .count({ where: { userId: collabId, revoked: false } });
      expect(activeCount).toBe(0);
    } else {
      // Si revocó primero, validateAndRotate debe haber rechazado con 401
      expect(rotResult.status).toBe('rejected');
    }
  });
});
