import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import Decimal from 'decimal.js';
import { OrderPricingService } from '../../../orders/services/order-pricing.service';
import { validateAndNormalizeSalvadoranPhone } from '../../../orders/utils/salvadoran-phone.validator';
import { Product } from '../../../products/entities/product.entity';
import { ProductStatus } from '../../../products/enums/product-status.enum';
import {
  CuboCreatePaymentDto,
  CuboPaymentItemDto,
  serializeCuboCreatePaymentDto,
} from './dto/cubo-create-payment.dto';

export interface CuboPayloadLineInput {
  name: string;
  quantity: number;
  /** Precio unitario autoritativo resuelto desde BD / OrderPricingService (string o number). */
  unitPrice?: string | number;
  product?: Product;
  imageUrl?: string | null;
}

export interface CuboPayloadContactInput {
  fullName?: string | null;
  email?: string | null;
  phone: string;
}

export interface BuildCuboPaymentPayloadInput {
  orderId: string;
  orderNumber: string;
  attemptId: string;
  currency?: string;
  redirectUri: string;
  contact: CuboPayloadContactInput;
  items: CuboPayloadLineInput[];
  shippingTotal?: string | number;
  globalDiscountTotal?: string | number;
  externalBranchId?: number;
}

const MAX_SAFE_AMOUNT_CENTS = 999_999_999;
const SENSITIVE_QUERY_PARAM_REGEX =
  /(?:^|&)(?:x-amz-[^=]*|signature|token|key|secret|auth|expires)=/i;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return true;
  }
  if (/^10\./.test(host) || /^192\.168\./.test(host)) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
    return true;
  }
  if (/^169\.254\./.test(host)) {
    return true;
  }
  return false;
}

export function sanitizePublicProductImageUrl(
  rawUrl?: string | null,
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('#')) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== 'https:') return undefined;
  if (parsed.username || parsed.password || parsed.hash) return undefined;
  if (isPrivateOrLocalHostname(parsed.hostname)) return undefined;
  if (
    parsed.search &&
    SENSITIVE_QUERY_PARAM_REGEX.test(parsed.search.replace(/^\?/, ''))
  ) {
    return undefined;
  }

  return parsed.toString();
}

@Injectable()
export class CuboPaymentPayloadBuilder {
  constructor(
    @Optional()
    private readonly orderPricingService?: OrderPricingService,
  ) {}

  build(input: BuildCuboPaymentPayloadInput): {
    dto: CuboCreatePaymentDto;
    payload: Record<string, unknown>;
    amountCents: number;
    totalDecimal: string;
    itemsIncluded: boolean;
  } {
    const currency = (input.currency || 'USD').trim().toUpperCase();
    if (currency !== 'USD') {
      throw new BadRequestException({
        code: 'UNSUPPORTED_CUBO_CURRENCY',
        message: 'Cubo Pago solo admite moneda USD en este comercio.',
      });
    }

    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestException({
        code: 'EMPTY_PAYMENT_ITEMS',
        message: 'Se requiere al menos un ítem para construir el pago.',
      });
    }

    const cleanOrderNumber = (input.orderNumber || '').trim();
    if (!cleanOrderNumber) {
      throw new BadRequestException({
        code: 'ORDER_NUMBER_REQUIRED',
        message: 'orderNumber es obligatorio para la descripción del pago.',
      });
    }

    const normalizedPhone = validateAndNormalizeSalvadoranPhone(
      input.contact.phone,
    );

    let itemsSumDec = new Decimal(0);
    const mappedItems: CuboPaymentItemDto[] = [];

