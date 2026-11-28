import { DataSource } from 'typeorm';
import { dataSourceOptions } from '../src/database/data-source';
import { AddUniqueUsernameToUsers1795300000003 } from '../src/database/migrations/1795300000003-AddUniqueUsernameToUsers';
import { seedUsers } from '../src/module/seeders/03-users.seed';
import { User } from '../src/module/users/entities/user.entity';
import { UsersService } from '../src/module/users/users.service';
import { Role } from '../src/module/roles/entities/role.entity';
import { PasswordResetToken } from '../src/module/users/entities/password-reset-token.entity';
import { UserModulePermission } from '../src/module/users/entities/user-module-permission.entity';
import { RefreshToken } from '../src/module/users/entities/refresh-token.entity';
import { RefreshTokenService } from '../src/module/auth/services/refresh-token.service';

describe('Users Schema, Migrations, Seeders & Concurrency (e2e)', () => {
  let dataSource: DataSource;
  let usersService: UsersService;
  const createdUserIds: string[] = [];
  const uniqueSuffix = Date.now();

  beforeAll(async () => {
    dataSource = new DataSource(dataSourceOptions);
    await dataSource.initialize();

    usersService = new UsersService(
      dataSource.getRepository(User),
      dataSource.getRepository(Role),
      dataSource.getRepository(PasswordResetToken),
      dataSource.getRepository(UserModulePermission),
      dataSource,
      new RefreshTokenService(dataSource.getRepository(RefreshToken)),
    );
  }, 30000);

  afterAll(async () => {
    if (dataSource?.isInitialized && createdUserIds.length > 0) {
      await dataSource.query(
        'DELETE FROM "refresh_tokens" WHERE "user_id" = ANY($1)',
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
        'DELETE FROM "users" WHERE "id" = ANY($1)',
        [createdUserIds],
      );
    }
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  it('verifica columnas, índices únicos y constraints en PostgreSQL para users, user_roles, user_module_permissions y refresh_tokens', async () => {
    const userCols = await dataSource.query(
      `SELECT column_name, data_type, character_maximum_length, is_nullable
       FROM information_schema.columns WHERE table_name = 'users'`,
    );
    const usernameCol = userCols.find((c: any) => c.column_name === 'username');
    expect(usernameCol).toBeDefined();
    expect(usernameCol.character_maximum_length).toBe(50);
    expect(usernameCol.is_nullable).toBe('NO');

    const userIndexes = await dataSource.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'users'`,
    );
    expect(
      userIndexes.some(
        (i: any) =>
          i.indexname === 'UQ_users_username_lower' &&
          i.indexdef.toLowerCase().includes('lower((username)::text)'),
      ),
    ).toBe(true);

    const umpConstraints = await dataSource.query(
      `SELECT conname FROM pg_constraint WHERE conrelid = 'user_module_permissions'::regclass`,
    );
    const umpNames = umpConstraints.map((c: any) => c.conname);
    expect(umpNames).toContain('UQ_user_module_permissions_user_module');
    expect(umpNames).toContain('CHK_user_module_permissions_module_code');
    expect(umpNames).toContain('FK_user_module_permissions_user_id');
  });

  it('seedUsers es estrictamente idempotente y no altera password_hash existente', async () => {
    const adminBefore = await dataSource
      .getRepository(User)
      .createQueryBuilder('u')
      .addSelect('u.password_hash')
      .where('LOWER(u.email) = :email', {
        email: (process.env.SEED_ADMIN_EMAIL ?? 'admin@erp.local')
          .trim()
          .toLowerCase(),
      })
      .getOne();

    await seedUsers(dataSource);
    await seedUsers(dataSource);

    if (adminBefore) {
      const adminAfter = await dataSource
        .getRepository(User)
        .createQueryBuilder('u')
        .addSelect('u.password_hash')
        .where('u.id = :id', { id: adminBefore.id })
        .getOneOrFail();
      expect(adminAfter.passwordHash).toBe(adminBefore.passwordHash);
      expect(adminAfter.username).toBeTruthy();
    }
  });

  it('ciclo reversible down -> up de AddUniqueUsernameToUsers1795300000003 en QueryRunner aislado sin mutar datos', async () => {
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    try {
      const migration = new AddUniqueUsernameToUsers1795300000003();
      await migration.down(queryRunner);
      await migration.up(queryRunner);

      const nullUsernames = await queryRunner.query(
        'SELECT COUNT(*) AS cnt FROM "users" WHERE "username" IS NULL',
      );
      expect(Number(nullUsernames[0].cnt)).toBe(0);
    } finally {
      await queryRunner.rollbackTransaction();
      await queryRunner.release();
    }
  }, 15000);

  it('concurrencia PostgreSQL en alta y edición con colisión case-insensitive y modulePermissions', async () => {
    const role = await dataSource
      .getRepository(Role)
      .findOneOrFail({ where: { name: 'EMPLEADO' } });

    const sharedUsername = `schema_conc_${uniqueSuffix}`;
    const [c1, c2] = await Promise.allSettled([
      usersService.create({
        firstName: 'Conc',
        lastName: 'One',
        email: `sc1.${uniqueSuffix}@salon.local`,
        username: sharedUsername.toUpperCase(),
        roleIds: [role.id],
      }),
      usersService.create({
        firstName: 'Conc',
        lastName: 'Two',
        email: `sc2.${uniqueSuffix}@salon.local`,
        username: sharedUsername.toLowerCase(),
        roleIds: [role.id],
      }),
    ]);

    const fulfilled = [c1, c2].filter((r) => r.status === 'fulfilled');
    const rejected = [c1, c2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const createdId = (fulfilled[0] as PromiseFulfilledResult<any>).value.user.id;
    createdUserIds.push(createdId);

    const [m1, m2] = await Promise.all([
      usersService.replaceUserModulePermissions(createdId, {
        modulePermissions: ['pos', 'sales'],
      }),
      usersService.replaceUserModulePermissions(createdId, {
        modulePermissions: ['pos', 'inventory'],
      }),
    ]);
    expect(m1.assignedModules.length).toBeGreaterThan(0);
    expect(m2.assignedModules.length).toBeGreaterThan(0);
  });
});
