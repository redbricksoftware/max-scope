import { timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  BillingProviderENUM,
  PermissionENUM,
  PlanTierENUM,
  SubscriptionStatusENUM,
  type CreateCheckoutSessionRequestDTO,
} from '@max-scope/shared-dto';
import { Public, RequirePermissions } from '../auth/decorators/auth.decorators.js';
import { EntitlementSyncService } from './entitlement-sync.service.js';
import { StripeBillingService } from './stripe-billing.service.js';

@Controller('v1')
export class BillingController {
  constructor(
    private readonly entitlements: EntitlementSyncService,
    private readonly stripe: StripeBillingService,
  ) {}

  @RequirePermissions(PermissionENUM.BILLING_READ)
  @Get('organizations/:orgId/billing/summary')
  summary(@Param('orgId') orgId: string) {
    return this.entitlements.getBillingSummary(orgId);
  }

  @RequirePermissions(PermissionENUM.BILLING_MANAGE)
  @Post('organizations/:orgId/billing/trial')
  claimTrial(@Param('orgId') orgId: string) {
    return this.entitlements.grantOneTimeTrialIfEligible(orgId);
  }

  @RequirePermissions(PermissionENUM.BILLING_MANAGE)
  @Post('organizations/:orgId/billing/checkout')
  checkout(
    @Param('orgId') orgId: string,
    @Body() body: CreateCheckoutSessionRequestDTO,
  ) {
    return this.stripe.createCheckoutSession(orgId, body);
  }

  @RequirePermissions(PermissionENUM.BILLING_MANAGE)
  @Post('organizations/:orgId/billing/portal')
  portal(@Body() body: { customerId: string; returnUrl: string }) {
    return this.stripe.createPortalSession(body.customerId, body.returnUrl);
  }

  /**
   * Unauthenticated Stripe webhook ingress (mirrors kineticflux `StripeWebhookController`).
   * Verifies raw-body signature before mutating entitlements.
   */
  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('billing/webhooks/stripe')
  async stripeWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers('stripe-signature') signature?: string,
  ) {
    if (!req.rawBody || !signature) {
      throw new BadRequestException('Missing raw webhook payload or stripe-signature header.');
    }
    const event = this.stripe.verifyWebhookSignature(req.rawBody, signature);
    return this.stripe.handleStripeEvent(event);
  }

  /**
   * RevenueCat webhook ingress normalizing iOS StoreKit 2 + Google Play Billing
   * events into the same entitlement & credit ledger as Stripe.
   */
  @Public()
  @HttpCode(HttpStatus.OK)
  @Post('billing/webhooks/revenuecat')
  async revenueCatWebhook(
    @Headers('authorization') authHeader: string | undefined,
    @Body()
    body: {
      event?: {
        id?: string;
        type?: string;
        app_user_id?: string;
        product_id?: string;
        store?: string;
        expiration_at_ms?: number | null;
      };
    },
  ) {
    const expected = process.env.REVENUECAT_WEBHOOK_AUTH;
    if (!expected) {
      throw new BadRequestException('RevenueCat webhook auth is not configured.');
    }
    const provided = authHeader?.replace(/^Bearer\s+/i, '').trim() ?? '';
    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.from(provided);
    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      throw new UnauthorizedException('Invalid RevenueCat webhook authorization.');
    }

    const ev = body.event;
    if (!ev?.id || !ev.type || !ev.app_user_id) {
      throw new BadRequestException('Invalid RevenueCat webhook payload.');
    }

    const provider =
      ev.store === 'PLAY_STORE'
        ? BillingProviderENUM.REVENUECAT_GOOGLE
        : BillingProviderENUM.REVENUECAT_APPLE;

    const claimed = await this.entitlements.claimWebhookEvent(
      `rc:${ev.id}`,
      provider,
      ev.type,
    );
    if (!claimed) return { processed: false, duplicate: true };

    const orgId = ev.app_user_id;
    const planTier = ev.product_id?.includes('classroom')
      ? PlanTierENUM.CLASSROOM
      : PlanTierENUM.FAMILY;

    if (ev.type === 'NON_RENEWING_PURCHASE') {
      const credits = ev.product_id?.includes('500') ? 500 : 100;
      await this.entitlements.grantCreditPack({
        organizationId: orgId,
        credits,
        provider,
        eventId: ev.id,
      });
      return { processed: true };
    }

    const status =
      ev.type === 'INITIAL_PURCHASE' || ev.type === 'RENEWAL' || ev.type === 'UNCANCELLATION'
        ? SubscriptionStatusENUM.ACTIVE
        : ev.type === 'EXPIRATION'
          ? SubscriptionStatusENUM.EXPIRED
          : SubscriptionStatusENUM.CANCELED;

    await this.entitlements.applySubscriptionState({
      organizationId: orgId,
      provider,
      externalSubscriptionId: `rc:${orgId}:${ev.product_id ?? 'default'}`,
      planTier,
      status,
      currentPeriodEnd: ev.expiration_at_ms ? new Date(ev.expiration_at_ms) : null,
      grantRenewalCredits: ev.type === 'INITIAL_PURCHASE' || ev.type === 'RENEWAL',
      eventId: ev.id,
    });

    return { processed: true };
  }
}
