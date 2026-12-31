import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  AgeLevelENUM,
  BillingProviderENUM,
  HostedAiTierENUM,
  MediaKindENUM,
  PlanTierENUM,
  SubscriptionStatusENUM,
} from '@max-scope/shared-dto';
import { HostedAiService } from '../src/ai/hosted-ai.service.js';
import { AiModelFactory } from '../src/ai/ai-model.factory.js';
import {
  FREE_TRIAL_CREDITS,
  EntitlementSyncService,
} from '../src/billing/entitlement-sync.service.js';
import {
  MeterHardCapExceededException,
  TokenSvcClientService,
} from '../src/token-svc/token-svc-client.service.js';
import { MediaService, hasValidMagicBytes } from '../src/media/media.service.js';
import { isBlockedIp } from '../src/shared/network/fetch-pinned.js';
import {
  hasOrganizationPredicate,
  installMissingOrgFilterGuard,
} from '../src/shared/db/missing-org-filter.guard.js';
import {
  formatMicroToDecimal,
  parseDecimalToMicro,
  roundDiv,
} from '../src/shared/math/micro-units.js';
import { redactSecrets } from '../src/shared/logger/app-logger.js';

function makeRepo<T extends Record<string, any>>() {
  const rows: T[] = [];
  return {
    rows,
    create: (d: Partial<T>) =>
      ({ id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...d }) as unknown as T,
    save: async (d: T) => {
      const idx = rows.findIndex((r) => r.id === d.id);
      if (idx >= 0) rows[idx] = d;
      else rows.push(d);
      return d;
    },
    findOne: async ({ where }: { where: Partial<T> }) =>
      rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) ?? null,
    find: async ({ where }: { where?: Partial<T> }) =>
      !where
        ? [...rows]
        : rows.filter((r) => Object.entries(where).every(([k, v]) => r[k] === v)),
    softDelete: async () => undefined,
  };
}

