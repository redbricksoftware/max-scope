import { BadRequestException, Injectable } from '@nestjs/common';
import Stripe from 'stripe';
import {
  BillingProviderENUM,
  PlanTierENUM,
  SubscriptionStatusENUM,
  type CreateCheckoutSessionRequestDTO,
  type CreateCheckoutSessionResponseDTO,
  type CreatePortalSessionResponseDTO,
} from '@max-scope/shared-dto';
import { EntitlementSyncService } from './entitlement-sync.service.js';

@Injectable()
export class StripeBillingService {
  private readonly stripe: Stripe | null;

  constructor(private readonly entitlements: EntitlementSyncService) {
    const key = process.env.STRIPE_SECRET_KEY;
    this.stripe = key ? new Stripe(key) : null;
  }

  async createCheckoutSession(
    orgId: string,
    dto: CreateCheckoutSessionRequestDTO,
  ): Promise<CreateCheckoutSessionResponseDTO> {
    if (!this.stripe) {
      throw new BadRequestException('Stripe billing is not configured on this server.');
    }

    let priceId: string | undefined;
    let mode: Stripe.Checkout.SessionCreateParams.Mode = 'subscription';
    const metadata: Record<string, string> = { organizationId: orgId, kind: dto.kind };

    if (dto.kind === 'credit_pack') {
      mode = 'payment';
      priceId =
        dto.creditPack === 'pack_500'
          ? process.env.STRIPE_PRICE_CREDIT_PACK_500
          : process.env.STRIPE_PRICE_CREDIT_PACK_100;
      metadata.credits = dto.creditPack === 'pack_500' ? '500' : '100';
    } else {
      const annual = dto.interval === 'annual';
      if (dto.planTier === PlanTierENUM.CLASSROOM) {
        priceId = annual
          ? process.env.STRIPE_PRICE_CLASSROOM_ANNUAL
          : process.env.STRIPE_PRICE_CLASSROOM_MONTHLY;
        metadata.planTier = PlanTierENUM.CLASSROOM;
      } else {
        priceId = annual
          ? process.env.STRIPE_PRICE_FAMILY_ANNUAL
          : process.env.STRIPE_PRICE_FAMILY_MONTHLY;
        metadata.planTier = PlanTierENUM.FAMILY;
      }
    }

    if (!priceId) {
      throw new BadRequestException('Requested Stripe price ID is not configured.');
    }

    const session = await this.stripe.checkout.sessions.create({
      mode,
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: dto.successUrl,
      cancel_url: dto.cancelUrl,
      client_reference_id: orgId,
      metadata,
    });

    return {
      checkoutUrl: session.url ?? '',
      sessionId: session.id,
    };
  }

  async createPortalSession(customerId: string, returnUrl: string): Promise<CreatePortalSessionResponseDTO> {
    if (!this.stripe) {
      throw new BadRequestException('Stripe billing is not configured on this server.');
    }
    const portal = await this.stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });
    return { portalUrl: portal.url };
  }

  verifyWebhookSignature(rawBody: Buffer, signature: string): Stripe.Event {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!this.stripe || !secret) {
      throw new BadRequestException('Stripe webhook verification is not configured.');
    }
    return this.stripe.webhooks.constructEvent(rawBody, signature, secret);
  }

  async handleStripeEvent(event: Stripe.Event): Promise<{ processed: boolean; duplicate?: boolean }> {
    const claimed = await this.entitlements.claimWebhookEvent(
      `stripe:${event.id}`,
      BillingProviderENUM.STRIPE,
      event.type,
    );
    if (!claimed) return { processed: false, duplicate: true };

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const orgId = session.metadata?.organizationId ?? session.client_reference_id;
      if (orgId && session.metadata?.kind === 'credit_pack') {
        const credits = Number.parseInt(session.metadata.credits ?? '100', 10);
        await this.entitlements.grantCreditPack({
          organizationId: orgId,
          credits: Number.isFinite(credits) ? credits : 100,
          provider: BillingProviderENUM.STRIPE,
          eventId: event.id,
        });
      }
      return { processed: true };
    }

    if (
      event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted'
    ) {
      const sub = event.data.object as Stripe.Subscription;
      const orgId = sub.metadata?.organizationId;
      if (!orgId) return { processed: true };
      const planTier =
        (sub.metadata?.planTier as PlanTierENUM) ?? PlanTierENUM.FAMILY;
      const status =
        event.type === 'customer.subscription.deleted'
          ? SubscriptionStatusENUM.CANCELED
          : sub.status === 'active'
            ? SubscriptionStatusENUM.ACTIVE
            : sub.status === 'trialing'
              ? SubscriptionStatusENUM.TRIALING
              : sub.status === 'past_due'
                ? SubscriptionStatusENUM.PAST_DUE
                : SubscriptionStatusENUM.CANCELED;

      await this.entitlements.applySubscriptionState({
        organizationId: orgId,
        provider: BillingProviderENUM.STRIPE,
        externalSubscriptionId: sub.id,
        planTier,
        status,
        grantRenewalCredits: event.type === 'customer.subscription.created',
        eventId: event.id,
      });
      return { processed: true };
    }

    return { processed: true };
  }
}
