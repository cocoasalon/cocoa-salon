import {
  Controller,
  ExecutionContext,
  Get,
  Headers,
  Injectable,
  Param,
  ParseUUIDPipe,
  Req,
  Res,
  StreamableFile,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { OrderReceiptDto } from './dto/order-receipt.dto';
import {
  PaymentReceiptService,
  ReceiptAccessActor,
} from './payment-receipt.service';

@Injectable()
export class OptionalMultiActorReceiptGuard extends AuthGuard([
  'customer-jwt',
  'jwt',
]) {
  handleRequest(err: any, user: any, info: any, context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const hasBearerToken = /^Bearer\s+\S+/i.test(
      String(request?.headers?.authorization ?? ''),
    );

    if (!user && hasBearerToken) {
      const isExpired =
        info?.name === 'TokenExpiredError' ||
        (typeof info?.message === 'string' &&
          info.message.toLowerCase().includes('expired'));

      throw new UnauthorizedException({
        statusCode: 401,
        code: isExpired ? 'TOKEN_EXPIRED' : 'UNAUTHORIZED',
        message: isExpired
          ? 'El token de acceso ha expirado.'
          : 'Acceso no autorizado. Token inválido.',
      });
    }

    if (err || !user) {
      return null;
    }
    return user;
  }
}

@ApiTags('Comprobantes de Pago')
@Controller('orders')
export class PaymentReceiptController {
  constructor(private readonly paymentReceiptService: PaymentReceiptService) {}

  @UseGuards(OptionalMultiActorReceiptGuard)
  @Get(':orderId/receipt')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consultar metadatos del comprobante de pago de una orden',
    description:
      'Devuelve el estado y metadatos seguros del comprobante (OFFICIAL o INTERNAL no fiscal) para cliente dueño, invitado con X-Guest-Access-Token válido o personal administrativo autorizado.',
  })
  @ApiParam({
    name: 'orderId',
    description: 'UUID v4 de la orden E-commerce',
    example: '11111111-1111-4111-8111-111111111111',
  })
  @ApiHeader({
    name: 'X-Guest-Access-Token',
    required: false,
    description:
      'Token de acceso de invitado emitido al crear la orden (obligatorio para órdenes de invitado).',
  })
  @ApiResponse({
    status: 200,
    type: OrderReceiptDto,
    description: 'Metadatos del comprobante',
  })
  @ApiForbiddenResponse({
    description:
      'Acceso denegado por falta de propiedad o token inválido (RECEIPT_ACCESS_FORBIDDEN)',
  })
  @ApiNotFoundResponse({
    description: 'Orden no encontrada o acceso no autorizado (RECEIPT_ACCESS_FORBIDDEN)',
  })
  @ApiConflictResponse({
    description:
      'El pago aún no está aprobado o el comprobante no ha sido emitido (RECEIPT_NOT_AVAILABLE_PAYMENT_UNAPPROVED)',
  })
  async getReceipt(
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Req() req: any,
    @Headers('x-guest-access-token') guestAccessToken?: string,
  ): Promise<OrderReceiptDto> {
    return this.paymentReceiptService.getOrderReceipt(
      orderId,
      this.extractActor(req, guestAccessToken),
    );
  }

  @UseGuards(OptionalMultiActorReceiptGuard)
  @Get(':orderId/receipt/download')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Descargar comprobante de pago de una orden',
    description:
      'Entrega el archivo binario del comprobante desde almacenamiento privado cuando receiptStatus === AVAILABLE, aplicando cabeceras anti-caché y Content-Disposition.',
  })
  @ApiParam({
    name: 'orderId',
    description: 'UUID v4 de la orden E-commerce',
    example: '11111111-1111-4111-8111-111111111111',
  })
  @ApiHeader({
    name: 'X-Guest-Access-Token',
    required: false,
    description:
      'Token de acceso de invitado emitido al crear la orden (obligatorio para órdenes de invitado).',
  })
  @ApiResponse({
    status: 200,
    description:
      'Stream binario del comprobante con Content-Disposition y Cache-Control: private, no-store, no-cache, must-revalidate',
  })
  @ApiForbiddenResponse({
    description: 'Acceso denegado (RECEIPT_ACCESS_FORBIDDEN)',
  })
  @ApiConflictResponse({
    description:
      'Comprobante en estado PENDING/ERROR o pago no aprobado (RECEIPT_NOT_DOWNLOADABLE / RECEIPT_NOT_AVAILABLE_PAYMENT_UNAPPROVED)',
  })
  async downloadReceipt(
    @Param('orderId', new ParseUUIDPipe({ version: '4' })) orderId: string,
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
    @Headers('x-guest-access-token') guestAccessToken?: string,
  ): Promise<StreamableFile> {
    const result = await this.paymentReceiptService.downloadOrderReceipt(
      orderId,
      this.extractActor(req, guestAccessToken),
    );

    if (res && typeof res.setHeader === 'function') {
      res.setHeader('Content-Type', result.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.fileName}"`,
      );
      res.setHeader(
        'Cache-Control',
        'private, no-store, no-cache, must-revalidate',
      );
    }

    return new StreamableFile(result.buffer);
  }

  private extractActor(
    req: any,
    guestAccessToken?: string,
  ): ReceiptAccessActor {
    const user = req?.user;
    if (!user) {
      return {
        userId: null,
        guestAccessToken: guestAccessToken ?? null,
        isAdminOrSupport: false,
      };
    }

    const roles: string[] = Array.isArray(user.roles)
      ? user.roles.map((r: any) =>
          (typeof r === 'string' ? r : r?.name || '').toUpperCase(),
        )
      : [];
    const permissions: string[] = Array.isArray(user.permissions)
      ? user.permissions
      : [];

    const isAdminOrSupport =
      user.type !== 'CUSTOMER' &&
      (roles.some((r) => ['ADMIN', 'SUPERADMIN', 'SOPORTE', 'SUPPORT'].includes(r)) ||
        permissions.includes('orders:read') ||
        permissions.includes('sales:read'));

    return {
      userId: user.id ?? user.sub ?? null,
      guestAccessToken: guestAccessToken ?? null,
      isAdminOrSupport,
      merchantScope: user.merchantScope ?? null,
    };
  }
}
