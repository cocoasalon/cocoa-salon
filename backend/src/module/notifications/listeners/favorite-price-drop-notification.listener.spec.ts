import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { FavoritePriceDropNotificationListener } from './favorite-price-drop-notification.listener';
import { CustomerNotificationsService } from '../services/customer-notifications.service';
import { CustomerFavorite } from '../../customers/entities/customer-favorite.entity';
import { ProductEventsPublisherService } from '../../products/services/product-events-publisher.service';
import { ProductPriceDroppedEvent } from '../../products/events/product-price-dropped.event';

describe('FavoritePriceDropNotificationListener', () => {
  let listener: FavoritePriceDropNotificationListener;
  let notificationsService: jest.Mocked<CustomerNotificationsService>;
  let favoriteRepo: any;
  let publisher: ProductEventsPublisherService;

  beforeEach(async () => {
    notificationsService = {
      createFavoritePriceDropNotification: jest.fn().mockResolvedValue(null),
    } as any;

    favoriteRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    publisher = new ProductEventsPublisherService();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FavoritePriceDropNotificationListener,
        {
          provide: CustomerNotificationsService,
          useValue: notificationsService,
        },
        {
          provide: getRepositoryToken(CustomerFavorite),
          useValue: favoriteRepo,
        },
        {
          provide: ProductEventsPublisherService,
          useValue: publisher,
        },
      ],
    }).compile();

    listener = module.get<FavoritePriceDropNotificationListener>(
      FavoritePriceDropNotificationListener,
    );
    listener.onModuleInit();
  });

  afterEach(() => {
    listener.onModuleDestroy();
  });

  it('debe notificar únicamente a los clientes que tengan el producto en favoritos', async () => {
    favoriteRepo.find.mockResolvedValue([
      { customerId: 'customer-A', productId: 'prod-1' },
    ]);

    const event: ProductPriceDroppedEvent = {
      eventId: 'evt-drop-1',
      productId: 'prod-1',
      productName: 'Producto Rebajado',
      oldPrice: 100,
      newPrice: 80,
      discountPercentage: 20,
      occurredAt: new Date(),
    };

    publisher.publishProductPriceDropped(event);

    // Esperar microtasks para RxJS
    await new Promise((r) => setTimeout(r, 50));

    expect(favoriteRepo.find).toHaveBeenCalledWith({
      select: ['customerId', 'productId'],
      where: { productId: 'prod-1' },
    });
    expect(notificationsService.createFavoritePriceDropNotification).toHaveBeenCalledTimes(1);
    expect(notificationsService.createFavoritePriceDropNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        customerId: 'customer-A',
        productId: 'prod-1',
        newPrice: 80,
        eventId: 'evt-drop-1',
      }),
    );
  });

  it('no debe emitir notificaciones si ningún cliente tiene el producto en favoritos', async () => {
    favoriteRepo.find.mockResolvedValue([]);

    const event: ProductPriceDroppedEvent = {
      eventId: 'evt-drop-2',
      productId: 'prod-unfavorited',
      productName: 'Sin Favoritos',
      oldPrice: 50,
      newPrice: 40,
      discountPercentage: 20,
      occurredAt: new Date(),
    };

    publisher.publishProductPriceDropped(event);
    await new Promise((r) => setTimeout(r, 50));

    expect(notificationsService.createFavoritePriceDropNotification).not.toHaveBeenCalled();
  });

  it('aísla fallos individuales de clientes para no abortar el despacho a otros', async () => {
    favoriteRepo.find.mockResolvedValue([
      { customerId: 'customer-err', productId: 'prod-multi' },
      { customerId: 'customer-ok', productId: 'prod-multi' },
    ]);

    notificationsService.createFavoritePriceDropNotification
      .mockRejectedValueOnce(new Error('Fallo puntual de conexión'))
      .mockResolvedValueOnce(null);

    const event: ProductPriceDroppedEvent = {
      eventId: 'evt-drop-3',
      productId: 'prod-multi',
      productName: 'Multi Cliente',
      oldPrice: 100,
      newPrice: 70,
      discountPercentage: 30,
      occurredAt: new Date(),
    };

    publisher.publishProductPriceDropped(event);
    await new Promise((r) => setTimeout(r, 50));

    expect(notificationsService.createFavoritePriceDropNotification).toHaveBeenCalledTimes(2);
  });
});
