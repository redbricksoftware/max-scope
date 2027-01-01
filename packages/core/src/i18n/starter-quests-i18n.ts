import { STARTER_QUESTS } from '../starter-quests';
import type { Quest, QuestWithProgress } from '../types';
import { AR_STARTER_QUESTS_V2 } from './starter-quests-v2/ar';
import { BN_STARTER_QUESTS_V2 } from './starter-quests-v2/bn';
import { ES_STARTER_QUESTS_V2 } from './starter-quests-v2/es';
import { FR_STARTER_QUESTS_V2 } from './starter-quests-v2/fr';
import { HI_STARTER_QUESTS_V2 } from './starter-quests-v2/hi';
import { PT_STARTER_QUESTS_V2 } from './starter-quests-v2/pt';
import { RU_STARTER_QUESTS_V2 } from './starter-quests-v2/ru';
import type {
  QuestStepTranslationV2,
  QuestTranslationV2,
  StarterQuestTranslationsV2
} from './starter-quests-v2/types';
import { UR_STARTER_QUESTS_V2 } from './starter-quests-v2/ur';
import { ZH_STARTER_QUESTS_V2 } from './starter-quests-v2/zh';
import type { SupportedLocale } from './types';

export type QuestStepTranslation = QuestStepTranslationV2;
export type QuestTranslation = QuestTranslationV2;

type NonEnglishLocale = Exclude<SupportedLocale, 'en'>;

export const STARTER_QUEST_TRANSLATIONS: Record<NonEnglishLocale, StarterQuestTranslationsV2> = {
  zh: ZH_STARTER_QUESTS_V2,
  hi: HI_STARTER_QUESTS_V2,
  es: ES_STARTER_QUESTS_V2,
  ar: AR_STARTER_QUESTS_V2,
  fr: FR_STARTER_QUESTS_V2,
  bn: BN_STARTER_QUESTS_V2,
  pt: PT_STARTER_QUESTS_V2,
  ru: RU_STARTER_QUESTS_V2,
  ur: UR_STARTER_QUESTS_V2
};

/**
 * Returns a localized copy of a built-in quest. Custom quests (`builtIn === false`)
 * are returned untouched so teacher/user-written copy is never overwritten.
 */
export function localizeQuest(quest: Quest, locale: SupportedLocale): Quest {
  if (!quest.builtIn || locale === 'en') {
    return quest;
  }
  const translated = STARTER_QUEST_TRANSLATIONS[locale]?.[quest.id];
  if (!translated) {
    return quest;
  }
  return {
    ...quest,
    title: translated.title,
    description: translated.description,
    badgeLabel: translated.badgeLabel,
    ...(translated.safetyNote !== undefined ? { safetyNote: translated.safetyNote } : {}),
    steps: quest.steps.map((step) => {
      const stepTranslation = translated.steps[step.id];
      if (!stepTranslation) {
        return step;
      }
      return {
        ...step,
        prompt: stepTranslation.prompt,
        hint: stepTranslation.hint,
        ...(stepTranslation.magnificationTip !== undefined
          ? { magnificationTip: stepTranslation.magnificationTip }
          : {}),
        ...(stepTranslation.lightingTip !== undefined
          ? { lightingTip: stepTranslation.lightingTip }
          : {}),
        ...(stepTranslation.discussionQuestion !== undefined
          ? { discussionQuestion: stepTranslation.discussionQuestion }
          : {})
      };
    })
  };
}

/**
 * Localizes a `QuestWithProgress` while preserving all progress records, mastery metadata, and IDs.
 */
export function localizeQuestWithProgress(
  quest: QuestWithProgress,
  locale: SupportedLocale
): QuestWithProgress {
  if (!quest.builtIn || locale === 'en') {
    return quest;
  }
  const localized = localizeQuest(quest, locale);
  return {
    ...quest,
    title: localized.title,
    description: localized.description,
    badgeLabel: localized.badgeLabel,
    ...(localized.safetyNote !== undefined ? { safetyNote: localized.safetyNote } : {}),
    steps: localized.steps
  };
}

/**
 * Returns all 12 built-in local starter quests localized for the specified locale.
 */
export function getLocalizedStarterQuests(locale: SupportedLocale): Quest[] {
  return STARTER_QUESTS.map((quest) => localizeQuest(quest, locale));
}
