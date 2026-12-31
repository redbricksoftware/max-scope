import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  QUEST_PACK_SCHEMA_ID,
  QuestConflictStrategyENUM,
  QuestSourceENUM,
  STARTER_QUESTS_V2,
  exportQuestsToCsv,
  isBuiltInQuestId,
  localizeQuestV2,
  parseQuestPackJson,
  parseQuestsCsv,
  type ImportQuestsRequestDTO,
  type ImportQuestsResultDTO,
  type QuestCategoryENUM,
  type QuestDifficultyENUM,
  type QuestShareLinkDTO,
  type QuestStepProgressDTO,
  type QuestV2,
  type QuestWithProgressDTO,
  type QuestWorkspaceConfig,
} from '@max-scope/shared-dto';
import {
  OrgQuestConfigEntity,
  QuestEntity,
  QuestShareLinkEntity,
  QuestStepProgressEntity,
} from '../entities/index.js';
import { DomainEventEmitter } from '../shared/events/domain-event-emitter.js';

const SHARE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateShareCode(): string {
  const bytes = randomBytes(4);
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length];
  }
  return `MSQ-${suffix}`;
}

export function defaultQuestWorkspaceConfig(): QuestWorkspaceConfig {
  return {
    hiddenQuestIds: [],
    pinnedQuestIds: [],
    customOrder: [],
    focusAssignedOnly: false,
    allowManualCheckoff: true,
    requirePhotoForCompletion: false,
  };
}

export function toQuestWithProgress(
  quest: QuestV2,
  progressMap: Record<string, QuestStepProgressDTO>,
): QuestWithProgressDTO {
  let completedStepCount = 0;
  let requiredStepCount = 0;
  let completedRequiredCount = 0;
  let bonusStepCount = 0;
  let completedBonusStepCount = 0;

  const progress: Record<string, QuestStepProgressDTO> = {};
  for (const step of quest.steps) {
    const isRequired = step.required !== false;
    if (isRequired) requiredStepCount += 1;
    else bonusStepCount += 1;

    const entry = progressMap[step.id];
    if (entry) {
      progress[step.id] = entry;
      if (entry.completed) {
        completedStepCount += 1;
        if (isRequired) completedRequiredCount += 1;
        else completedBonusStepCount += 1;
      }
    }
  }

  const isComplete = requiredStepCount > 0 && completedRequiredCount === requiredStepCount;
  const isMastered = isComplete && completedBonusStepCount === bonusStepCount;

  return {
    ...quest,
    progress,
    completedStepCount,
    requiredStepCount,
    bonusStepCount,
    completedBonusStepCount,
    isComplete,
    isMastered,
  };
}

@Injectable()
export class QuestsService {
  constructor(
    @InjectRepository(QuestEntity)
    private readonly questsRepo: Repository<QuestEntity>,
    @InjectRepository(OrgQuestConfigEntity)
    private readonly configRepo: Repository<OrgQuestConfigEntity>,
    @InjectRepository(QuestStepProgressEntity)
    private readonly progressRepo: Repository<QuestStepProgressEntity>,
    @InjectRepository(QuestShareLinkEntity)
    private readonly shareRepo: Repository<QuestShareLinkEntity>,
    private readonly events: DomainEventEmitter,
  ) {}

  getLibrary(filter?: {
    category?: QuestCategoryENUM;
    difficulty?: QuestDifficultyENUM;
    locale?: string;
  }): QuestV2[] {
    return STARTER_QUESTS_V2.filter((q) => {
      if (filter?.category && q.category !== filter.category) return false;
      if (
        filter?.difficulty &&
        q.difficulty !== 'all' &&
        q.difficulty !== filter.difficulty
      ) {
        return false;
      }
      return true;
    }).map((q) => localizeQuestV2(q, filter?.locale));
  }

