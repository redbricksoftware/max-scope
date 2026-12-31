import type { AgeLevelENUM, AiConfidenceENUM, MediaKindENUM } from '../enums/index.js';

export interface ChatMessageDTO {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface AiAnalysisDTO {
  provider: string;
  model: string;
  ageLevel: AgeLevelENUM;
  title: string;
  identification: string;
  confidence: AiConfidenceENUM;
  summary: string;
  coolFacts: string[];
  lookCloser: string[];
  userGuess?: string;
  guessFeedback?: string;
  guessCorrect?: boolean;
  revealed: boolean;
  analyzedAt: string;
}

export interface SpecimenDTO {
  id: string;
  organizationId: string;
  explorerProfileId?: string | null;
  type: MediaKindENUM.PHOTO | MediaKindENUM.VIDEO;
  mediaObjectId?: string | null;
  thumbnailMediaObjectId?: string | null;
  mediaUrl?: string | null;
  thumbnailUrl?: string | null;
  mimeType: string;
  width: number;
  height: number;
  durationMs?: number | null;
  title: string;
  notes: string;
  aiAnalysis?: AiAnalysisDTO | null;
  chatHistory: ChatMessageDTO[];
  questLinks: Array<{ questId: string; stepId: string }>;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}
