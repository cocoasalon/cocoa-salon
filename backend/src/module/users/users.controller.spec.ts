import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { ResponseInterceptor } from '../../common/interceptors/response.interceptor';

describe('UsersController (HTTP & Security Contract)', () => {
  let app: INestApplication;

  const mockUserEntity = {
    id: 'user-uuid-1',
    firstName: 'Ana',
    lastName: 'García',
    email: 'ana.garcia@salon.local',
    username: 'ana.garcia',
    phone: '+503 7000-0001',
    isActive: true,
    isBlocked: false,
    mustChangePassword: true,
    failedLoginAttempts: 0,
    lockedUntil: null,
    passwordHash: '$2b$10$secretHashShouldNeverBeExposed',
    createdAt: new Date('2026-11-28T10:00:00.000Z'),
    updatedAt: new Date('2026-11-28T10:00:00.000Z'),
    roles: [
      {
        id: 'role-uuid-1',
        name: 'EMPLEADO',
        description: 'Colaborador de salón',
      },
    ],
    modulePermissions: ['pos'],
  };

  const mockUsersService = {
    create: jest.fn(),
    findAll: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    assignRoles: jest.fn(),
    getUserModulePermissions: jest.fn(),
    replaceUserModulePermissions: jest.fn(),
    remove: jest.fn(),
    resendInvitation: jest.fn(),
    generateTemporaryPassword: jest.fn(),
    unlockUser: jest.fn(),
    unlockAndResetPassword: jest.fn(),
  };

  let currentAuthUser: any = {
    id: 'admin-uuid-1',
    username: 'admin.local',
    email: 'admin@salon.local',
    rol: 'ADMIN',
    roles: [{ id: 'role-admin', name: 'ADMIN' }],
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: mockUsersService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const req = context.switchToHttp().getRequest();
          req.user = currentAuthUser;
          return true;
        },
      })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(PermissionsGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalInterceptors(new ResponseInterceptor());
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /users', () => {
    it('debe retornar HTTP 201, Cache-Control: no-store y { success: true, data: { status, message, data, temporaryPassword } } sin invitationSent ni passwordHash', async () => {
      mockUsersService.create.mockResolvedValue({
        user: mockUserEntity,
        temporaryPassword: 'Temp#Pass1234567',
      });

      const res = await request(app.getHttpServer())
        .post('/users')
        .send({
          firstName: 'Ana',
          lastName: 'García',
          email: 'ana.garcia@salon.local',
          username: 'ana.garcia',
          roleIds: ['role-uuid-1'],
        })
        .expect(201);

      expect(res.headers['cache-control']).toContain('no-store');
      expect(res.headers['pragma']).toBe('no-cache');

      expect(res.body).toEqual({
        success: true,
        data: {
          status: 'success',
          message: expect.any(String),
          data: expect.objectContaining({
            id: 'user-uuid-1',
            username: 'ana.garcia',
            email: 'ana.garcia@salon.local',
            mustChangePassword: true,
          }),
          temporaryPassword: 'Temp#Pass1234567',
        },
      });

      expect(res.body.data.invitationSent).toBeUndefined();
      expect(res.body.data.deliveryStatus).toBeUndefined();
      expect(res.body.data.data.temporaryPassword).toBeUndefined();
      expect(res.body.data.data.passwordHash).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      expect(JSON.stringify(res.body)).not.toContain('$2b$10$');
    });
  });

  describe('Consultas posteriores y mutaciones nunca exponen temporaryPassword ni passwordHash', () => {
    it('GET /users no debe exponer temporaryPassword ni passwordHash', async () => {
      mockUsersService.findAll.mockResolvedValue({
        data: [mockUserEntity],
        meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
      });

      const res = await request(app.getHttpServer()).get('/users').expect(200);

      expect(res.body.success).toBe(true);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('temporaryPassword');
      expect(serialized).not.toContain('passwordHash');
    });

    it('GET /users/:id no debe exponer temporaryPassword ni passwordHash', async () => {
      mockUsersService.findOne.mockResolvedValue(mockUserEntity);

      const res = await request(app.getHttpServer())
        .get('/users/d3b07384-d113-49cd-a5d6-8c4d5865dec9')
        .expect(200);

      expect(res.body.success).toBe(true);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('temporaryPassword');
      expect(serialized).not.toContain('passwordHash');
    });

    it('GET /users/profile no debe exponer temporaryPassword ni passwordHash', async () => {
      const res = await request(app.getHttpServer())
        .get('/users/profile')
        .expect(200);

      expect(res.body.success).toBe(true);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('temporaryPassword');
      expect(serialized).not.toContain('passwordHash');
    });

    it('PATCH /users/:id no debe exponer temporaryPassword ni passwordHash', async () => {
      mockUsersService.update.mockResolvedValue(mockUserEntity);

      const res = await request(app.getHttpServer())
        .patch('/users/d3b07384-d113-49cd-a5d6-8c4d5865dec9')
        .send({ firstName: 'Ana Editada' })
        .expect(200);

      expect(res.body.success).toBe(true);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('temporaryPassword');
      expect(serialized).not.toContain('passwordHash');
    });

    it('PATCH /users/:id/roles no debe exponer temporaryPassword ni passwordHash', async () => {
      mockUsersService.assignRoles.mockResolvedValue(mockUserEntity);

      const res = await request(app.getHttpServer())
        .patch('/users/d3b07384-d113-49cd-a5d6-8c4d5865dec9/roles')
        .send({ roleIds: ['role-uuid-1'] })
        .expect(200);

      expect(res.body.success).toBe(true);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('temporaryPassword');
      expect(serialized).not.toContain('passwordHash');
    });
  });
});
