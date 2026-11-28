import {
  NotFoundException,
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

export class PosDomainException {
  static notFound(message: string): NotFoundException {
    return new NotFoundException({ code: 'NOT_FOUND', message });
  }

  static invalidQuantity(message: string): BadRequestException {
    return new BadRequestException({ code: 'INVALID_QUANTITY', message });
  }

  static insufficientStock(message: string): ConflictException {
    return new ConflictException({ code: 'INSUFFICIENT_STOCK', message });
  }

  static nonSellable(message: string): UnprocessableEntityException {
    return new UnprocessableEntityException({ code: 'NON_SELLABLE', message });
  }

  static invalidDte(message: string): BadRequestException {
    return new BadRequestException({ code: 'INVALID_DTE', message });
  }

  static insufficientPayment(
    message: string,
    total?: number,
    amountReceived?: number,
  ): UnprocessableEntityException {
    const responsePayload: Record<string, any> = {
      code: 'INSUFFICIENT_PAYMENT',
      message,
    };
    if (total !== undefined || amountReceived !== undefined) {
      if (total !== undefined) {
        responsePayload.total = total;
      }
      responsePayload.details = [
        {
          field: 'amountReceived',
          message,
          ...(total !== undefined ? { total } : {}),
          ...(amountReceived !== undefined ? { amountReceived } : {}),
        },
      ];
    }
    return new UnprocessableEntityException(responsePayload);
  }
}
