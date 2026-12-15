import { ApiProperty } from '@nestjs/swagger';
import {
  PaymentReceiptStatus,
  PaymentReceiptType,
} from '../entities/payment-receipt.entity';

export class OrderReceiptDto {
  @ApiProperty({ example: '11111111-1111-4111-8111-111111111111' })
  orderId!: string;

  @ApiProperty({ example: 'A1B2C3D4' })
  orderNumber!: string;

  @ApiProperty({ enum: PaymentReceiptStatus, example: 'AVAILABLE' })
  receiptStatus!: PaymentReceiptStatus;

  @ApiProperty({
    enum: PaymentReceiptType,
    example: 'INTERNAL',
    description:
      'OFFICIAL = ticket oficial del proveedor; INTERNAL = comprobante de pago no fiscal emitido por COCOA',
  })
  receiptType!: PaymentReceiptType;

  @ApiProperty({ example: 'REC-A1B2C3D4-001' })
  receiptNumber!: string;

  @ApiProperty({ example: 'ref_cubo_001', nullable: true })
  referenceId!: string | null;

  @ApiProperty({ example: '50.00' })
  amount!: string;

  @ApiProperty({ example: 'USD' })
  currency!: string;

  @ApiProperty({ example: '2026-12-15T18:00:00.000Z', nullable: true })
  issuedAt!: string | null;

  @ApiProperty({ example: '2026-12-15T18:00:00.000Z', nullable: true })
  processedAt!: string | null;

  @ApiProperty({ example: true })
  downloadAvailable!: boolean;
}
