import type { AIConfidence, AIModelOption, AIProviderKind, AgeLevel, ChatMessage } from '../types';

export interface IdentifyRequest {
  imageBase64: string;
  mimeType: string;
  ageLevel: AgeLevel;
  userGuess?: string;
}

export interface IdentifyResponse {
  title: string;
  identification: string;
  confidence: AIConfidence;
  summary: string;
  coolFacts: string[];
  lookCloser: string[];
  guessFeedback?: string;
  guessCorrect?: boolean;
}

export interface FollowUpRequest {
  specimenTitle: string;
  analysisSummary: string;
  history: ChatMessage[];
  question: string;
  ageLevel: AgeLevel;
  imageBase64?: string;
  mimeType?: string;
}

export interface FollowUpResponse {
  reply: string;
}

export interface QuestVerifyRequest {
  imageBase64: string;
  mimeType: string;
  questTitle: string;
  stepPrompt: string;
  ageLevel: AgeLevel;
}

export interface QuestVerifyResponse {
  matches: boolean;
  feedback: string;
  confidence: AIConfidence;
}

export interface AIProvider {
  readonly kind: AIProviderKind;
  identifySpecimen(req: IdentifyRequest): Promise<IdentifyResponse>;
  followUpChat(req: FollowUpRequest): Promise<FollowUpResponse>;
  verifyQuestStep(req: QuestVerifyRequest): Promise<QuestVerifyResponse>;
  testConnection(): Promise<{ ok: boolean; error?: string }>;
  listModels(): Promise<AIModelOption[]>;
}
