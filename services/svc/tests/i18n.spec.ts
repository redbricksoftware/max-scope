import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  AgeLevelENUM,
  STARTER_QUESTS_V2,
  SupportedLocaleENUM,
  getLocalizedStarterQuestsV2,
} from '@max-scope/shared-dto';
import { AiModelFactory } from '../src/ai/ai-model.factory.js';
import { buildHostedSystemPrompt } from '../src/ai/hosted-ai.prompts.js';
import { HostedAiService } from '../src/ai/hosted-ai.service.js';
import { QuestsService } from '../src/quests/quests.service.js';
import { DomainEventEmitter } from '../src/shared/events/domain-event-emitter.js';

function makeRepo<T extends Record<string, any>>() {
  const rows: T[] = [];
  return {
    rows,
    create: (d: Partial<T>) =>
      ({
        id: randomUUID(),
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        ...d,
      }) as unknown as T,
    save: async (d: T) => {
      (d as Record<string, any>).updatedAt = new Date();
      const idx = rows.findIndex((r) => r.id === d.id);
      if (idx >= 0) rows[idx] = d;
      else rows.push(d);
      return d;
    },
    findOne: async ({ where }: { where: Partial<T> }) =>
      rows.find(
        (r) =>
          !r.deletedAt &&
          Object.entries(where).every(([k, v]) => r[k] === v),
      ) ?? null,
    find: async ({ where }: { where?: Partial<T> }) =>
      rows.filter(
        (r) =>
          !r.deletedAt &&
          (!where || Object.entries(where).every(([k, v]) => r[k] === v)),
      ),
    softDelete: async () => undefined,
  };
}

describe('svc i18n', () => {
  it('appends target-language guidance while preserving English JSON keys and confidence enum', () => {
    const enPrompt = buildHostedSystemPrompt(AgeLevelENUM.INVESTIGATOR, 'en');
    expect(enPrompt).not.toContain('Response language:');

    const esPrompt = buildHostedSystemPrompt(AgeLevelENUM.EXPLORER, 'es-ES');
    expect(esPrompt).toContain('Spanish (Español)');
    expect(esPrompt).toContain('Keep ALL JSON property keys strictly in English');
    expect(esPrompt).toContain('"high", "medium", or "low"');

    const arPrompt = buildHostedSystemPrompt(AgeLevelENUM.SCIENTIST, 'ar');
    expect(arPrompt).toContain('Arabic (العربية)');

    const zhPrompt = buildHostedSystemPrompt(AgeLevelENUM.INVESTIGATOR, 'zh-CN');
    expect(zhPrompt).toContain('Chinese (Simplified) (中文)');
  });

  it('scopes identify dedup cache by locale and forwards locale to all AI methods', async () => {
    const tokenSvc = {
      assertSufficientCredits: vi.fn(async () => undefined),
      recordUsage: vi.fn(async () => 100_000n),
      getCreditBalanceDisplay: vi.fn(async () => ({
        balanceMicro: '1000000',
        balanceDisplay: '1.0',
      })),
    };
    const logsRepo = makeRepo<any>();
    const profilesRepo = makeRepo<any>();
    const svc = new HostedAiService(
      new AiModelFactory(),
      tokenSvc as any,
      logsRepo as any,
      profilesRepo as any,
    );

    const seenSystems: string[] = [];
    svc.setExecutorOverride(async (_candidate, params) => {
      seenSystems.push(params.system);
      return {
        text: JSON.stringify({
          title: 'Specimen',
          identification: 'Salt',
          confidence: 'high',
          summary: 'Crystal',
          coolFacts: [],
          lookCloser: [],
          matches: true,
          feedback: 'Nice!',
          steps: [{ prompt: 'Find salt', hint: 'Use dark paper' }],
        }),
        inputTokens: 10,
        outputTokens: 20,
      };
    });

    const imageBase64 = Buffer.from('fake-image-bytes').toString('base64');

    await svc.identifySpecimen('org-1', undefined, {
      imageBase64,
      ageLevel: AgeLevelENUM.EXPLORER,
      locale: 'es',
    });
    // Repeat same locale -> cache hit (executor not called again).
    await svc.identifySpecimen('org-1', undefined, {
      imageBase64,
      ageLevel: AgeLevelENUM.EXPLORER,
      locale: 'es-MX',
    });
    // Same image + different locale -> fresh call (no cross-language cache leak).
    await svc.identifySpecimen('org-1', undefined, {
      imageBase64,
      ageLevel: AgeLevelENUM.EXPLORER,
      locale: 'fr',
    });

    expect(seenSystems).toHaveLength(2);
    expect(seenSystems[0]).toContain('Spanish (Español)');
    expect(seenSystems[1]).toContain('French (Français)');

    await svc.followUpChat('org-1', undefined, {
      specimenTitle: 'Sel',
      analysisSummary: 'Cristal',
      history: [],
      question: 'Pourquoi?',
      ageLevel: AgeLevelENUM.EXPLORER,
      locale: 'fr',
    });
    await svc.verifyQuestStep('org-1', undefined, {
      imageBase64,
      questTitle: 'Labo',
      stepPrompt: 'Trouver du sel',
      ageLevel: AgeLevelENUM.INVESTIGATOR,
      locale: 'ar',
    });
    await svc.generateQuest('org-1', {
      topic: 'Leaves',
      ageLevel: AgeLevelENUM.SCIENTIST,
      stepCount: 2,
      locale: 'ru',
    });

    expect(seenSystems).toHaveLength(5);
    expect(seenSystems[2]).toContain('French (Français)');
    expect(seenSystems[3]).toContain('Arabic (العربية)');
    expect(seenSystems[4]).toContain('Russian (Русский)');
  });

  it('localizes built-in quests in library and org endpoints while preserving custom quests', async () => {
    const questsRepo = makeRepo<any>();
    const configRepo = makeRepo<any>();
    const progressRepo = makeRepo<any>();
    const shareRepo = makeRepo<any>();
    const svc = new QuestsService(
      questsRepo as any,
      configRepo as any,
      progressRepo as any,
      shareRepo as any,
      new DomainEventEmitter({ emit: vi.fn() } as any),
    );

    const esLibrary = svc.getLibrary({ locale: 'es' });
    const expectedEs = getLocalizedStarterQuestsV2(SupportedLocaleENUM.ES);
    expect(esLibrary).toHaveLength(STARTER_QUESTS_V2.length);
    expect(esLibrary[0].title).toBe(expectedEs[0].title);
    expect(esLibrary[0].title).not.toBe(STARTER_QUESTS_V2[0].title);

    await svc.upsertQuest('org-1', {
      id: 'custom-teacher-quest',
      title: 'Classroom Leaf Lab',
      description: 'Written in English',
      steps: [{ id: 's1', prompt: 'Find a maple leaf', hint: 'Check the park' }],
    });

    const orgAr = await svc.listOrgQuests('org-1', 'org-shared', 'ar');
    const builtInAr = orgAr.quests.find((q) => q.id === 'kitchen-lab');
    const customAr = orgAr.quests.find((q) => q.id === 'custom-teacher-quest');
    const expectedAr = getLocalizedStarterQuestsV2(SupportedLocaleENUM.AR).find(
      (q) => q.id === 'kitchen-lab',
    );

    expect(builtInAr?.title).toBe(expectedAr?.title);
    expect(customAr?.title).toBe('Classroom Leaf Lab');
    expect(customAr?.steps[0].prompt).toBe('Find a maple leaf');
  });
});
