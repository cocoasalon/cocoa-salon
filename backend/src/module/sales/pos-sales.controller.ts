import {
  Controller,
  Post,
  Body,
  Headers,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiHeader,
} from '@nestjs/swagger';
import { PosSalesService } from './sales.service';
import { CreatePosSaleDto } from './dto/create-pos-sale.dto';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { PosSaleResponseDto } from './dto/pos-sale-response.dto';
import { PosCheckoutResponseDto } from './dto/pos-checkout-response.dto';
import { SingleResponse } from '../../common/interfaces/api-response.interface';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import {
  Permissions,
  RequireAnyPermission,
} from '../auth/decorators/permissions.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@ApiTags('Punto de Venta (POS) - Ventas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('pos/sales')
export class PosSalesController {
  constructor(private readonly posSalesService: PosSalesService) {}

  // Endpoint compartido POS / Ventas: accion autorizada por modulo pos o sales
  @Post()
  @RequireAnyPermission('sales:create', 'pos:checkout')
  @ApiOperation({
    summary:
      'Procesar transacción de venta en POS con ticket mixto (productos y servicios), consolidación de ítems, descuentos autorizados y cliente opcional',
  })
  @ApiResponse({
    status: 201,
    description: 'Venta procesada exitosamente con snapshots inmutables y totales calculados',
  })
  @ApiResponse({
    status: 400,
    description: 'Datos de entrada no válidos, malformados o porcentaje de descuento fuera de rango',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado (Token JWT no proporcionado o inválido)',
  })
  @ApiResponse({
    status: 403,
    description: 'Acceso denegado (falta de permiso para crear ventas o aplicar descuentos)',
  })
  @ApiResponse({
    status: 404,
    description: 'Cliente o servicio no encontrado en catálogo',
  })
  @ApiResponse({
    status: 409,
    description: 'Conflicto por stock insuficiente en líneas de productos',
  })
  @ApiResponse({
    status: 422,
    description: 'Entidad no procesable (ej. cliente inactivo o servicio inactivo/descontinuado)',
  })
  async create(
    @Body() dto: CreatePosSaleDto,
    @CurrentUser() user: any,
  ): Promise<SingleResponse<PosSaleResponseDto>> {
    const userId = user?.id ?? user?.userId ?? undefined;
    const permissions: string[] =
      user?.permissions ?? (user?.role === 'ADMIN' ? ['*'] : []);
    const sale = await this.posSalesService.createSale(dto, userId, permissions);
    return { data: sale };
  }

  // Endpoint compartido POS / Ventas: accion autorizada por modulo pos o sales
  @Post('checkout')
  @RequireAnyPermission('sales:create', 'pos:checkout')
  @ApiOperation({
    summary:
      'Orquestar checkout completo en Punto de Venta (POS) con ticket mixto, validación de pago/efectivo, desglose tributario e idempotencia',
    description:
      'Orquesta una venta POS presencial validando ticket mixto, permisos, idempotencia y método de pago (CASH con vuelto exacto, o CARD/TRANSFER sin exigir efectivo). Recalcula y garantiza exactitud de impuestos IVA (13/113) en servidor.',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: false,
    description: 'Clave UUIDv4 para garantizar ejecución atómica e idempotente del checkout',
  })
  @ApiHeader({
    name: 'X-Idempotency-Key',
    required: false,
    description: 'Encabezado alternativo de clave UUIDv4 de idempotencia',
  })
  @ApiResponse({
    status: 201,
    description: 'Checkout procesado exitosamente con cálculo de cambio/vuelto y resumen fiscal',
    type: PosCheckoutResponseDto,
  })
  @ApiResponse({
    status: 400,
    description:
      'VALIDATION_ERROR: Datos de entrada inválidos, malformados, tipo erróneo en amountReceived (ej. booleano/string) o campos prohibidos manipulados',
  })
  @ApiResponse({
    status: 401,
    description: 'No autorizado: Token JWT no proporcionado o inválido',
  })
  @ApiResponse({
    status: 403,
    description:
      'Acceso denegado: Requiere permisos sales:create o pos:checkout, o pos.discounts.apply si aplica descuento',
  })
  @ApiResponse({
    status: 409,
    description: 'Conflicto: Stock insuficiente o colisión de Idempotency-Key en proceso / con payload divergente',
  })
  @ApiResponse({
    status: 422,
    description:
      'INSUFFICIENT_PAYMENT: El monto recibido en efectivo es inferior al total definitivo recalculado en servidor, o cliente/servicio inactivo',
  })
  @ApiResponse({
    status: 500,
    description: 'Error interno del servidor',
  })
  async checkout(
    @Body() dto: PosCheckoutDto,
    @Headers('idempotency-key') idempotencyKeyHeader: string | undefined,
    @Headers('x-idempotency-key') xIdempotencyKeyHeader: string | undefined,
    @CurrentUser() user: any,
  ): Promise<SingleResponse<PosCheckoutResponseDto>> {
    if (
      idempotencyKeyHeader &&
      xIdempotencyKeyHeader &&
      idempotencyKeyHeader.trim() !== xIdempotencyKeyHeader.trim()
    ) {
      throw new BadRequestException({
        code: 'INVALID_IDEMPOTENCY_HEADERS',
        message: 'Los encabezados Idempotency-Key y X-Idempotency-Key no coinciden',
      });
    }

    const rawKey = (idempotencyKeyHeader || xIdempotencyKeyHeader)?.trim();
    if (rawKey) {
      const UUIDV4_REGEX =
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!UUIDV4_REGEX.test(rawKey)) {
        throw new BadRequestException({
          code: 'INVALID_IDEMPOTENCY_KEY',
          message: 'El encabezado Idempotency-Key debe ser un UUID v4 válido',
        });
      }
    }

    const idempotencyKey = rawKey;
    const userId = user?.id ?? user?.userId ?? undefined;
    const userRoles = user?.roles || (user?.rol ? [user.rol] : []);
    const isAdmin = userRoles.some(
      (r: any) => r === 'ADMIN' || r === 'SUPERADMIN' || r?.name === 'ADMIN' || r?.name === 'SUPERADMIN',
    );
    const permissions: string[] =
      user?.permissions?.length ? user.permissions : (isAdmin ? ['*'] : []);
    const checkoutResult = await this.posSalesService.processCheckout(
      dto,
      userId,
      permissions,
      idempotencyKey,
    );
    return { data: checkoutResult };
  }
}
