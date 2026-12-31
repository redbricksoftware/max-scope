import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  BillingCustomerEntity,
  BillingWebhookEventEntity,
  OrganizationEntity,
  SubscriptionEntity,
} from '../entities/index.js';
import { TokenSvcModule } from '../token-svc/token-svc.module.js';
import { BillingController } from './billing.controller.js';
import { EntitlementSyncService } from './entitlement-sync.service.js';
import { StripeBillingService } from './stripe-billing.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      OrganizationEntity,
      SubscriptionEntity,
      BillingCustomerEntity,
      BillingWebhookEventEntity,
    ]),
    TokenSvcModule,
  ],
  controllers: [BillingController],
  providers: [EntitlementSyncService, StripeBillingService],
  exports: [EntitlementSyncService, StripeBillingService],
})
export class BillingModule {}
