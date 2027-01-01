import type { LocaleInfo, SupportedLocale, TextDirection } from './i18n/types';

export type { LocaleInfo, SupportedLocale, TextDirection };

export type AgeLevel = '6-9' | '10-13' | '14+';

export type BYOKProviderKind = 'anthropic' | 'gemini' | 'openai';

export type AIProviderKind = BYOKProviderKind | 'hosted';

export interface AIModelOption {
  id: string;
  label: string;
  recommended?: boolean;
}

export const DEFAULT_MODELS: Record<BYOKProviderKind, string> = {
  anthropic: 'claude-opus-5-6',
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-6.3-astra'
};

export const FALLBACK_MODELS: Record<BYOKProviderKind, readonly AIModelOption[]> = {
  anthropic: [
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', recommended: true },
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', recommended: true },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
    { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' }
  ],
  gemini: [
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', recommended: true },
    { id: 'gemini-pro-latest', label: 'Gemini Pro Latest', recommended: true },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Fastest)' },
    { id: 'gemini-flash-latest', label: 'Gemini Flash Latest' },
    { id: 'gemini-4-neon', label: 'Gemini 4 Neon' }
  ],
  openai: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
    { id: 'gpt-4o', label: 'GPT-4o' }
  ]
};

export interface ApiKeyStatus {
  configured: boolean;
  last4?: string;
}

export interface AppSettingsView {
  workspacePath: string;
  workspaceName: string;
  ageLevel: AgeLevel;
  language: SupportedLocale;
  activeProvider: BYOKProviderKind;
  models: Record<BYOKProviderKind, string>;
  apiKeys: Record<BYOKProviderKind, ApiKeyStatus>;
  pinEnabled: boolean;
  safeStorageAvailable: boolean;
}

export interface CameraViewportState {
  zoom: number;
  panX: number;
  panY: number;
  centerX: number;
  centerY: number;
  crosshairVisible: boolean;
  setCenterMode: boolean;
}

export type MediaType = 'photo' | 'video';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export type AIConfidence = 'high' | 'medium' | 'low';

export interface AIAnalysis {
  provider: BYOKProviderKind;
  model: string;
  ageLevel: AgeLevel;
  language?: SupportedLocale;
  title: string;
  identification: string;
  confidence: AIConfidence;
  summary: string;
  coolFacts: string[];
  lookCloser: string[];
  userGuess?: string;
  guessFeedback?: string;
  guessCorrect?: boolean;
  revealed: boolean;
  analyzedAt: string;
}

export interface Specimen {
  id: string;
  type: MediaType;
  fileName: string;
  thumbnailFileName?: string;
  mimeType: string;
  width: number;
  height: number;
  durationMs?: number;
  createdAt: string;
  title: string;
  notes: string;
  aiAnalysis?: AIAnalysis;
  chatHistory: ChatMessage[];
  questLinks: Array<{ questId: string; stepId: string }>;
}

export interface WorkspaceInfo {
  folderPath: string;
  folderName: string;
  mediaDir: string;
  dataFilePath: string;
  specimenCount: number;
}

export type QuestCategory =
  | 'kitchen'
  | 'nature'
  | 'materials'
  | 'craft'
  | 'water'
  | 'earth'
  | 'biology'
  | 'tech'
  | 'forensics'
  | 'optics'
  | 'custom';

export type QuestDifficulty = 'all' | AgeLevel;

export type QuestSource =
  | 'built-in'
  | 'local-custom'
  | 'imported'
  | 'cloud-org'
  | 'cloud-library';

export interface QuestStep {
  id: string;
  prompt: string;
  hint: string;
  sampleObjective?: string;
  magnificationTip?: string;
  lightingTip?: string;
  discussionQuestion?: string;
  referenceImageUrl?: string;
  required?: boolean;
}

export interface Quest {
  id: string;
  title: string;
  description: string;
  badgeEmoji: string;
  badgeLabel: string;
  builtIn: boolean;
  steps: QuestStep[];
  category?: QuestCategory;
  difficulty?: QuestDifficulty;
  estimatedMinutes?: number;
  tags?: string[];
  safetyNote?: string;
  author?: string;
  source?: QuestSource;
  packId?: string;
  version?: number;
  updatedAt?: string;
}

export interface QuestStepProgress {
  completed: boolean;
  completedAt?: string;
  specimenId?: string;
  verifiedByAI?: boolean;
}

export interface QuestWithProgress extends Quest {
  progress: Record<string, QuestStepProgress>;
  completedStepCount: number;
  isComplete: boolean;
  isMastered?: boolean;
  requiredStepCount?: number;
  completedRequiredStepCount?: number;
  bonusStepCount?: number;
  completedBonusStepCount?: number;
}

export interface ActiveQuestStepRef {
  questId: string;
  questTitle: string;
  stepId: string;
  stepPrompt: string;
}
