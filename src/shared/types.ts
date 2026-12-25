export type AgeLevel = '6-9' | '10-13' | '14+';

export type BYOKProviderKind = 'anthropic' | 'gemini' | 'openai';

export type AIProviderKind = BYOKProviderKind | 'hosted';

export const DEFAULT_MODELS: Record<BYOKProviderKind, string> = {
  anthropic: 'claude-sonnet-4-20250514',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini'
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
