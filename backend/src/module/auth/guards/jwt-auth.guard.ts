import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  handleRequest(
    err: any,
    user: any,
    info: any,
    context?: ExecutionContext,
  ) {
    if (err || !user) {
      throw (
        err ||
        new UnauthorizedException({
          statusCode: 401,
          message: 'Acceso no autorizado. Token inválido o inexistente.',
          error: 'Unauthorized',
        })
      );
    }

    if (user.mustChangePassword && context) {
      const request = context.switchToHttp().getRequest();
      const url: string = request?.url || request?.originalUrl || '';
      if (
        !url.includes('/auth/change-password') &&
        !url.includes('/auth/logout') &&
        !url.includes('/users/profile')
      ) {
        throw new ForbiddenException(
          'Debe cambiar su contraseña antes de realizar cualquier otra operación en la plataforma',
        );
      }
    }

    return user;
  }
}
