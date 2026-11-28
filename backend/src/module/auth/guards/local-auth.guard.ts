import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class LocalAuthGuard extends AuthGuard('local') {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest();
    if (req?.body) {
      if (!req.body.username && req.body.email) {
        req.body.username = req.body.email;
      } else if (!req.body.email && req.body.username) {
        req.body.email = req.body.username;
      }
    }
    return super.canActivate(context);
  }
}
