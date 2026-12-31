import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  BillingProviderENUM,
  PlanTierENUM,
  SubscriptionStatusENUM,
  type BillingSummaryDTO,
} from '@max-scope/shared-dto';
import {
  BillingWebhookEventEntity,
  OrganizationEntity,
  SubscriptionEntity,
} from '../entities/index.js';
import { TokenSvcClientService } from '../token-svc/token-svc-client.service.js';

export const FREE_TRIAL_CREDITS = 15;

export const PLAN_QUOTAS_BYTES: Record<PlanTierENUM, string> = {
  [PlanTierENUM.FREE_STARTER]: String(250 * 1024 * 1024), // 250 MB
  [PlanTierENUM.FAMILY]: String(15 * 1024 * 1024 * 1024), // 15 GB
  [PlanTierENUM.CLASSROOM]: String(100 * 1024 * 1024 * 1024), // 100 GB
  [PlanTierENUM.SCHOOL]: String(500 * 1024 * 1024 * 1024), // 500 GB
};

export const PLAN_MONTHLY_CREDITS: Record<PlanTierENUM, number> = {
  [PlanTierENUM.FREE_STARTER]: 0,
  [PlanTierENUM.FAMILY]: 250,
  [PlanTierENUM.CLASSROOM]: 1500,
  [PlanTierENUM.SCHOOL]: 5000,
};

/**
 * Single source of truth normalizing **Stripe** (Desktop/Web) and **RevenueCat**
 * (iOS StoreKit 2 + Google Play Billing) into org entitlements and `token-svc`
 * credit grants. Purchases on any platform unlock every platform immediately.
 */
@Injectable()
export class EntitlementSyncService {
  constructor(
    @InjectRepository(OrganizationEntity)
    private readonly orgsRepo: Repository<OrganizationEntity>,
    @InjectRepository(SubscriptionEntity)
    private readonly subsRepo: Repository<SubscriptionEntity>,
    @InjectRepository(BillingWebhookEventEntity)
    private readonly webhookEventsRepo: Repository<BillingWebhookEventEntity>,
    private readonly tokenSvc: TokenSvcClientService,
  ) {}

  /**
   * Provisions the one-time **15 hosted AI discovery trial grant** (no credit card,
   * hard-capped via token-svc) idempotently on first verified cloud activation.
   */
  async grantOneTimeTrialIfEligible(organizationId: string): Promise<{ granted: boolean }> {
    const org = await this.orgsRepo.findOne({ where: { id: organizationId } });
    if (!org || org.trialGranted) {
      return { granted: false };
    }
    await this.tokenSvc.grantCredits({
      organizationId,
      credits: FREE_TRIAL_CREDITS,
      reason: 'trial.welcome_grant',
      idempotencyKey: `trial:${organizationId}`,
    });
    org.trialGranted = true;
    await this.orgsRepo.save(org);
    return { granted: true };
  }

  /** Claims a webhook event key atomically; returns `false` if already processed. */
  async claimWebhookEvent(
    eventKey: string,
    provider: BillingProviderENUM,
    eventType: string,
  ): Promise<boolean> {
    const existing = await this.webhookEventsRepo.findOne({ where: { eventKey } });
    if (existing) return false;
    await this.webhookEventsRepo.save(
      this.webhookEventsRepo.create({ eventKey, provider, eventType }),
    );
    return true;
  }

  async applySubscriptionState(input: {
    organizationId: string;
    provider: BillingProviderENUM;
    externalSubscriptionId: string;
    planTier: PlanTierENUM;
    status: SubscriptionStatusENUM;
    currentPeriodEnd?: Date | null;
    grantRenewalCredits?: boolean;
    eventId?: string;
  }): Promise<void> {
    let sub = await this.subsRepo.findOne({
      where: { externalSubscriptionId: input.externalSubscriptionId },
    });
    if (!sub) {
      sub = this.subsRepo.create({
        organizationId: input.organizationId,
        provider: input.provider,
        externalSubscriptionId: input.externalSubscriptionId,
        planTier: input.planTier,
        status: input.status,
        currentPeriodEnd: input.currentPeriodEnd ?? null,
      });
    } else {
      sub.planTier = input.planTier;
      sub.status = input.status;
      sub.currentPeriodEnd = input.currentPeriodEnd ?? sub.currentPeriodEnd;
    }
    await this.subsRepo.save(sub);

    const org = await this.orgsRepo.findOne({ where: { id: input.organizationId } });
    if (!org) return;

    const isActive =
      input.status === SubscriptionStatusENUM.ACTIVE ||
      input.status === SubscriptionStatusENUM.TRIALING;
    const effectiveTier = isActive ? input.planTier : PlanTierENUM.FREE_STARTER;

    org.planTier = effectiveTier;
    org.storageQuotaBytes = PLAN_QUOTAS_BYTES[effectiveTier];
    await this.orgsRepo.save(org);
    await this.tokenSvc.assignPlan(org.id, effectiveTier);

    if (isActive && input.grantRenewalCredits) {
      const monthlyCredits = PLAN_MONTHLY_CREDITS[effectiveTier];
      if (monthlyCredits > 0) {
        await this.tokenSvc.grantCredits({
          organizationId: org.id,
          credits: monthlyCredits,
          reason: `subscription.allowance.${effectiveTier}`,
          idempotencyKey: input.eventId ? `sub-credit:${input.eventId}` : undefined,
        });
      }
    }
  }

  async grantCreditPack(input: {
    organizationId: string;
    credits: number;
    provider: BillingProviderENUM;
    eventId: string;
  }): Promise<void> {
    await this.tokenSvc.grantCredits({
      organizationId: input.organizationId,
      credits: input.credits,
      reason: `billing.credit_pack.${input.provider}`,
      idempotencyKey: `pack:${input.provider}:${input.eventId}`,
    });
  }

  async getBillingSummary(organizationId: string): Promise<BillingSummaryDTO> {
    const [org, sub, balance] = await Promise.all([
      this.orgsRepo.findOne({ where: { id: organizationId } }),
      this.subsRepo.findOne({
        where: { organizationId },
        order: { updatedAt: 'DESC' },
      }),
      this.tokenSvc.getCreditBalanceDisplay(organizationId),
    ]);
    if (!org) {
      throw new Error(`Organization not found: ${organizationId}`);
    }
    return {
      organizationId: org.id,
      planTier: org.planTier as PlanTierENUM,
      billingProvider: (sub?.provider as BillingProviderENUM) ?? BillingProviderENUM.NONE,
      subscriptionStatus: (sub?.status as SubscriptionStatusENUM) ?? null,
      currentPeriodEnd: sub?.currentPeriodEnd ? sub.currentPeriodEnd.toISOString() : null,
      creditBalanceMicro: balance.balanceMicro,
      creditBalanceDisplay: balance.balanceDisplay,
      storageUsedBytes: org.storageUsedBytes,
      storageQuotaBytes: org.storageQuotaBytes,
      trialGranted: org.trialGranted,
    };
  }
}
