export interface ProductPriceDroppedEvent {
  eventId: string;
  productId: string;
  productName: string;
  oldPrice: number;
  newPrice: number;
  discountPercentage?: number | null;
  occurredAt: Date;
}
