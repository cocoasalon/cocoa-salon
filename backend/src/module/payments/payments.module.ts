import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { CuboModule } from './providers/cubo/cubo.module';
import { Payment } from './entities/payment.entity';
import { Order } from '../orders/entities/order.entity';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [TypeOrmModule.forFeature([Payment, Order]), AuthModule, CuboModule],
  controllers: [PaymentsController],
  providers: [PaymentsService],
  exports: [PaymentsService, CuboModule],
})
export class PaymentsModule {}
