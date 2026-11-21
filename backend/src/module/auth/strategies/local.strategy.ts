import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../../users/entities/user.entity';
import { AuthService } from '../services/auth.service';
import { normalizeUsername } from '../../../common/utils/username.util';

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly authService: AuthService,
  ) {
    super({
      usernameField: 'username',
      passReqToCallback: true,
    });
  }

  async validate(
    reqOrUsername: any,
    usernameOrPassword: string,
    maybePassword?: string,
  ): Promise<any> {
    let req: any;
    let username: string;
    let password: string;

    if (typeof maybePassword === 'string') {
      // Llamada desde passport con passReqToCallback: true -> (req, username, password)
      req = reqOrUsername;
      username = usernameOrPassword;
      password = maybePassword;
    } else {
      // Llamada directa en tests estilo validate(username, password)
      req = typeof reqOrUsername === 'object' && reqOrUsername !== null && !reqOrUsername.trim ? reqOrUsername : null;
      username = typeof reqOrUsername === 'string' ? reqOrUsername : usernameOrPassword;
      password = typeof reqOrUsername === 'string' ? usernameOrPassword : '';
    }

    const rawUsername = username || req?.body?.username || req?.body?.email;
    const normalizedUsername = normalizeUsername(rawUsername);

    if (
      typeof this.authService.checkLoginRateLimit === 'function' &&
      normalizedUsername
    ) {
      const ip = req?.ip || req?.headers?.['x-forwarded-for'] || 'local';
      this.authService.checkLoginRateLimit(`${ip}:${normalizedUsername}`);
    }

    // Búsqueda por username insensible a mayúsculas: LOWER(user.username) = :username
    // Soporte transitorio de compatibilidad: si contiene '@', permite buscar también por email
    const query = this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.roles', 'roles')
      .addSelect('user.password_hash');

    if (normalizedUsername.includes('@')) {
      query.where(
        'LOWER(user.username) = :username OR LOWER(user.email) = :username',
        { username: normalizedUsername },
      );
    } else {
      query.where('LOWER(user.username) = :username', {
        username: normalizedUsername,
      });
    }

    const user = await query.getOne();

    if (user && password && user.passwordHash) {
      this.authService.checkLockout(user);

      const isPasswordMatching = await bcrypt.compare(
        password,
        user.passwordHash,
      );
      if (isPasswordMatching) {
        const { passwordHash: _, ...result } = user;
        return result;
      }

      await this.authService.handleFailedLogin(user, {
        ip: req?.ip || req?.headers?.['x-forwarded-for'],
        userAgent: req?.headers?.['user-agent'],
        correlationId: req?.headers?.['x-correlation-id'],
      });
    }

    throw new UnauthorizedException('Credenciales inválidas');
  }
}