    for (const line of input.items) {
      if (!Number.isInteger(line.quantity) || line.quantity < 1) {
        throw new BadRequestException({
          code: 'INVALID_ITEM_QUANTITY',
          message: 'La cantidad de cada ítem debe ser un entero positivo.',
        });
      }

      if (line.product) {
        if (
          line.product.isPublished === false ||
          line.product.isActive === false ||
          (line.product.status && line.product.status !== ProductStatus.ACTIVE)
        ) {
          throw new BadRequestException({
            code: 'UNPUBLISHED_PRODUCT',
            message: 'No se puede cobrar un producto no publicado o inactivo.',
          });
        }
      }

      const resolvedUnitPrice = this.resolveAuthoritativeUnitPrice(line);
      const unitPriceDec = new Decimal(resolvedUnitPrice).toDecimalPlaces(
        2,
        Decimal.ROUND_HALF_UP,
      );
      if (unitPriceDec.lte(0)) {
        throw new BadRequestException({
          code: 'INVALID_ITEM_PRICE',
          message: 'El precio unitario debe ser mayor que cero.',
        });
      }

      const lineTotalDec = unitPriceDec
        .mul(line.quantity)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      itemsSumDec = itemsSumDec.plus(lineTotalDec);

      const safeUrl = sanitizePublicProductImageUrl(line.imageUrl);
      mappedItems.push({
        name: (line.name || line.product?.commercialName || '').trim(),
        price: unitPriceDec.toFixed(2),
        quantity: line.quantity,
        ...(safeUrl ? { url: safeUrl } : {}),
      });
    }

    const shippingDec = new Decimal(
      input.shippingTotal ?? '0.00',
    ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const globalDiscountDec = new Decimal(
      input.globalDiscountTotal ?? '0.00',
    ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (shippingDec.isNegative() || globalDiscountDec.isNegative()) {
      throw new BadRequestException({
        code: 'INVALID_MONETARY_ADJUSTMENT',
        message: 'Los montos de envío o descuento no pueden ser negativos.',
      });
    }

    const totalDec = itemsSumDec
      .minus(globalDiscountDec)
      .plus(shippingDec)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (totalDec.lte(0)) {
      throw new BadRequestException({
        code: 'INVALID_CUBO_TOTAL',
        message: 'El monto total a cobrar en Cubo debe ser mayor a $0.00.',
      });
    }

    // Conversión única del total definitivo a centavos enteros
    const amountCents = totalDec
      .mul(100)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();

    if (
      !Number.isSafeInteger(amountCents) ||
      amountCents < 1 ||
      amountCents > MAX_SAFE_AMOUNT_CENTS
    ) {
      throw new BadRequestException({
        code: 'CUBO_AMOUNT_OUT_OF_RANGE',
        message: 'El monto en centavos está fuera del rango operativo seguro.',
      });
    }

    const itemsSumCents = itemsSumDec
      .mul(100)
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();

    // Coherencia financiera: si envío o descuentos globales alteran el total respecto a sum(items),
    // omitir items para evitar discrepancias de validación en pasarela.
    const itemsIncluded = itemsSumCents === amountCents;

    const dto = plainToInstance(CuboCreatePaymentDto, {
      description: `Pedido COCOA #${cleanOrderNumber}`,
      amount: amountCents,
      redirectUri: input.redirectUri,
      metadata: {
        orderId: input.orderId,
        attemptId: input.attemptId,
      },
      ...(input.contact.fullName?.trim()
        ? { clientName: input.contact.fullName.trim() }
        : {}),
      ...(input.contact.email?.trim()
        ? { clientEmail: input.contact.email.trim().toLowerCase() }
        : {}),
      clientPhone: normalizedPhone,
      ...(itemsIncluded ? { items: mappedItems } : {}),
      ...(input.externalBranchId !== undefined
        ? { branchId: input.externalBranchId }
        : {}),
    });

    return {
      dto,
      payload: serializeCuboCreatePaymentDto(dto),
      amountCents,
      totalDecimal: totalDec.toFixed(2),
      itemsIncluded,
    };
  }

  private resolveAuthoritativeUnitPrice(line: CuboPayloadLineInput): string {
    if (line.product && this.orderPricingService) {
      const calc = this.orderPricingService.calculateItemPrice(
        line.product,
        line.quantity,
      );
      return new Decimal(calc.effectivePrice)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toFixed(2);
    }

    if (line.unitPrice === undefined || line.unitPrice === null) {
      throw new BadRequestException({
        code: 'MISSING_AUTHORITATIVE_PRICE',
        message: 'Falta precio autoritativo del ítem.',
      });
    }

    return new Decimal(line.unitPrice)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toFixed(2);
  }
}