describe('Hosted AI, Token Metering, Billing, Media & Security Guards', () => {
  it('enforces exact bigint micro-unit math with zero float drift', () => {
    expect(parseDecimalToMicro('1.5')).toBe(1_500_000n);
    expect(parseDecimalToMicro('0.1') + parseDecimalToMicro('0.2')).toBe(300_000n);
    expect(formatMicroToDecimal(300_000n)).toBe('0.3');
    expect(roundDiv(5n, 2n)).toBe(3n);
  });

  it('provisions 15-credit Free Starter trial idempotently and enforces 429 hard cap', async () => {
    const orgsRepo = makeRepo<any>();
    const subsRepo = makeRepo<any>();
    const webhookRepo = makeRepo<any>();
    const ledgerRepo = makeRepo<any>();

    const org = await orgsRepo.save(
      orgsRepo.create({
        id: 'org-1',
        name: 'Lab',
        planTier: PlanTierENUM.FREE_STARTER,
        storageQuotaBytes: String(250 * 1024 * 1024),
        storageUsedBytes: '0',
        trialGranted: false,
      }),
    );

    const tokenSvc = new TokenSvcClientService(ledgerRepo as any);
    const entitlements = new EntitlementSyncService(
      orgsRepo as any,
      subsRepo as any,
      webhookRepo as any,
      tokenSvc,
    );

    const first = await entitlements.grantOneTimeTrialIfEligible(org.id);
    const second = await entitlements.grantOneTimeTrialIfEligible(org.id);
    expect(first.granted).toBe(true);
    expect(second.granted).toBe(false);
    expect(await tokenSvc.getCreditBalanceMicro(org.id)).toBe(
      BigInt(FREE_TRIAL_CREDITS) * 1_000_000n,
    );

    // Webhook idempotency + subscription upgrade grant.
    expect(await entitlements.claimWebhookEvent('stripe:evt_1', BillingProviderENUM.STRIPE, 'sub')).toBe(true);
    expect(await entitlements.claimWebhookEvent('stripe:evt_1', BillingProviderENUM.STRIPE, 'sub')).toBe(false);

    await entitlements.applySubscriptionState({
      organizationId: org.id,
      provider: BillingProviderENUM.REVENUECAT_APPLE,
      externalSubscriptionId: 'rc:org-1:family',
      planTier: PlanTierENUM.FAMILY,
      status: SubscriptionStatusENUM.ACTIVE,
      grantRenewalCredits: true,
      eventId: 'rc_1',
    });
    expect(orgsRepo.rows[0].planTier).toBe(PlanTierENUM.FAMILY);
    expect(await tokenSvc.getCreditBalanceMicro(org.id)).toBe(265_000_000n);

    // Exhausted org hits 429 METER_HARD_CAP_EXCEEDED.
    await expect(tokenSvc.assertSufficientCredits('empty-org', 1)).rejects.toBeInstanceOf(
      MeterHardCapExceededException,
    );
  });

  it('routes hosted AI with failover, dedup caching, and credit settlement', async () => {
    const ledgerRepo = makeRepo<any>();
    const logsRepo = makeRepo<any>();
    const profilesRepo = makeRepo<any>();
    const tokenSvc = new TokenSvcClientService(ledgerRepo as any);
    await tokenSvc.grantCredits({ organizationId: 'org-ai', credits: 5, reason: 'test' });

    const factory = new AiModelFactory();
    const ai = new HostedAiService(
      factory,
      tokenSvc,
      logsRepo as any,
      profilesRepo as any,
    );

    const exec = vi.fn(async () => ({
      text: JSON.stringify({
        title: 'Salt Crystals',
        identification: 'Halite (NaCl)',
        confidence: 'high',
        summary: 'Sharp cubic crystals visible.',
        coolFacts: ['Salt forms cubes naturally.'],
        lookCloser: ['Check for flat mirror facets.'],
      }),
      inputTokens: 120,
      outputTokens: 80,
    }));
    ai.setExecutorOverride(exec);

    const img = Buffer.from('tiny-fake-jpeg').toString('base64');
    const first = await ai.identifySpecimen('org-ai', undefined, {
      imageBase64: img,
      mimeType: 'image/jpeg',
      ageLevel: AgeLevelENUM.INVESTIGATOR,
      tier: HostedAiTierENUM.FAST,
    });
    const second = await ai.identifySpecimen('org-ai', undefined, {
      imageBase64: img,
      mimeType: 'image/jpeg',
      ageLevel: AgeLevelENUM.INVESTIGATOR,
      tier: HostedAiTierENUM.FAST,
    });

    expect(first.title).toBe('Salt Crystals');
    expect(second.title).toBe('Salt Crystals');
    // Dedup cache prevents double-charging on retry.
    expect(exec).toHaveBeenCalledTimes(1);
    expect(await tokenSvc.getCreditBalanceMicro('org-ai')).toBe(4_000_000n);
  });

  it('validates media magic bytes, MIME allowlist, and storage quotas', async () => {
    expect(hasValidMagicBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(hasValidMagicBytes(new Uint8Array([0x00, 0x00, 0x00, 0x00]), 'image/jpeg')).toBe(false);
    expect(hasValidMagicBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), 'image/png')).toBe(true);

    const mediaRepo = makeRepo<any>();
    const orgsRepo = makeRepo<any>();
    await orgsRepo.save(
      orgsRepo.create({
        id: 'org-m',
        storageQuotaBytes: '1000',
        storageUsedBytes: '0',
      }),
    );
    const s3 = {
      createPresignedPutUrl: vi.fn(async () => 'https://r2.example/put'),
      createPresignedGetUrl: vi.fn(async () => 'https://r2.example/get'),
      deleteObject: vi.fn(async () => undefined),
    };
    const media = new MediaService(mediaRepo as any, orgsRepo as any, s3 as any);

    await expect(
      media.createUploadUrl('org-m', {
        kind: MediaKindENUM.PHOTO,
        mimeType: 'application/x-msdownload',
        sizeBytes: 100,
        sha256: 'abc',
      }),
    ).rejects.toThrow();

    await expect(
      media.createUploadUrl('org-m', {
        kind: MediaKindENUM.PHOTO,
        mimeType: 'image/jpeg',
        sizeBytes: 2000,
        sha256: 'abc',
      }),
    ).rejects.toThrow();

    const upload = await media.createUploadUrl('org-m', {
      kind: MediaKindENUM.PHOTO,
      mimeType: 'image/jpeg',
      sizeBytes: 400,
      sha256: 'abc',
    });
    expect(upload.uploadUrl).toBe('https://r2.example/put');
    await media.completeUpload('org-m', upload.mediaObjectId, { width: 1280, height: 720 });
    expect(orgsRepo.rows[0].storageUsedBytes).toBe('400');
  });

  it('enforces SSRF IP blocking, secret redaction, and dev missing-org-filter guard', async () => {
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
    expect(isBlockedIp('10.0.0.5')).toBe(true);
    expect(isBlockedIp('8.8.8.8')).toBe(false);

    const scrubbed = redactSecrets({
      name: 'ok',
      password: 'secret',
      nested: { apiKey: 'sk-123', accessToken: 'tok' },
    }) as any;
    expect(scrubbed.name).toBe('ok');
    expect(scrubbed.password).toBe('[REDACTED]');
    expect(scrubbed.nested.apiKey).toBe('[REDACTED]');
    expect(scrubbed.nested.accessToken).toBe('[REDACTED]');

    expect(hasOrganizationPredicate('SELECT * FROM specimens WHERE organization_id = $1')).toBe(true);
    expect(hasOrganizationPredicate('SELECT * FROM specimens')).toBe(false);

    const fakeDs = {
      createQueryBuilder: () => ({
        expressionMap: { mainAlias: { metadata: { tableName: 'specimens' } } },
        getSql: () => 'SELECT * FROM specimens',
        getMany: async () => [],
      }),
    } as any;
    const restore = installMissingOrgFilterGuard([fakeDs], 'test');
    await expect(fakeDs.createQueryBuilder().getMany()).rejects.toThrow(/organizationId/);
    restore();
  });
});
