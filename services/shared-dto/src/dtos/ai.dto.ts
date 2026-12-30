import type {
  AgeLevelENUM,
  AiConfidenceENUM,
  HostedAiTierENUM,
  SupportedLocaleENUM,
} from '../enums/index.js';
import type { QuestV2 } from '../starter-quests.js';
import type { ChatMessageDTO } from './specimen.dto.js';

export interface HostedAiModelTierDTO {
  tier: HostedAiTierENUM;
  label: string;
  description: string;
  creditsPerCall: number;
  defaultModel: string;
}

export interface HostedAiModelsResponseDTO {
  tiers: HostedAiModelTierDTO[];
  creditBalanceMicro: string;
  creditBalanceDisplay: string;
  planHardCapActive: boolean;
}

export interface IdentifySpecimenRequestDTO {
  specimenId?: string;
  imageBase64?: string;
  mimeType?: string;
  ageLevel: AgeLevelENUM;
  userGuess?: string;
  tier?: HostedAiTierENUM;
  locale?: SupportedLocaleENUM | string;
}

export interface IdentifySpecimenResponseDTO {
  title: string;
  identification: string;
  confidence: AiConfidenceENUM;
  summary: string;
  coolFacts: string[];
  lookCloser: string[];
  guessFeedback?: string;
  guessCorrect?: boolean;
  provider: string;
  model: string;
  creditsChargedMicro: string;
}

export interface FollowUpRequestDTO {
  specimenTitle: string;
  analysisSummary: string;
  history: ChatMessageDTO[];
  question: string;
  ageLevel: AgeLevelENUM;
  imageBase64?: string;
  mimeType?: string;
  tier?: HostedAiTierENUM;
  locale?: SupportedLocaleENUM | string;
}

export interface FollowUpResponseDTO {
  reply: string;
  provider: string;
  model: string;
  creditsChargedMicro: string;
}

export interface VerifyQuestStepRequestDTO {
  specimenId?: string;
  imageBase64?: string;
  mimeType?: string;
  questId?: string;
  stepId?: string;
  questTitle: string;
  stepPrompt: string;
  sampleObjective?: string;
  ageLevel: AgeLevelENUM;
  tier?: HostedAiTierENUM;
  locale?: SupportedLocaleENUM | string;
}

export interface VerifyQuestStepResponseDTO {
  matches: boolean;
  feedback: string;
  confidence: AiConfidenceENUM;
  provider: string;
  model: string;
  creditsChargedMicro: string;
}

export interface GenerateQuestRequestDTO {
  topic: string;
  ageLevel: AgeLevelENUM;
  stepCount: number;
  supplies?: string;
  tier?: HostedAiTierENUM;
  locale?: SupportedLocaleENUM | string;
}

export interface GenerateQuestResponseDTO {
  quest: QuestV2;
  provider: string;
  model: string;
  creditsChargedMicro: string;
}
