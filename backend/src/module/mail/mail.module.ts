import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MailService } from './services/mail.service';
import { ErpMailService } from './services/erp-mail.service';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: MailService,
      useClass: ErpMailService,
    },
  ],
  exports: [MailService],
})
export class MailModule {}
