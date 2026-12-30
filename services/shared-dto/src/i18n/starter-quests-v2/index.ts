import { SupportedLocaleENUM } from '../../enums/index.js';
import { STARTER_QUESTS_V2, type QuestV2 } from '../../starter-quests.js';
import { resolveSupportedLocale } from '../locales.js';
import { AR_STARTER_QUESTS_V2 } from './ar.js';
import { BN_STARTER_QUESTS_V2 } from './bn.js';
import { ES_STARTER_QUESTS_V2 } from './es.js';
import { FR_STARTER_QUESTS_V2 } from './fr.js';
import { HI_STARTER_QUESTS_V2 } from './hi.js';
import { PT_STARTER_QUESTS_V2 } from './pt.js';
import { RU_STARTER_QUESTS_V2 } from './ru.js';
import type { StarterQuestTranslationsV2 } from './types.js';
import { UR_STARTER_QUESTS_V2 } from './ur.js';
import { ZH_STARTER_QUESTS_V2 } from './zh.js';

export type {
  QuestStepTranslationV2,
  QuestTranslationV2,
  StarterQuestTranslationsV2,
} from './types.js';

const TRANSLATIONS_BY_LOCALE: Record<
  Exclude<SupportedLocaleENUM, SupportedLocaleENUM.EN>,
  StarterQuestTranslationsV2
> = {
  [SupportedLocaleENUM.ZH]: ZH_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.HI]: HI_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.ES]: ES_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.AR]: AR_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.FR]: FR_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.BN]: BN_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.PT]: PT_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.RU]: RU_STARTER_QUESTS_V2,
  [SupportedLocaleENUM.UR]: UR_STARTER_QUESTS_V2,
};

export function localizeQuestV2<T extends QuestV2>(quest: T, locale?: string | null): T {
  if (!quest.builtIn) return quest;
  const resolved = resolveSupportedLocale(locale);
  if (resolved === SupportedLocaleENUM.EN) return quest;
  const dict = TRANSLATIONS_BY_LOCALE[resolved];
  const entry = dict?.[quest.id];
  if (!entry) return quest;

  return {
    ...quest,
    title: entry.title,
    description: entry.description,
    badgeLabel: entry.badgeLabel,
    ...(entry.safetyNote !== undefined ? { safetyNote: entry.safetyNote } : {}),
    steps: quest.steps.map((step) => {
      const stepTr = entry.steps[step.id];
      if (!stepTr) return step;
      return {
        ...step,
        prompt: stepTr.prompt,
        hint: stepTr.hint,
        ...(stepTr.magnificationTip !== undefined
          ? { magnificationTip: stepTr.magnificationTip }
          : {}),
        ...(stepTr.lightingTip !== undefined ? { lightingTip: stepTr.lightingTip } : {}),
        ...(stepTr.discussionQuestion !== undefined
          ? { discussionQuestion: stepTr.discussionQuestion }
          : {}),
      };
    }),
  };
}

export function getLocalizedStarterQuestsV2(locale?: string | null): QuestV2[] {
  return STARTER_QUESTS_V2.map((q) => localizeQuestV2(q, locale));
}
