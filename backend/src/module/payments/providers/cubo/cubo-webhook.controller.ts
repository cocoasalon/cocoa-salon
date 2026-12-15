import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  PayloadTooLargeException,
  Post,
  Req,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CuboWebhookDto } from './dto/cubo-webhook.dto';
import { CuboWebhookAck, CuboWebhookService } from './cubo-webhook.service';

export const CUBO_WEBHOOK_MAX_BYTES = 32 * 1024; // 32 KB

@ApiTags('Pagos Cubo')
@Controller('payments/cubo')
export class CuboWebhookController {
  constructor(private readonly cuboWebhookService: CuboWebhookService) {}

  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @UsePipes(
    new ValidationPipe({
      whitelist: false,
      forbidNonWhitelisted: false,
      transform: true,
    }),
  )
  @ApiOperation({
    summary: 'Recibir y registrar eventos webhook de Cubo Pago',
    description:
      'Endpoint público (sin JWT) para recepción idempotente de eventos SUCCEEDED/REJECTED de Cubo Pago. Requiere terminación TLS/HTTPS en producción y limita el tamaño del cuerpo a 32 KB.',
  })
  @ApiResponse({
    status: 200,
    description: 'Evento registrado de forma duradera o deduplicado',
  })
  @ApiResponse({
    status: 400,
    description: 'Payload de webhook inválido',
  })
  @ApiResponse({
    status: 413,
    description: 'Payload de webhook excede 32 KB',
  })
  @ApiResponse({
    status: 503,
    description: 'Error temporal de persistencia; reintentar',
  })
  async receiveWebhook(
    @Body() payload: CuboWebhookDto,
    @Req() req: any,
  ): Promise<CuboWebhookAck> {
    if (process.env.NODE_ENV === 'production') {
      const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '')
        .split(',')[0]
        .trim()
        .toLowerCase();
      if (req?.secure !== true && forwardedProto !== 'https') {
        throw new ForbiddenException({
          code: 'WEBHOOK_HTTPS_REQUIRED',
          message: 'El webhook requiere transporte HTTPS en producción.',
        });
      }
    }

    const contentLength = Number(req?.headers?.['content-length'] || 0);
    const serializedBytes = Buffer.byteLength(
      JSON.stringify(payload ?? {}),
      'utf8',
    );
    if (
      contentLength > CUBO_WEBHOOK_MAX_BYTES ||
      serializedBytes > CUBO_WEBHOOK_MAX_BYTES
    ) {
      throw new PayloadTooLargeException({
        code: 'WEBHOOK_PAYLOAD_TOO_LARGE',
        message: 'El payload del webhook excede el límite máximo de 32 KB.',
      });
    }

    return this.cuboWebhookService.handleWebhook(payload, req?.headers || {});
  }
}
