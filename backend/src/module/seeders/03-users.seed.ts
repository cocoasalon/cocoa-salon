// src/database/seeds/03-users.seed.ts
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../users/entities/user.entity';
import { Role } from '../roles/entities/role.entity';
import {
  deriveUsernameBase,
  isValidUsername,
  normalizeUsername,
} from '../../common/utils/username.util';

interface SeedUser {
  firstName: string;
  lastName: string;
  username: string;
  email: string;
  passwordEnv: string;
  defaultPwd: string;
  roleName: string;
}

const SEED_USERS: SeedUser[] = [
  {
    firstName: 'Admin',
    lastName: 'ERP',
    username: 'admin',
    email: process.env.SEED_ADMIN_EMAIL ?? 'admin@erp.local',
    passwordEnv: process.env.SEED_ADMIN_PASSWORD ?? 'Admin1234!',
    defaultPwd: 'Admin1234!',
    roleName: 'ADMIN',
  },
  {
    firstName: 'Empleado',
    lastName: 'ERP',
    username: 'empleado',
    email: process.env.SEED_EMPLEADO_EMAIL ?? 'empleado@erp.local',
    passwordEnv: process.env.SEED_EMPLEADO_PASSWORD ?? 'Empleado1234!',
    defaultPwd: 'Empleado1234!',
    roleName: 'EMPLEADO',
  },
];

export async function seedUsers(dataSource: DataSource): Promise<void> {
  const userRepo = dataSource.getRepository(User);
  const roleRepo = dataSource.getRepository(Role);

  for (const seed of SEED_USERS) {
    const normalizedEmail = seed.email.trim().toLowerCase();
    const existing = await userRepo
      .createQueryBuilder('user')
      .withDeleted()
      .where('LOWER(user.email) = :email', { email: normalizedEmail })
      .getOne();

    if (existing) {
      console.log(`✓ Usuario ${normalizedEmail} ya existe — omitiendo.`);
      continue;
    }

    const role = await roleRepo.findOne({ where: { name: seed.roleName } });
    if (!role) {
      throw new Error(
        `Rol ${seed.roleName} no encontrado. Ejecuta el seed de roles primero.`,
      );
    }

    const baseUsername = isValidUsername(normalizeUsername(seed.username))
      ? normalizeUsername(seed.username)
      : deriveUsernameBase(normalizedEmail);

    let candidateUsername = baseUsername;
    let suffix = 1;
    while (true) {
      const collision = await userRepo
        .createQueryBuilder('user')
        .withDeleted()
        .where('LOWER(user.username) = :username', {
          username: candidateUsername,
        })
        .getOne();
      if (!collision) break;
      candidateUsername = `${baseUsername.slice(0, 50 - String(suffix).length)}${suffix}`;
      suffix += 1;
    }

    const passwordHash = await bcrypt.hash(seed.passwordEnv, 12);

    await userRepo.save(
      userRepo.create({
        firstName: seed.firstName,
        lastName: seed.lastName,
        username: candidateUsername,
        email: normalizedEmail,
        passwordHash,
        mustChangePassword: false,
        isActive: true,
        roles: [role],
      }),
    );

    console.log(
      `✓ Usuario ${normalizedEmail} (${candidateUsername}) creado con rol ${seed.roleName}.`,
    );
  }
}
