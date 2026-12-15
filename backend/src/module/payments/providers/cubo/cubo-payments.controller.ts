import {
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { OptionalCustomerJwtAuthGuard } from '../../../customers/guards/optional-customer-jwt-auth.guard';
import {
  CuboRetryPaymentResponse,
  CuboRetryService,
} from './cubo-retry.service';
import {
  CuboPaymentStatusResponse,
  CuboStatusService,
} from './cubo-status.service';

@ApiTags('Pagos Cubo')
@Controller('payments/cubo')
export class CuboPaymentsController {
  constructor(
    private readonly cuboStatusService: CuboStatusService,
    @Optional()
    private readonly cuboRetryService?: CuboRetryService,
  ) {}

  @UseGuards(OptionalCustomerJwtAuthGuard)
  @Get('status/:orderId')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consultar el estado de pago Cubo de una orden E-commerce',
    description:
      'Devuelve el estado verificado en base de datos para una orden pagada con Cubo. Valida propiedad mediante JWT del cliente registrado o cabecera X-Guest-Access-Token para invitados.',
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
      'Token de acceso de invitado emitido al crear la orden (obligatorio si la orden es de invitado).',
  })
  @ApiResponse({
    status: 200,
    description: 'Estado actual de pago y metadatos de polling',
    schema: {
      example: {
        orderId: '11111111-1111-4111-8111-111111111111',
        orderNumber: 'A1B2C3D4',
        paymentMethod: 'CUBO',
        paymentStatus: 'PENDING',
        uiStatus: 'PENDING',
        attemptId: '22222222-2222-4222-8222-222222222222',
        linkStatus: 'AVAILABLE',
        paymentUrl: 'https://checkout.cubopago.com/pay/tok_demo_001',
        amount: '50.00',
        currency: 'USD',
        expiresAt: null,
        pollIntervalMs: 3000,
        maxPollAttempts: 40,
        receiptStatus: 'AVAILABLE',
        receiptType: 'INTERNAL',
        receiptAvailable: true,
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'La orden no utiliza método de pago CUBO (PAYMENT_NOT_CUBO)',
  })
  @ApiForbiddenResponse({
    description:
      'Acceso denegado por falta de propiedad o token de invitado inválido (PAYMENT_STATUS_FORBIDDEN)',
  })
  @ApiNotFoundResponse({
    description: 'Orden no encontrada o acceso no autorizado (PAYMENT_STATUS_FORBIDDEN)',
  })
  @ApiResponse({
    status: 410,
    description: 'El enlace de pago ha expirado (PAYMENT_LINK_EXPIRED)',
  })
  async getStatus(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: any,
    @Headers('x-guest-access-token') guestAccessToken?: string,
  ): Promise<CuboPaymentStatusResponse> {
    const userId = req?.user?.id ?? req?.user?.sub ?? null;
    return this.cuboStatusService.getOrderPaymentStatus(orderId, {
      userId,
      guestAccessToken,
    });
  }

  @UseGuards(OptionalCustomerJwtAuthGuard)
  @Post('retry/:orderId')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Reintentar pago Cubo generando un nuevo enlace único',
    description:
      'Crea un nuevo PaymentAttempt sobre el mismo Payment si el intento previo fue rechazado/expirado y la reserva sigue vigente. Bloquea (409) si existe un intento ACTIVE o UNCERTAIN.',
  })
  @ApiParam({
    name: 'orderId',
    description: 'UUID v4 de la orden E-commerce',
  })
  @ApiHeader({
    name: 'X-Guest-Access-Token',
    required: false,
    description:
      'Token de acceso de invitado emitido al crear la orden (obligatorio si la orden es de invitado).',
  })
  @ApiResponse({
    status: 201,
    description: 'Nuevo intento creado y enlace único emitido',
  })
  @ApiForbiddenResponse({
    description: 'Acceso denegado por anti-IDOR (PAYMENT_STATUS_FORBIDDEN)',
  })
  @ApiResponse({
    status: 409,
    description:
      'Reintento bloqueado por intento ACTIVE/UNCERTAIN o reserva/plazo expirado (CUBO_RETRY_BLOCKED_ACTIVE_OR_UNCERTAIN)',
  })
  async retryPayment(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: any,
    @Headers('x-guest-access-token') guestAccessToken?: string,
  ): Promise<CuboRetryPaymentResponse> {
    const userId = req?.user?.id ?? req?.user?.sub ?? null;
    return this.cuboRetryService!.retryOrderPayment(orderId, {
      userId,
      guestAccessToken,
    });
  }
}
