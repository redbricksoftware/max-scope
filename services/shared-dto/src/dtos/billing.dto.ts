import type {
  BillingProviderENUM,
  PlanTierENUM,
  SubscriptionStatusENUM,
} from '../enums/index.js';

export interface BillingSummaryDTO {
  organizationId: string;
  planTier: PlanTierENUM;
  billingProvider: BillingProviderENUM;
  subscriptionStatus: SubscriptionStatusENUM | null;
  currentPeriodEnd: string | null;
  creditBalanceMicro: string;
  creditBalanceDisplay: string;
  storageUsedBytes: string;
  storageQuotaBytes: string;
  trialGranted: boolean;
}

export interface CreateCheckoutSessionRequestDTO {
  kind: 'subscription' | 'credit_pack';
  planTier?: PlanTierENUM.FAMILY | PlanTierENUM.CLASSROOM;
  interval?: 'monthly' | 'annual';
  creditPack?: 'pack_100' | 'pack_500';
  successUrl: string;
  cancelUrl: string;
}

export interface CreateCheckoutSessionResponseDTO {
  checkoutUrl: string;
  sessionId: string;
}

export interface CreatePortalSessionResponseDTO {
  portalUrl: string;
}