  async listOrgQuests(
    orgId: string,
    explorerKey = 'org-shared',
    locale?: string,
  ): Promise<{ quests: QuestWithProgressDTO[]; config: QuestWorkspaceConfig }> {
    const [orgEntities, progressRows, config] = await Promise.all([
      this.questsRepo.find({ where: { organizationId: orgId } }),
      this.progressRepo.find({ where: { organizationId: orgId, explorerKey } }),
      this.getConfig(orgId),
    ]);

    const progressByQuest = new Map<string, Record<string, QuestStepProgressDTO>>();
    for (const row of progressRows) {
      const map = progressByQuest.get(row.questId) ?? {};
      map[row.stepId] = {
        completed: row.completed,
        ...(row.completedAt ? { completedAt: row.completedAt.toISOString() } : {}),
        ...(row.specimenId ? { specimenId: row.specimenId } : {}),
        verifiedByAI: row.verifiedByAI,
        updatedAt: row.updatedAt.toISOString(),
      };
      progressByQuest.set(row.questId, map);
    }

    const combined: QuestV2[] = [
      ...STARTER_QUESTS_V2.map((q) => localizeQuestV2(q, locale)),
      ...orgEntities.map((e) => this.entityToQuestV2(e)),
    ];

    const orderIndex = new Map(config.customOrder.map((id, i) => [id, i]));
    const pinnedSet = new Set(config.pinnedQuestIds);

    combined.sort((a, b) => {
      const aPinned = pinnedSet.has(a.id) ? 0 : 1;
      const bPinned = pinnedSet.has(b.id) ? 0 : 1;
      if (aPinned !== bPinned) return aPinned - bPinned;
      const aIdx = orderIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER;
      const bIdx = orderIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER;
      return aIdx - bIdx;
    });

    return {
      quests: combined.map((q) => toQuestWithProgress(q, progressByQuest.get(q.id) ?? {})),
      config,
    };
  }

  async upsertQuest(orgId: string, quest: Partial<QuestV2> & { title: string; steps: QuestV2['steps'] }): Promise<QuestV2> {
    const requestedKey = quest.id?.trim() || `custom-${randomUUID()}`;
    if (isBuiltInQuestId(requestedKey)) {
      throw new BadRequestException(`Cannot modify built-in quest "${requestedKey}". Fork it first.`);
    }
    const title = quest.title.trim();
    if (!title) throw new BadRequestException('Quest title is required.');
    if (!Array.isArray(quest.steps) || quest.steps.length === 0) {
      throw new BadRequestException('Quest must contain at least one step.');
    }

    let entity = await this.questsRepo.findOne({
      where: { organizationId: orgId, questKey: requestedKey },
    });

    const normalizedSteps = quest.steps.map((s) => ({
      id: s.id?.trim() || `step-${randomUUID()}`,
      prompt: s.prompt.trim(),
      hint: (s.hint ?? '').trim(),
      ...(s.sampleObjective ? { sampleObjective: s.sampleObjective.trim() } : {}),
      ...(s.magnificationTip ? { magnificationTip: s.magnificationTip.trim() } : {}),
      ...(s.lightingTip ? { lightingTip: s.lightingTip.trim() } : {}),
      ...(s.discussionQuestion ? { discussionQuestion: s.discussionQuestion.trim() } : {}),
      ...(s.referenceImageUrl ? { referenceImageUrl: s.referenceImageUrl.trim() } : {}),
      required: s.required ?? true,
    }));

    if (!entity) {
      entity = this.questsRepo.create({
        organizationId: orgId,
        questKey: requestedKey,
        title,
        description: (quest.description ?? '').trim(),
        badgeEmoji: quest.badgeEmoji?.trim() || '🔬',
        badgeLabel: quest.badgeLabel?.trim() || title,
        category: quest.category ?? null,
        difficulty: quest.difficulty ?? null,
        estimatedMinutes: quest.estimatedMinutes ?? null,
        tags: quest.tags ?? [],
        safetyNote: quest.safetyNote ?? null,
        author: quest.author ?? null,
        source: quest.source ?? QuestSourceENUM.CLOUD_ORG,
        packId: quest.packId ?? null,
        version: quest.version ?? 1,
        steps: normalizedSteps,
      });
    } else {
      entity.title = title;
      entity.description = (quest.description ?? '').trim();
      entity.badgeEmoji = quest.badgeEmoji?.trim() || entity.badgeEmoji;
      entity.badgeLabel = quest.badgeLabel?.trim() || title;
      entity.category = quest.category ?? entity.category;
      entity.difficulty = quest.difficulty ?? entity.difficulty;
      entity.estimatedMinutes = quest.estimatedMinutes ?? entity.estimatedMinutes;
      entity.tags = quest.tags ?? entity.tags;
      entity.safetyNote = quest.safetyNote ?? null;
      entity.author = quest.author ?? entity.author;
      entity.source = quest.source ?? entity.source;
      entity.packId = quest.packId ?? entity.packId;
      entity.version += 1;
      entity.steps = normalizedSteps;
    }

    const saved = await this.questsRepo.save(entity);
    this.events.emit('quest.upserted', {
      organizationId: orgId,
      entityId: saved.id,
      metadata: { questKey: saved.questKey },
    });
    return this.entityToQuestV2(saved);
  }

