export interface QuestStepTranslationV2 {
  prompt: string;
  hint: string;
  magnificationTip?: string;
  lightingTip?: string;
  discussionQuestion?: string;
}

export interface QuestTranslationV2 {
  title: string;
  description: string;
  badgeLabel: string;
  safetyNote?: string;
  steps: Record<string, QuestStepTranslationV2>;
}

export type StarterQuestTranslationsV2 = Record<string, QuestTranslationV2>;
