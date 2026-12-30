import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  MediaKindENUM,
  SyncOperationENUM,
  type ChatMessageDTO,
  type SpecimenDTO,
  type SyncPullResponseDTO,
  type SyncPushRequestDTO,
  type SyncPushResultDTO,
} from '@max-scope/shared-dto';
import { SpecimenEntity } from '../entities/index.js';
import { QuestsService } from '../quests/quests.service.js';

/**
 * Merges chat histories deterministically by message ID sorted chronologically
 * so concurrent offline edits on Desktop & Mobile never drop turns.
 */
export function mergeChatHistories(
  existing: ChatMessageDTO[],
  incoming: ChatMessageDTO[],
): ChatMessageDTO[] {
  const byId = new Map<string, ChatMessageDTO>();
  for (const msg of existing) byId.set(msg.id, msg);
  for (const msg of incoming) byId.set(msg.id, msg);
  return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Guess-First spoiler guard: unrevealed AI identifications must never be
 * searchable or leaked through list previews.
 */
export function specimenMatchesSearch(specimen: SpecimenEntity, queryLower: string): boolean {
  const haystacks: string[] = [specimen.title, specimen.notes];
  const ai = specimen.aiAnalysis as { revealed?: boolean; title?: string; identification?: string; summary?: string } | null;
  if (ai && ai.revealed === true) {
    if (ai.title) haystacks.push(ai.title);
    if (ai.identification) haystacks.push(ai.identification);
    if (ai.summary) haystacks.push(ai.summary);
  } else if (ai && ai.revealed === false) {
    haystacks.push('mystery specimen');
  }
  return haystacks.some((h) => h.toLowerCase().includes(queryLower));
}

@Injectable()
export class SpecimensService {
  constructor(
    @InjectRepository(SpecimenEntity)
    private readonly repo: Repository<SpecimenEntity>,
    private readonly questsService: QuestsService,
  ) {}

  async list(
    orgId: string,
    filter?: { type?: 'photo' | 'video'; search?: string; aiIdentifiedOnly?: boolean },
  ): Promise<SpecimenDTO[]> {
    const rows = await this.repo.find({
      where: { organizationId: orgId },
      order: { createdAt: 'DESC' },
    });
    const q = filter?.search?.trim().toLowerCase() ?? '';
    return rows
      .filter((r) => {
        if (filter?.type && r.type !== filter.type) return false;
        if (filter?.aiIdentifiedOnly && !r.aiAnalysis) return false;
        if (q && !specimenMatchesSearch(r, q)) return false;
        return true;
      })
      .map((r) => this.toDto(r));
  }

  async getById(orgId: string, id: string): Promise<SpecimenDTO> {
    const row = await this.repo.findOne({ where: { id, organizationId: orgId } });
    if (!row) throw new NotFoundException('Specimen not found.');
    return this.toDto(row);
  }

  async upsert(orgId: string, input: Partial<SpecimenDTO> & { id?: string }): Promise<SpecimenDTO> {
    let entity = input.id
      ? await this.repo.findOne({ where: { id: input.id, organizationId: orgId } })
      : null;

    if (!entity) {
      entity = this.repo.create({
        ...(input.id ? { id: input.id } : {}),
        organizationId: orgId,
        explorerProfileId: input.explorerProfileId ?? null,
        type: input.type === MediaKindENUM.VIDEO ? 'video' : 'photo',
        mediaObjectId: input.mediaObjectId ?? null,
        thumbnailMediaObjectId: input.thumbnailMediaObjectId ?? null,
        mimeType: input.mimeType ?? 'image/jpeg',
        width: input.width ?? 0,
        height: input.height ?? 0,
        durationMs: input.durationMs ?? null,
        title: input.title ?? '',
        notes: input.notes ?? '',
        aiAnalysis: (input.aiAnalysis as unknown as Record<string, unknown>) ?? null,
        chatHistory: input.chatHistory ?? [],
        questLinks: input.questLinks ?? [],
      });
    } else {
      if (input.title !== undefined) entity.title = input.title;
      if (input.notes !== undefined) entity.notes = input.notes;
      if (input.aiAnalysis !== undefined) {
        entity.aiAnalysis = input.aiAnalysis as unknown as Record<string, unknown>;
      }
      if (input.chatHistory !== undefined) {
        entity.chatHistory = mergeChatHistories(entity.chatHistory, input.chatHistory);
      }
      if (input.questLinks !== undefined) entity.questLinks = input.questLinks;
      if (input.mediaObjectId !== undefined) entity.mediaObjectId = input.mediaObjectId;
      if (input.thumbnailMediaObjectId !== undefined) {
        entity.thumbnailMediaObjectId = input.thumbnailMediaObjectId;
      }
    }

    const saved = await this.repo.save(entity);
    return this.toDto(saved);
  }

  async softDelete(orgId: string, id: string): Promise<{ ok: true }> {
    await this.repo.softDelete({ id, organizationId: orgId });
    return { ok: true };
  }

  async pullDelta(orgId: string, cursor?: string): Promise<SyncPullResponseDTO> {
    const sinceMs = cursor ? Number.parseInt(cursor, 10) : 0;
    const allSpecimens = await this.repo.find({
      where: { organizationId: orgId },
      withDeleted: true,
      order: { updatedAt: 'ASC' },
    });

    const changed = allSpecimens.filter(
      (s) => Number.isNaN(sinceMs) || s.updatedAt.getTime() > sinceMs,
    );
    const active = changed.filter((s) => !s.deletedAt).map((s) => this.toDto(s));
    const deletedSpecimenIds = changed.filter((s) => Boolean(s.deletedAt)).map((s) => s.id);

    const { quests, config } = await this.questsService.listOrgQuests(orgId);
    const questProgress: SyncPullResponseDTO['questProgress'] = {};
    for (const q of quests) {
      if (Object.keys(q.progress).length > 0) {
        questProgress[q.id] = q.progress;
      }
    }

    const nextCursor = String(Date.now());
    return {
      cursor: cursor ?? '0',
      nextCursor,
      hasMore: false,
      specimens: active,
      deletedSpecimenIds,
      quests: quests.filter((q) => !q.builtIn),
      deletedQuestIds: [],
      questConfig: config,
      questProgress,
    };
  }

  async pushDelta(orgId: string, dto: SyncPushRequestDTO): Promise<SyncPushResultDTO> {
    const appliedIds: string[] = [];
    const conflicts: Array<{ clientMutationId: string; reason: string }> = [];

    for (const change of dto.changes) {
      try {
        switch (change.op) {
          case SyncOperationENUM.UPSERT_SPECIMEN:
            if (change.specimen) {
              await this.upsert(orgId, change.specimen);
              appliedIds.push(change.clientMutationId);
            }
            break;
          case SyncOperationENUM.DELETE_SPECIMEN:
            if (change.specimen?.id) {
              await this.softDelete(orgId, change.specimen.id);
              appliedIds.push(change.clientMutationId);
            }
            break;
          case SyncOperationENUM.UPSERT_QUEST:
            if (change.quest) {
              await this.questsService.upsertQuest(orgId, change.quest);
              appliedIds.push(change.clientMutationId);
            }
            break;
          case SyncOperationENUM.DELETE_QUEST:
            if (change.questId) {
              await this.questsService.deleteQuest(orgId, change.questId);
              appliedIds.push(change.clientMutationId);
            }
            break;
          case SyncOperationENUM.UPDATE_QUEST_CONFIG:
            if (change.questConfig) {
              await this.questsService.updateConfig(orgId, change.questConfig);
              appliedIds.push(change.clientMutationId);
            }
            break;
          case SyncOperationENUM.SET_QUEST_PROGRESS:
            if (change.questId && change.stepId && change.progress) {
              await this.questsService.setStepProgress({
                organizationId: orgId,
                questId: change.questId,
                stepId: change.stepId,
                explorerKey: 'org-shared',
                completed: change.progress.completed,
                specimenId: change.progress.specimenId,
                verifiedByAI: change.progress.verifiedByAI,
              });
              appliedIds.push(change.clientMutationId);
            }
            break;
        }
      } catch (err) {
        conflicts.push({
          clientMutationId: change.clientMutationId,
          reason: err instanceof Error ? err.message : 'Sync conflict',
        });
      }
    }

    return { appliedIds, conflicts, nextCursor: String(Date.now()) };
  }

  private toDto(r: SpecimenEntity): SpecimenDTO {
    return {
      id: r.id,
      organizationId: r.organizationId,
      explorerProfileId: r.explorerProfileId,
      type: r.type === 'video' ? MediaKindENUM.VIDEO : MediaKindENUM.PHOTO,
      mediaObjectId: r.mediaObjectId,
      thumbnailMediaObjectId: r.thumbnailMediaObjectId,
      mimeType: r.mimeType,
      width: r.width,
      height: r.height,
      durationMs: r.durationMs,
      title: r.title,
      notes: r.notes,
      aiAnalysis: (r.aiAnalysis as unknown as SpecimenDTO['aiAnalysis']) ?? null,
      chatHistory: r.chatHistory,
      questLinks: r.questLinks,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      deletedAt: r.deletedAt ? r.deletedAt.toISOString() : null,
    };
  }
}