  async deleteQuest(orgId: string, questKey: string): Promise<{ ok: true }> {
    if (isBuiltInQuestId(questKey)) {
      throw new BadRequestException(`Cannot delete built-in quest "${questKey}".`);
    }
    const entity = await this.questsRepo.findOne({
      where: { organizationId: orgId, questKey },
    });
    if (!entity) return { ok: true };
    await this.questsRepo.softDelete({ id: entity.id, organizationId: orgId });
    this.events.emit('quest.deleted', { organizationId: orgId, entityId: entity.id });
    return { ok: true };
  }

  async importQuests(orgId: string, dto: ImportQuestsRequestDTO): Promise<ImportQuestsResultDTO> {
    const parsed =
      dto.format === 'csv'
        ? parseQuestsCsv(dto.payload, dto.packTitle)
        : parseQuestPackJson(dto.payload);

    if (!parsed.ok) {
      throw new BadRequestException({
        code: 'QUEST_IMPORT_INVALID',
        message: 'Quest import failed validation.',
        errors: parsed.errors,
      });
    }

    let importedCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    const savedQuests: QuestV2[] = [];

    for (const incoming of parsed.pack.quests) {
      const existing = await this.questsRepo.findOne({
        where: { organizationId: orgId, questKey: incoming.id },
      });

      if (existing) {
        if (dto.conflictStrategy === QuestConflictStrategyENUM.SKIP) {
          skippedCount += 1;
          continue;
        }
        if (dto.conflictStrategy === QuestConflictStrategyENUM.COPY) {
          const copy = await this.upsertQuest(orgId, {
            ...incoming,
            id: `${incoming.id}-${randomBytes(3).toString('hex')}`,
            title: `${incoming.title} (Copy)`,
            source: QuestSourceENUM.IMPORTED,
          });
          savedQuests.push(copy);
          importedCount += 1;
          continue;
        }
        // UPDATE strategy preserves step IDs and student progress rows in quest_step_progress.
        const updated = await this.upsertQuest(orgId, {
          ...incoming,
          source: QuestSourceENUM.IMPORTED,
        });
        savedQuests.push(updated);
        updatedCount += 1;
      } else {
        const created = await this.upsertQuest(orgId, {
          ...incoming,
          source: QuestSourceENUM.IMPORTED,
        });
        savedQuests.push(created);
        importedCount += 1;
      }
    }

    return {
      importedCount,
      updatedCount,
      skippedCount,
      warnings: parsed.warnings,
      quests: savedQuests,
    };
  }

  async exportQuests(orgId: string, format: 'json' | 'csv'): Promise<{ contentType: string; body: string }> {
    const entities = await this.questsRepo.find({ where: { organizationId: orgId } });
    const quests = entities.map((e) => this.entityToQuestV2(e));

    if (format === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        body: exportQuestsToCsv(quests),
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify(
        {
          schema: QUEST_PACK_SCHEMA_ID,
          title: 'Exported Max-Scope Quests',
          exportedAt: new Date().toISOString(),
          quests,
        },
        null,
        2,
      ),
    };
  }

  async getConfig(orgId: string): Promise<QuestWorkspaceConfig> {
    const existing = await this.configRepo.findOne({ where: { organizationId: orgId } });
    if (!existing) return defaultQuestWorkspaceConfig();
    return {
      hiddenQuestIds: existing.hiddenQuestIds,
      pinnedQuestIds: existing.pinnedQuestIds,
      customOrder: existing.customOrder,
      focusAssignedOnly: existing.focusAssignedOnly,
      allowManualCheckoff: existing.allowManualCheckoff,
      requirePhotoForCompletion: existing.requirePhotoForCompletion,
    };
  }

  async updateConfig(
    orgId: string,
    patch: Partial<QuestWorkspaceConfig>,
  ): Promise<QuestWorkspaceConfig> {
    let entity = await this.configRepo.findOne({ where: { organizationId: orgId } });
    if (!entity) {
      entity = this.configRepo.create({
        organizationId: orgId,
        ...defaultQuestWorkspaceConfig(),
      });
    }
    if (patch.hiddenQuestIds !== undefined) entity.hiddenQuestIds = patch.hiddenQuestIds;
    if (patch.pinnedQuestIds !== undefined) entity.pinnedQuestIds = patch.pinnedQuestIds;
    if (patch.customOrder !== undefined) entity.customOrder = patch.customOrder;
    if (patch.focusAssignedOnly !== undefined) entity.focusAssignedOnly = patch.focusAssignedOnly;
    if (patch.allowManualCheckoff !== undefined) {
      entity.allowManualCheckoff = patch.allowManualCheckoff;
    }
    if (patch.requirePhotoForCompletion !== undefined) {
      entity.requirePhotoForCompletion = patch.requirePhotoForCompletion;
    }
    await this.configRepo.save(entity);
    return this.getConfig(orgId);
  }

