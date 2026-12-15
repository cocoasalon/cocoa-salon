import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
  Post,
  Req,
  Res,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CuboLogSanitizer } from './cubo-log-sanitizer';
import { CuboWebhookDto } from './dto/cubo-webhook.dto';
import { CuboWebhookAck, CuboWebhookService } from './cubo-webhook.service';

export const CUBO_WEBHOOK_MAX_BYTES = 32 * 1024; // 32 KB
export const CUBO_WEBHOOK_RATE_LIMIT_MAX = 60;
export const CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS = 60_000;

@ApiTags('Pagos Cubo')
@Controller('payments/cubo')
export class CuboWebhookController {
  private readonly rateHits = new Map<string, number[]>();

  constructor(private readonly cuboWebhookService: CuboWebhookService) {}

  resetRateLimit(): void {
    this.rateHits.clear();
  }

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
    status: 429,
    description: 'Límite de tasa excedido; incluye cabecera Retry-After',
  })
  @ApiResponse({
    status: 503,
    description: 'Error temporal de persistencia; reintentar',
  })
  async receiveWebhook(
    @Body() payload: CuboWebhookDto,
    @Req() req: any,
    @Res({ passthrough: true }) res?: any,
  ): Promise<CuboWebhookAck> {
    this.enforceWebhookRateLimit(req, res);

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

  private enforceWebhookRateLimit(req: any, res?: any): void {
    const rawMax = Number(process.env.CUBO_WEBHOOK_RATE_LIMIT_MAX);
    const maxRequests =
      Number.isInteger(rawMax) && rawMax > 0
        ? rawMax
        : CUBO_WEBHOOK_RATE_LIMIT_MAX;
    const rawWindow = Number(process.env.CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS);
    const windowMs =
      Number.isInteger(rawWindow) && rawWindow > 0
        ? rawWindow
        : CUBO_WEBHOOK_RATE_LIMIT_WINDOW_MS;

    const forwarded = String(req?.headers?.['x-forwarded-for'] || '')
      .split(',')[0]
      .trim();
    const clientKey = forwarded || req?.ip || 'cubo-webhook-default';
    const now = Date.now();
    const cutoff = now - windowMs;

    const timestamps = (this.rateHits.get(clientKey) || []).filter(
      (ts) => ts > cutoff,
    );

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0] || now;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000),
      );
      if (res && typeof res.setHeader === 'function') {
        res.setHeader('Retry-After', String(retryAfterSeconds));
      }
      this.rateHits.set(clientKey, timestamps);
      throw new HttpException(
        {
          ...CuboLogSanitizer.buildSafeHttpErrorPayload(
            'WEBHOOK_RATE_LIMIT_EXCEEDED',
            'Límite de solicitudes de webhook excedido; reintentar después del intervalo indicado.',
          ),
          retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    timestamps.push(now);
    this.rateHits.set(clientKey, timestamps);
  }
}
