import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Product } from './entities/product.entity';
import { ProductImage } from './entities/product-image.entity';
import { ProductTag } from './entities/product-tag.entity';
import { ProductVariantConfig } from './entities/product-variant-config.entity';
import { ProductsService } from './products.service';
import { ProductsController } from './products.controller';
import { EcommerceProductsController } from './ecommerce-products.controller';
import { PosProductsController } from './pos-products.controller';
import { PosCartLineValidator } from './validators/pos-cart-line.validator';
import { ProductEventsPublisherService } from './services/product-events-publisher.service';
import { UsersModule } from '../users/users.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      ProductImage,
      ProductTag,
      ProductVariantConfig,
    ]),
    UsersModule,
  ],
  controllers: [
    ProductsController,
    EcommerceProductsController,
    PosProductsController,
  ],
  providers: [ProductsService, PosCartLineValidator, ProductEventsPublisherService],
  exports: [TypeOrmModule, ProductsService, PosCartLineValidator, ProductEventsPublisherService],
})
export class ProductsModule {}