  async setStepProgress(input: {
    organizationId: string;
    questId: string;
    stepId: string;
    explorerKey: string;
    completed: boolean;
    specimenId?: string;
    verifiedByAI?: boolean;
  }): Promise<QuestStepProgressDTO> {
    let row = await this.progressRepo.findOne({
      where: {
        organizationId: input.organizationId,
        questId: input.questId,
        stepId: input.stepId,
        explorerKey: input.explorerKey,
      },
    });
    if (!row) {
      row = this.progressRepo.create({
        organizationId: input.organizationId,
        questId: input.questId,
        stepId: input.stepId,
        explorerKey: input.explorerKey,
        completed: input.completed,
        completedAt: input.completed ? new Date() : null,
        specimenId: input.specimenId ?? null,
        verifiedByAI: Boolean(input.verifiedByAI),
      });
    } else {
      row.completed = input.completed;
      row.completedAt = input.completed ? new Date() : null;
      if (input.specimenId !== undefined) row.specimenId = input.specimenId;
      if (input.verifiedByAI !== undefined) row.verifiedByAI = input.verifiedByAI;
    }
    const saved = await this.progressRepo.save(row);
    return {
      completed: saved.completed,
      ...(saved.completedAt ? { completedAt: saved.completedAt.toISOString() } : {}),
      ...(saved.specimenId ? { specimenId: saved.specimenId } : {}),
      verifiedByAI: saved.verifiedByAI,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  async createShareLink(orgId: string, questKey: string): Promise<QuestShareLinkDTO> {
    const builtIn = STARTER_QUESTS_V2.find((q) => q.id === questKey);
    const custom = builtIn
      ? null
      : await this.questsRepo.findOne({ where: { organizationId: orgId, questKey } });
    if (!builtIn && !custom) {
      throw new NotFoundException(`Quest "${questKey}" not found.`);
    }
    const snapshot = builtIn ?? this.entityToQuestV2(custom!);
    const code = generateShareCode();
    const saved = await this.shareRepo.save(
      this.shareRepo.create({
        code,
        organizationId: orgId,
        questId: questKey,
        questSnapshot: snapshot as unknown as Record<string, unknown>,
        expiresAt: null,
      }),
    );
    const base = (process.env.WEB_BASE_URL ?? 'https://maxscope.app').replace(/\/$/, '');
    return {
      code: saved.code,
      shareUrl: `${base}/q/${saved.code}`,
      questId: saved.questId,
      expiresAt: saved.expiresAt ? saved.expiresAt.toISOString() : null,
    };
  }

  async getSharedQuest(code: string): Promise<QuestV2> {
    const row = await this.shareRepo.findOne({ where: { code: code.trim().toUpperCase() } });
    if (!row || (row.expiresAt && row.expiresAt.getTime() < Date.now())) {
      throw new NotFoundException('Share code not found or expired.');
    }
    return row.questSnapshot as unknown as QuestV2;
  }

  async getClassroomProgressSummary(orgId: string) {
    const rows = await this.progressRepo.find({ where: { organizationId: orgId } });
    const byQuest: Record<string, { completedCount: number; aiVerifiedCount: number; explorers: string[] }> = {};
    for (const row of rows) {
      if (!row.completed) continue;
      const bucket = byQuest[row.questId] ?? {
        completedCount: 0,
        aiVerifiedCount: 0,
        explorers: [],
      };
      bucket.completedCount += 1;
      if (row.verifiedByAI) bucket.aiVerifiedCount += 1;
      if (!bucket.explorers.includes(row.explorerKey)) bucket.explorers.push(row.explorerKey);
      byQuest[row.questId] = bucket;
    }
    return { organizationId: orgId, byQuest };
  }

  private entityToQuestV2(e: QuestEntity): QuestV2 {
    return {
      id: e.questKey,
      title: e.title,
      description: e.description,
      badgeEmoji: e.badgeEmoji,
      badgeLabel: e.badgeLabel,
      builtIn: false,
      ...(e.category ? { category: e.category as QuestCategoryENUM } : {}),
      ...(e.difficulty ? { difficulty: e.difficulty as QuestDifficultyENUM } : {}),
      ...(e.estimatedMinutes ? { estimatedMinutes: e.estimatedMinutes } : {}),
      tags: e.tags,
      ...(e.safetyNote ? { safetyNote: e.safetyNote } : {}),
      ...(e.author ? { author: e.author } : {}),
      source: e.source as QuestSourceENUM,
      ...(e.packId ? { packId: e.packId } : {}),
      version: e.version,
      updatedAt: e.updatedAt.toISOString(),
      steps: e.steps,
    };
  }
}
