export type AgeLevel = '6-9' | '10-13' | '14+';

export type BYOKProviderKind = 'anthropic' | 'gemini' | 'openai';

export type AIProviderKind = BYOKProviderKind | 'hosted';

export interface AIModelOption {
  id: string;
  label: string;
}

export const DEFAULT_MODELS: Record<BYOKProviderKind, string> = {
  anthropic: 'claude-sonnet-4-20250514',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini'
};

export const FALLBACK_MODELS: Record<BYOKProviderKind, readonly AIModelOption[]> = {
  anthropic: [
    { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 (Default)' },
    { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' },
    { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
    { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' }
  ],
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Default)' },
    { id: 'gemini-pro-latest', label: 'Gemini Pro Latest' },
    { id: 'gemini-flash-latest', label: 'Gemini Flash Latest' },
    { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' }
  ],
  openai: [
    { id: 'gpt-4o-mini', label: 'GPT-4o mini (Default)' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' },
    { id: 'gpt-4.1', label: 'GPT-4.1' },
    { id: 'o4-mini', label: 'o4-mini' }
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

export interface QuestStep {
  id: string;
  prompt: string;
  hint: string;
}

export interface Quest {
  id: string;
  title: string;
  description: string;
  badgeEmoji: string;
  badgeLabel: string;
  builtIn: boolean;
  steps: QuestStep[];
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
}

export interface ActiveQuestStepRef {
  questId: string;
  questTitle: string;
  stepId: string;
  stepPrompt: string;
}
