import {
  Controller,
  Patch,
  Param,
  Body,
  Req,
  UseGuards,
  Get,
  Post,
  Query,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiHeader,
  ApiBearerAuth,
  ApiResponse,
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
  ApiForbiddenResponse,
} from '@nestjs/swagger';
import { OrdersService } from './orders.service';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { FindAdminOrdersQueryDto } from './dto/find-admin-orders-query.dto';
import { OrderOutboxService } from './services/order-outbox.service';
import { OrderErrorResponseDto } from './dto/order-error-response.dto';

@ApiTags('admin-orders')
@Controller('admin/orders')
export class AdminOrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    @Optional()
    private readonly outboxService?: OrderOutboxService,
  ) {}

  @Get()
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Listar ventas para el panel administrativo' })
  findAll(@Query() query: FindAdminOrdersQueryDto) {
    return this.ordersService.findAllForAdmin(query);
  }

  @Get('unified-sales')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Consulta unificada de ventas Ecommerce + POS (FE-08)',
    description:
      'Lista ventas de E-commerce y POS aplicando channel, deliveryType, search y status antes de paginar, normalizando POS completadas como Entregado y entrega No aplica.',
  })
  findAllUnifiedSales(@Query() query: FindAdminOrdersQueryDto) {
    return this.ordersService.findAllUnifiedSales(query);
  }

  @Get('unified-sales/:channel/:id')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Detalle unificado de venta Ecommerce o POS (FE-08)',
  })
  findOneUnifiedSale(
    @Param('channel') channel: 'ECOMMERCE' | 'POS',
    @Param('id') id: string,
    @Req() req?: any,
  ) {
    return this.ordersService.findOneUnifiedSale(channel, id, req?.user);
  }

  @Get('outbox/failed')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Listar eventos outbox fallidos para supervisión administrativa',
  })
  getFailedOutboxEvents(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    const pageNum = page ? parseInt(page, 10) : 1;
    const limitNum = limit ? parseInt(limit, 10) : 20;
    return (
      this.outboxService?.getFailedEvents(pageNum, limitNum) ?? {
        items: [],
        total: 0,
        page: pageNum,
        limit: limitNum,
      }
    );
  }

  @Post('outbox/:id/replay')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Reenviar manualmente un evento outbox fallido' })
  replayOutboxEvent(@Param('id') id: string) {
    if (!this.outboxService) {
      throw new NotFoundException({
        code: 'OUTBOX_SERVICE_UNAVAILABLE',
        message: 'Servicio de outbox no disponible',
      });
    }
    return this.outboxService.replayFailedEvent(id);
  }

  @Post('outbox/replay-failed')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Reenviar todos los eventos outbox fallidos en lote',
  })
  replayAllFailedOutboxEvents() {
    if (!this.outboxService) {
      return { replayedCount: 0, succeeded: 0, failed: 0 };
    }
    return this.outboxService.replayAllFailedEvents();
  }

  @Get(':orderNumber')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Obtener el detalle de una venta' })
  findOne(@Param('orderNumber') orderNumber: string, @Req() req?: any) {
    return this.ordersService.findOneForAdmin(orderNumber, req?.user);
  }

  @Get(':identifier/audit-history')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:read')
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Consultar historial de auditoría detallado de una orden (Panel Administrativo)',
    description:
      'Obtiene el registro inmutable de auditoría por orderNumber, ID o correlationId, vinculando pagos y movimientos de stock con enmascaramiento de datos sensibles.',
  })
  getAuditHistory(@Param('identifier') identifier: string, @Req() req: any) {
    return this.ordersService.getAuditHistory(identifier, req?.user);
  }

  @Patch(':orderNumber/status')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Actualizar estado de una orden desde el panel administrativo',
    description:
      'Actualiza atómicamente el estado de una orden según la máquina de estados canónica. Si la transición es válida y efectiva, emite de forma desacoplada el evento de dominio order.status_changed para notificar al cliente. La solicitud es idempotente (mismo estado resulta en No-Op).',
  })
  @ApiResponse({
    status: 200,
    description: 'Estado de la orden actualizado exitosamente.',
  })
  @ApiBadRequestResponse({
    type: OrderErrorResponseDto,
    description:
      'Transición de estado inválida para el método de entrega de la orden.',
  })
  @ApiNotFoundResponse({
    type: OrderErrorResponseDto,
    description: 'El pedido solicitado no existe (code: ORDER_NOT_FOUND).',
  })
  @ApiUnauthorizedResponse({
    description:
      'Token de autenticación administrativo no provisto o inválido.',
  })
  @ApiForbiddenResponse({
    type: OrderErrorResponseDto,
    description:
      'El usuario no cuenta con el permiso administrativo orders:update o sucursal incompatible.',
  })
  @ApiResponse({
    status: 409,
    type: OrderErrorResponseDto,
    description:
      'Conflicto al intentar modificar una orden en estado terminal (ORDER_STATUS_NOT_MODIFIABLE o CANNOT_CANCEL_TERMINAL_ORDER).',
  })
  async updateStatus(
    @Param('orderNumber') orderNumber: string,
    @Body() updateOrderStatusDto: UpdateOrderStatusDto,
    @Req() req: any,
  ) {
    const orderResult = await this.ordersService.updateStatusByOrderNumber(
      orderNumber,
      updateOrderStatusDto,
      req.user,
    );

    // Desinfectar respuesta HTTP: No exponer internals del evento de dominio en la API
    if (orderResult && 'domainEvent' in orderResult) {
      delete (orderResult as any).domainEvent;
    }

    return orderResult;
  }

  @Patch(':orderNumber/complete-pickup')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Completar retiro en tienda y consumir reservas (BE-FIX-INV-04)',
    description:
      'Transiciona la orden de READY_FOR_PICKUP a DELIVERED consumiendo atómicamente las reservas de inventario a CONSUMED con deducción física de stock y registro en Kardex de forma estrictamente idempotente.',
  })
  @ApiResponse({
    status: 200,
    description: 'Retiro en tienda completado y reservas consumidas exitosamente.',
  })
  @ApiBadRequestResponse({
    description: 'El pedido no se encuentra en estado READY_FOR_PICKUP.',
  })
  @ApiNotFoundResponse({
    description: 'El pedido solicitado no existe (code: ORDER_NOT_FOUND).',
  })
  async completePickup(
    @Param('orderNumber') orderNumber: string,
    @Req() req: any,
  ) {
    const changedById = req.user?.id;
    return this.ordersService.completeStorePickupOrder(orderNumber, {
      changedById,
      actor: req.user,
    });
  }

  @Post(':orderNumber/confirm-store-payment')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Confirmar atómicamente pago presencial PAY_AT_STORE desde ERP (BE-01)',
    description:
      'Aprueba un pago PAY_AT_STORE pendiente validando sucursal del actor, reservas activas sin expirar, consumo único de stock, métricas de cliente y outbox. Bloqueado estrictamente para pagos CUBO.',
  })
  @ApiResponse({
    status: 200,
    description: 'Pago presencial confirmado y reservas consumidas (o idempotente si ya aprobado).',
  })
  @ApiForbiddenResponse({
    type: OrderErrorResponseDto,
    description:
      'Sucursal incompatible (FORBIDDEN_BRANCH_MISMATCH) o intento de aprobación manual sobre CUBO (CUBO_MANUAL_APPROVAL_FORBIDDEN).',
  })
  @ApiResponse({
    status: 409,
    type: OrderErrorResponseDto,
    description: 'Reservas expiradas o ausentes (RESERVATION_EXPIRED_OR_MISSING).',
  })
  confirmStorePayment(
    @Param('orderNumber') orderNumber: string,
    @Body()
    body: { paymentReference?: string; markDelivered?: boolean; notes?: string } = {},
    @Req() req?: any,
  ) {
    return this.ordersService.confirmStorePayment(orderNumber, req?.user, body);
  }

  @Patch(':orderNumber/cancel-pickup')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('orders:update')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Cancelar retiro en tienda y liberar reservas (BE-FIX-INV-05)',
    description:
      'Transiciona la orden a CANCELLED exigiendo motivo (notes), validando permisos/sucursal y restricciones financieras Cubo, liberando atómicamente las reservas activas a RELEASED.',
  })
  @ApiResponse({
    status: 200,
    description: 'Pedido de retiro cancelado y reservas liberadas exitosamente.',
  })
  @ApiBadRequestResponse({
    description: 'Transición de estado no permitida o motivo (notes) faltante.',
  })
  @ApiNotFoundResponse({
    description: 'El pedido solicitado no existe (code: ORDER_NOT_FOUND).',
  })
  async cancelPickup(
    @Param('orderNumber') orderNumber: string,
    @Body() body: { notes?: string } = {},
    @Req() req?: any,
  ) {
    return this.ordersService.cancelStorePickupOrder(orderNumber, {
      changedById: req?.user?.id,
      actor: req?.user,
      notes: body?.notes,
    });
  }
}
