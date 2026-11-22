import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  Optional,
} from '@nestjs/common';
import { Subscription } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductEventsPublisherService } from '../../products/services/product-events-publisher.service';
import { ProductPriceDroppedEvent } from '../../products/events/product-price-dropped.event';
import { CustomerNotificationsService } from '../services/customer-notifications.service';
import { CustomerFavorite } from '../../customers/entities/customer-favorite.entity';

@Injectable()
export class FavoritePriceDropNotificationListener
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(
    FavoritePriceDropNotificationListener.name,
  );
  private subscription?: Subscription;

  constructor(
    private readonly customerNotificationsService: CustomerNotificationsService,
    @InjectRepository(CustomerFavorite)
    private readonly favoriteRepo: Repository<CustomerFavorite>,
    @Optional()
    private readonly productEventsPublisher?: ProductEventsPublisherService,
  ) {}

  onModuleInit() {
    if (!this.productEventsPublisher) {
      this.logger.warn(
        'ProductEventsPublisherService no inyectado. El listener de rebajas de precio permanecerá inactivo.',
      );
      return;
    }

    this.subscription =
      this.productEventsPublisher.onProductPriceDropped$.subscribe({
        next: (event: ProductPriceDroppedEvent) => {
          this.handleProductPriceDropped(event).catch((err) => {
            this.logger.error(
              `Error no controlado al procesar evento de rebaja de precio ${event.eventId}: ${err.message}`,
              err.stack,
            );
          });
        },
        error: (err) => {
          this.logger.error(
            'Error en la suscripción de eventos de rebaja de precio de producto',
            err,
          );
        },
      });
  }

  onModuleDestroy() {
    this.subscription?.unsubscribe();
  }

  async handleProductPriceDropped(event: ProductPriceDroppedEvent): Promise<void> {
    if (!event || !event.productId) return;

    // Consultamos únicamente los CustomerFavorite activos del productId afectado
    const favorites = await this.favoriteRepo.find({
      select: ['customerId', 'productId'],
      where: { productId: event.productId },
    });

    if (!favorites || favorites.length === 0) {
      this.logger.debug(
        `Sin clientes con favorito para el producto ${event.productId}. No se emiten notificaciones.`,
      );
      return;
    }

    this.logger.log(
      `Despachando notificaciones de rebaja de precio para producto ${event.productId} a ${favorites.length} clientes favoritos.`,
    );

    for (const fav of favorites) {
      try {
        await this.customerNotificationsService.createFavoritePriceDropNotification({
          customerId: fav.customerId,
          productId: event.productId,
          commercialName: event.productName,
          oldPrice: event.oldPrice,
          newPrice: event.newPrice,
          discountPercentage: event.discountPercentage,
          eventId: event.eventId,
          skipFavoriteCheck: false, // Forzar verificación just-in-time
        });
      } catch (err: any) {
        // Manejo aislado de error por destinatario sin exponer PII
        this.logger.error(
          `Error puntual al notificar rebaja de precio a cliente sobre producto ${event.productId}: ${err.message}`,
        );
      }
    }
  }
}
