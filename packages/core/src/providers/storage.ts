import type {
  AIAnalysis,
  ChatMessage,
  MediaType,
  Quest,
  QuestCategory,
  QuestDifficulty,
  QuestSource,
  QuestWithProgress,
  Specimen,
  WorkspaceInfo
} from '../types';

export interface SavePhotoInput {
  imageBytes: Uint8Array;
  width: number;
  height: number;
  title?: string;
  notes?: string;
  questLink?: { questId: string; stepId: string };
}

export interface SaveVideoInput {
  videoBytes: Uint8Array;
  thumbnailBytes?: Uint8Array;
  mimeType: string;
  durationMs: number;
  width: number;
  height: number;
  title?: string;
  notes?: string;
}

export interface SpecimenFilter {
  type?: MediaType;
  search?: string;
  aiIdentifiedOnly?: boolean;
}

export interface SpecimenPatch {
  title?: string;
  notes?: string;
  aiAnalysis?: AIAnalysis;
  chatHistory?: ChatMessage[];
  questLinks?: Array<{ questId: string; stepId: string }>;
}

export interface CustomQuestInput {
  id?: string;
  title: string;
  description: string;
  badgeEmoji: string;
  badgeLabel: string;
  category?: QuestCategory;
  difficulty?: QuestDifficulty;
  estimatedMinutes?: number;
  tags?: string[];
  safetyNote?: string;
  author?: string;
  source?: QuestSource;
  packId?: string;
  version?: number;
  steps: Array<{
    id?: string;
    prompt: string;
    hint: string;
    sampleObjective?: string;
    magnificationTip?: string;
    lightingTip?: string;
    discussionQuestion?: string;
    referenceImageUrl?: string;
    required?: boolean;
  }>;
}

export interface QuestCompletionInput {
  questId: string;
  stepId: string;
  completed: boolean;
  specimenId?: string;
  verifiedByAI?: boolean;
}

export interface StorageProvider {
  readonly kind: 'local' | 'cloud';
  getWorkspaceInfo(): Promise<WorkspaceInfo>;
  setWorkspaceFolder(folderPath: string): Promise<WorkspaceInfo>;
  savePhoto(input: SavePhotoInput): Promise<Specimen>;
  saveVideo(input: SaveVideoInput): Promise<Specimen>;
  listSpecimens(filter?: SpecimenFilter): Promise<Specimen[]>;
  getSpecimen(id: string): Promise<Specimen | null>;
  updateSpecimen(id: string, patch: SpecimenPatch): Promise<Specimen>;
  deleteSpecimen(id: string): Promise<void>;
  listQuests(): Promise<QuestWithProgress[]>;
  saveCustomQuest(quest: CustomQuestInput): Promise<Quest>;
  deleteCustomQuest(questId: string): Promise<void>;
  setQuestStepCompletion(input: QuestCompletionInput): Promise<QuestWithProgress>;
}
