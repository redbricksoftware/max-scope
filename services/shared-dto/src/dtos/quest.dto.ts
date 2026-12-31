import type { QuestConflictStrategyENUM } from '../enums/index.js';
import type { QuestWorkspaceConfig } from '../schemas/quest-pack.schema.js';
import type { QuestV2 } from '../starter-quests.js';

export interface QuestStepProgressDTO {
  completed: boolean;
  completedAt?: string;
  specimenId?: string;
  verifiedByAI?: boolean;
  updatedAt: string;
}

export interface QuestWithProgressDTO extends QuestV2 {
  progress: Record<string, QuestStepProgressDTO>;
  completedStepCount: number;
  requiredStepCount: number;
  bonusStepCount: number;
  completedBonusStepCount: number;
  isComplete: boolean;
  isMastered: boolean;
}

export interface ImportQuestsRequestDTO {
  format: 'json' | 'csv';
  payload: string;
  packTitle?: string;
  conflictStrategy: QuestConflictStrategyENUM;
}

export interface ImportQuestsResultDTO {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  warnings: string[];
  quests: QuestV2[];
}

export interface QuestShareLinkDTO {
  code: string;
  shareUrl: string;
  questId: string;
  expiresAt: string | null;
}

export type QuestWorkspaceConfigDTO = QuestWorkspaceConfig;
