import { Injectable, BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import { PosDomainException } from '../exceptions/pos-domain.exception';

export interface PosCashCalculationResult {
  amountReceived: number;
  change: number;
  amountReceivedCents: number;
  totalCents: number;
  changeCents: number;
}

@Injectable()
export class PosCashCalculationService {
  /**
   * Valida un valor monetario asegurando que sea numérico, finito,
   * no exceda 2 decimales y esté dentro de rangos seguros.
   */
  private validateMoneyValue(
    value: unknown,
    fieldName: string,
    allowZero: boolean = false,
  ): Decimal {
    if (typeof value !== 'number' || !Number.isFinite(value) || Number.isNaN(value)) {
      throw new BadRequestException({
        code: 'INVALID_NUMERIC_VALUE',
        message: `El campo "${fieldName}" debe ser un valor numérico finito válido`,
      });
    }

    const dec = new Decimal(value);

    if (dec.decimalPlaces() > 2) {
      throw new BadRequestException({
        code: 'INVALID_DECIMAL_PRECISION',
        message: `El campo "${fieldName}" no puede tener más de 2 decimales`,
      });
    }

    if (allowZero) {
      if (dec.isNegative()) {
        throw new BadRequestException({
          code: 'INVALID_AMOUNT',
          message: `El campo "${fieldName}" no puede ser negativo`,
        });
      }
    } else {
      if (dec.lessThanOrEqualTo(0)) {
        throw new BadRequestException({
          code: 'INVALID_AMOUNT',
          message: `El campo "${fieldName}" debe ser mayor a 0`,
        });
      }
    }

    const cents = dec.mul(100);
    if (cents.greaterThan(Number.MAX_SAFE_INTEGER)) {
      throw new BadRequestException({
        code: 'AMOUNT_EXCEEDS_LIMIT',
        message: `El campo "${fieldName}" excede el límite máximo representable`,
      });
    }

    return dec;
  }

  /**
   * Realiza el cálculo determinista de pago en efectivo y cambio en centavos enteros.
   *
   * @param total Monto total a cobrar (debe ser mayor a 0 y hasta 2 decimales)
   * @param amountReceived Monto en efectivo entregado por el cliente (debe ser >= total y hasta 2 decimales)
   */
  calculate(total: number, amountReceived: number): PosCashCalculationResult {
    const totalDec = this.validateMoneyValue(total, 'total', false);
    const receivedDec = this.validateMoneyValue(amountReceived, 'amountReceived', false);

    const totalCents = totalDec.mul(100).round().toNumber();
    const receivedCents = receivedDec.mul(100).round().toNumber();

    if (receivedCents < totalCents) {
      throw PosDomainException.insufficientPayment(
        `El monto recibido ($${receivedDec.toFixed(2)}) es inferior al total a cobrar ($${totalDec.toFixed(2)})`,
        totalDec.toNumber(),
        receivedDec.toNumber(),
      );
    }

    const changeCents = receivedCents - totalCents;
    const change = new Decimal(changeCents).div(100).toNumber();
    const finalAmountReceived = new Decimal(receivedCents).div(100).toNumber();

    return {
      amountReceived: finalAmountReceived,
      change,
      amountReceivedCents: receivedCents,
      totalCents,
      changeCents,
    };
  }
}
