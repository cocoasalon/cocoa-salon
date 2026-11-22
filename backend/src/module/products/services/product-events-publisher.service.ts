import { Injectable, Logger } from '@nestjs/common';
import { Subject, Observable } from 'rxjs';
import { ProductPriceDroppedEvent } from '../events/product-price-dropped.event';

@Injectable()
export class ProductEventsPublisherService {
  private readonly logger = new Logger(ProductEventsPublisherService.name);
  private readonly priceDroppedSubject = new Subject<ProductPriceDroppedEvent>();
  private readonly processedEventIds = new Set<string>();

  get onProductPriceDropped$(): Observable<ProductPriceDroppedEvent> {
    return this.priceDroppedSubject.asObservable();
  }

  publishProductPriceDropped(event: ProductPriceDroppedEvent): boolean {
    if (!event || !event.eventId || !event.productId) {
      this.logger.warn('Intento de publicar ProductPriceDroppedEvent inválido');
      return false;
    }

    if (this.processedEventIds.has(event.eventId)) {
      this.logger.debug(
        `Evento PRODUCT_PRICE_DROPPED omitido por duplicidad eventId=${event.eventId}`,
      );
      return false;
    }

    this.processedEventIds.add(event.eventId);
    if (this.processedEventIds.size > 5000) {
      const firstItem = this.processedEventIds.values().next().value;
      if (firstItem) {
        this.processedEventIds.delete(firstItem);
      }
    }

    this.logger.log(
      `[PRODUCT_PRICE_DROPPED] Evento publicado. eventId=${event.eventId} productId=${event.productId} oldPrice=${event.oldPrice} newPrice=${event.newPrice}`,
    );

    this.priceDroppedSubject.next(event);
    return true;
  }
}
