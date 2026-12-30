import { describe, expect, it } from 'vitest';
import {
  QuestSourceENUM,
  STARTER_QUESTS_V2,
  SUPPORTED_LOCALE_METADATA,
  SupportedLocaleENUM,
  getLocaleMetadata,
  getLocalizedStarterQuestsV2,
  localizeQuestV2,
  resolveSupportedLocale,
  type QuestV2,
} from '../src/index.js';

describe('shared-dto i18n', () => {
  it('exposes metadata for all 10 supported locales with RTL for ar and ur', () => {
    expect(SUPPORTED_LOCALE_METADATA).toHaveLength(10);
    const codes = SUPPORTED_LOCALE_METADATA.map((m) => m.code);
    for (const locale of Object.values(SupportedLocaleENUM)) {
      expect(codes).toContain(locale);
    }

    for (const meta of SUPPORTED_LOCALE_METADATA) {
      if (meta.code === SupportedLocaleENUM.AR || meta.code === SupportedLocaleENUM.UR) {
        expect(meta.dir).toBe('rtl');
      } else {
        expect(meta.dir).toBe('ltr');
      }
    }

    expect(getLocaleMetadata('ar-SA').dir).toBe('rtl');
    expect(getLocaleMetadata('ur-PK').dir).toBe('rtl');
    expect(getLocaleMetadata('fr-FR').code).toBe(SupportedLocaleENUM.FR);
  });

  it('resolves regional locale tags and falls back to en', () => {
    expect(resolveSupportedLocale('zh-CN')).toBe(SupportedLocaleENUM.ZH);
    expect(resolveSupportedLocale('pt_BR')).toBe(SupportedLocaleENUM.PT);
    expect(resolveSupportedLocale('ar-SA')).toBe(SupportedLocaleENUM.AR);
    expect(resolveSupportedLocale('ur-PK')).toBe(SupportedLocaleENUM.UR);
    expect(resolveSupportedLocale('es-MX')).toBe(SupportedLocaleENUM.ES);
    expect(resolveSupportedLocale('de-DE')).toBe(SupportedLocaleENUM.EN);
    expect(resolveSupportedLocale('')).toBe(SupportedLocaleENUM.EN);
    expect(resolveSupportedLocale(undefined)).toBe(SupportedLocaleENUM.EN);
    expect(resolveSupportedLocale(null)).toBe(SupportedLocaleENUM.EN);
  });

  it('localizes all 12 built-in packs and 48 steps across all 10 locales', () => {
    const english = getLocalizedStarterQuestsV2(SupportedLocaleENUM.EN);
    expect(english).toHaveLength(12);

    for (const locale of Object.values(SupportedLocaleENUM)) {
      const localized = getLocalizedStarterQuestsV2(locale);
      expect(localized).toHaveLength(12);
      let totalSteps = 0;

      for (let i = 0; i < STARTER_QUESTS_V2.length; i += 1) {
        const base = STARTER_QUESTS_V2[i];
        const q = localized[i];

        expect(q.id).toBe(base.id);
        expect(q.builtIn).toBe(true);
        expect(q.title.trim().length).toBeGreaterThan(0);
        expect(q.description.trim().length).toBeGreaterThan(0);
        expect(q.badgeLabel.trim().length).toBeGreaterThan(0);

        if (base.safetyNote) {
          expect(q.safetyNote?.trim().length, `${locale}:${q.id}:safetyNote`).toBeGreaterThan(0);
        }

        if (locale !== SupportedLocaleENUM.EN) {
          expect(q.title, `${locale}:${q.id}:title`).not.toBe(base.title);
          expect(q.description, `${locale}:${q.id}:description`).not.toBe(base.description);
        }

        expect(q.steps).toHaveLength(base.steps.length);
        for (let s = 0; s < base.steps.length; s += 1) {
          const baseStep = base.steps[s];
          const step = q.steps[s];
          totalSteps += 1;

          expect(step.id).toBe(baseStep.id);
          expect(step.prompt.trim().length, `${locale}:${q.id}:${step.id}:prompt`).toBeGreaterThan(0);
          expect(step.hint.trim().length, `${locale}:${q.id}:${step.id}:hint`).toBeGreaterThan(0);
          expect(
            step.magnificationTip?.trim().length,
            `${locale}:${q.id}:${step.id}:magnificationTip`,
          ).toBeGreaterThan(0);
          expect(
            step.lightingTip?.trim().length,
            `${locale}:${q.id}:${step.id}:lightingTip`,
          ).toBeGreaterThan(0);
          expect(
            step.discussionQuestion?.trim().length,
            `${locale}:${q.id}:${step.id}:discussionQuestion`,
          ).toBeGreaterThan(0);

          if (locale !== SupportedLocaleENUM.EN) {
            expect(step.prompt, `${locale}:${q.id}:${step.id}:prompt`).not.toBe(baseStep.prompt);
            expect(step.hint, `${locale}:${q.id}:${step.id}:hint`).not.toBe(baseStep.hint);
          }
        }
      }

      expect(totalSteps).toBe(48);
    }
  });

  it('leaves custom non-built-in quests untouched', () => {
    const custom: QuestV2 = {
      id: 'custom-rock-hunt',
      title: 'My Custom Rock Hunt',
      description: 'Teacher written quest',
      badgeEmoji: '🪨',
      badgeLabel: 'Rock Star',
      builtIn: false,
      source: QuestSourceENUM.CLOUD_ORG,
      steps: [
        {
          id: 'step-1',
          prompt: 'Find a shiny pebble',
          hint: 'Use bright light',
        },
      ],
    };

    const result = localizeQuestV2(custom, SupportedLocaleENUM.AR);
    expect(result).toBe(custom);
    expect(result.title).toBe('My Custom Rock Hunt');
  });
});
