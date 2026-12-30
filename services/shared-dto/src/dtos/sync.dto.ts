import type { SyncOperationENUM } from '../enums/index.js';
import type { QuestWorkspaceConfig } from '../schemas/quest-pack.schema.js';
import type { QuestV2 } from '../starter-quests.js';
import type { QuestStepProgressDTO } from './quest.dto.js';
import type { SpecimenDTO } from './specimen.dto.js';

export interface SyncChangeItemDTO {
  op: SyncOperationENUM;
  clientMutationId: string;
  clientUpdatedAt: string;
  specimen?: Partial<SpecimenDTO> & { id: string };
  quest?: QuestV2;
  questId?: string;
  stepId?: string;
  progress?: QuestStepProgressDTO;
  questConfig?: Partial<QuestWorkspaceConfig>;
}

export interface SyncPushRequestDTO {
  changes: SyncChangeItemDTO[];
}

export interface SyncPushResultDTO {
  appliedIds: string[];
  conflicts: Array<{ clientMutationId: string; reason: string }>;
  nextCursor: string;
}

export interface SyncPullResponseDTO {
  cursor: string;
  nextCursor: string;
  hasMore: boolean;
  specimens: SpecimenDTO[];
  deletedSpecimenIds: string[];
  quests: QuestV2[];
  deletedQuestIds: string[];
  questConfig: QuestWorkspaceConfig | null;
  questProgress: Record<string, Record<string, QuestStepProgressDTO>>;
}
