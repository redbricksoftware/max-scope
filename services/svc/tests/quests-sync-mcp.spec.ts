import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  QUEST_PACK_SCHEMA_ID,
  QuestConflictStrategyENUM,
  RoleENUM,
  STARTER_QUESTS_V2,
} from '@max-scope/shared-dto';
import { QuestsService } from '../src/quests/quests.service.js';
import {
  SpecimensService,
  mergeChatHistories,
} from '../src/specimens/specimens.service.js';
import { McpService } from '../src/mcp/mcp.service.js';
import { getPermissionsForRole } from '../src/auth/rbac-matrix.js';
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
    find: async ({ where, withDeleted }: { where?: Partial<T>; withDeleted?: boolean }) =>
      rows.filter(
        (r) =>
          (withDeleted || !r.deletedAt) &&
          (!where || Object.entries(where).every(([k, v]) => r[k] === v)),
      ),
    softDelete: async (where: Partial<T>) => {
      for (const r of rows) {
        if (Object.entries(where).every(([k, v]) => r[k] === v)) {
          (r as Record<string, any>).deletedAt = new Date();
          (r as Record<string, any>).updatedAt = new Date();
        }
      }
    },
  };
}

describe('Quests, Specimens Sync, and MCP', () => {
  it('imports quests with update/copy/skip conflict strategies while preserving progress', async () => {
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

    const orgId = 'org-1';
    expect(svc.getLibrary()).toHaveLength(STARTER_QUESTS_V2.length);

    const packJson = JSON.stringify({
      schema: QUEST_PACK_SCHEMA_ID,
      title: 'Classroom Unit',
      quests: [
        {
          id: 'unit-1-rocks',
          title: 'Rocks Lab v1',
          description: 'Find minerals',
          badgeEmoji: '🪨',
          badgeLabel: 'Geologist',
          steps: [{ id: 's1', prompt: 'Find granite', hint: 'Look for speckles' }],
        },
      ],
    });

    const first = await svc.importQuests(orgId, {
      format: 'json',
      payload: packJson,
      conflictStrategy: QuestConflictStrategyENUM.UPDATE,
    });
    expect(first.importedCount).toBe(1);

    await svc.setStepProgress({
      organizationId: orgId,
      questId: 'unit-1-rocks',
      stepId: 's1',
      explorerKey: 'org-shared',
      completed: true,
      verifiedByAI: true,
    });

    // Update import keeps student progress intact.
    const updated = await svc.importQuests(orgId, {
      format: 'json',
      payload: packJson.replace('Rocks Lab v1', 'Rocks Lab v2'),
      conflictStrategy: QuestConflictStrategyENUM.UPDATE,
    });
    expect(updated.updatedCount).toBe(1);
    const listed = await svc.listOrgQuests(orgId);
    const rocks = listed.quests.find((q) => q.id === 'unit-1-rocks')!;
    expect(rocks.title).toBe('Rocks Lab v2');
    expect(rocks.progress.s1.completed).toBe(true);
    expect(rocks.progress.s1.verifiedByAI).toBe(true);

    // Copy strategy creates a distinct quest.
    const copied = await svc.importQuests(orgId, {
      format: 'json',
      payload: packJson,
      conflictStrategy: QuestConflictStrategyENUM.COPY,
    });
    expect(copied.importedCount).toBe(1);
    expect(copied.quests[0].id).not.toBe('unit-1-rocks');

    // Built-in starter quest cannot be deleted or overwritten.
    await expect(svc.deleteQuest(orgId, 'kitchen-lab')).rejects.toThrow();

    // Share link round-trip.
    const share = await svc.createShareLink(orgId, 'unit-1-rocks');
    expect(share.code).toMatch(/^MSQ-/);
    const sharedQuest = await svc.getSharedQuest(share.code);
    expect(sharedQuest.title).toBe('Rocks Lab v2');
  });

  it('guards Guess-First spoilers in search and merges offline chat histories', async () => {
    const specimensRepo = makeRepo<any>();
    const questsRepo = makeRepo<any>();
    const configRepo = makeRepo<any>();
    const progressRepo = makeRepo<any>();
    const shareRepo = makeRepo<any>();
    const questsSvc = new QuestsService(
      questsRepo as any,
      configRepo as any,
      progressRepo as any,
      shareRepo as any,
      new DomainEventEmitter({ emit: vi.fn() } as any),
    );
    const svc = new SpecimensService(specimensRepo as any, questsSvc);

    await svc.upsert('org-1', {
      id: 'spec-1',
      title: '',
      notes: 'Shiny cubes',
      aiAnalysis: {
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        ageLevel: '10-13' as any,
        title: 'Table Salt Crystals',
        identification: 'Sodium chloride',
        confidence: 'high' as any,
        summary: 'Perfect cubic crystals.',
        coolFacts: [],
        lookCloser: [],
        revealed: false,
        analyzedAt: new Date().toISOString(),
      },
    });

    // Must NOT match hidden AI identification while unrevealed.
    expect(await svc.list('org-1', { search: 'sodium chloride' })).toHaveLength(0);
    expect(await svc.list('org-1', { search: 'mystery' })).toHaveLength(1);

    const merged = mergeChatHistories(
      [
        { id: 'm2', role: 'assistant', content: 'Cube!', createdAt: '2026-12-26T10:02:00Z' },
      ],
      [
        { id: 'm1', role: 'user', content: 'Why square?', createdAt: '2026-12-26T10:01:00Z' },
        { id: 'm2', role: 'assistant', content: 'Cube!', createdAt: '2026-12-26T10:02:00Z' },
      ],
    );
    expect(merged.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('filters MCP tools by role and records redacted audit logs', async () => {
    const questsRepo = makeRepo<any>();
    const configRepo = makeRepo<any>();
    const progressRepo = makeRepo<any>();
    const shareRepo = makeRepo<any>();
    const auditRepo = makeRepo<any>();
    const questsSvc = new QuestsService(
      questsRepo as any,
      configRepo as any,
      progressRepo as any,
      shareRepo as any,
      new DomainEventEmitter({ emit: vi.fn() } as any),
    );
    const tokenSvc = { getCreditBalanceDisplay: vi.fn(async () => ({ balanceMicro: '15000000', balanceDisplay: '15' })) };
    const mcp = new McpService(questsSvc, tokenSvc as any, auditRepo as any);

    const educator = {
      userId: 'u1',
      email: 't@example.com',
      organizationId: 'org-1',
      role: RoleENUM.EDUCATOR,
      permissions: getPermissionsForRole(RoleENUM.EDUCATOR),
      isPlatformAdmin: false,
      isExplorerDevice: false,
      tokenVersion: 0,
    };

    const educatorTools = mcp.listToolsForPrincipal(educator).map((t) => t.name);
    expect(educatorTools).toContain('list_org_quests');
    expect(educatorTools).not.toContain('get_org_quota_status');

    await expect(
      mcp.invokeTool(educator, 'get_org_quota_status', { organizationId: 'org-2', apiKey: 'secret-val' }),
    ).rejects.toThrow();

    expect(auditRepo.rows[0].ok).toBe(false);
    expect(auditRepo.rows[0].args.apiKey).toBe('[REDACTED]');
  });
});
