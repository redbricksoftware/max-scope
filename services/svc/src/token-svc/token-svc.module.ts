import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CreditLedgerEntryEntity } from '../entities/index.js';
import { TokenSvcClientService } from './token-svc-client.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([CreditLedgerEntryEntity])],
  providers: [TokenSvcClientService],
  exports: [TokenSvcClientService],
})
export class TokenSvcModule {}
