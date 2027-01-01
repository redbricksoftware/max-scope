import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  STARTER_QUESTS,
  SUPPORTED_LOCALES,
  SUPPORTED_LOCALE_CODES,
  TRANSLATIONS,
  buildFollowUpSystemPrompt,
  buildLanguageGuidance,
  buildSystemPrompt,
  createTranslator,
  detectDeviceLocale,
  en,
  formatLocalizedDate,
  formatLocalizedNumber,
  getLocaleInfo,
  getLocalizedStarterQuests,
  getSpecimenDisplayTitle,
  isRtlLocale,
  isSupportedLocale,
  localizeQuest,
  localizeQuestWithProgress,
  resolveSupportedLocale,
  t,
  type Quest,
  type QuestWithProgress,
  type Specimen
} from '@max-scope/core';

function extractPlaceholders(str: string): string[] {
  const matches = str.match(/\{([a-zA-Z0-9_]+)\}/g) ?? [];
  return [...new Set(matches)].sort();
}

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor);
  } else {
    delete (globalThis as { navigator?: unknown }).navigator;
  }
});

describe('@max-scope/core i18n engine', () => {
  it('defines the top 10 global languages with accurate RTL metadata', () => {
    expect(DEFAULT_LOCALE).toBe('en');
    expect(SUPPORTED_LOCALES).toHaveLength(10);
    expect(SUPPORTED_LOCALE_CODES).toEqual([
      'en',
      'zh',
      'hi',
      'es',
      'ar',
      'fr',
      'bn',
      'pt',
      'ru',
      'ur'
    ]);

    for (const locale of SUPPORTED_LOCALE_CODES) {
      expect(isSupportedLocale(locale)).toBe(true);
      expect(getLocaleInfo(locale).code).toBe(locale);
      expect(isRtlLocale(locale)).toBe(locale === 'ar' || locale === 'ur');
    }
    expect(isSupportedLocale('xx')).toBe(false);
    expect(isSupportedLocale(null)).toBe(false);
  });

  it('resolves BCP-47 locale tags and arrays with fallback to English', () => {
    expect(resolveSupportedLocale('zh-CN')).toBe('zh');
    expect(resolveSupportedLocale('zh_Hans_SG')).toBe('zh');
    expect(resolveSupportedLocale('pt-BR')).toBe('pt');
    expect(resolveSupportedLocale('ES-mx')).toBe('es');
    expect(resolveSupportedLocale('ar-SA')).toBe('ar');
    expect(resolveSupportedLocale('ur-PK')).toBe('ur');
    expect(resolveSupportedLocale(['de-DE', 'fr-CA', 'en-US'])).toBe('fr');
    expect(resolveSupportedLocale(['ja-JP', 'ko-KR'])).toBe('en');
    expect(resolveSupportedLocale('')).toBe('en');
    expect(resolveSupportedLocale(undefined)).toBe('en');
  });

  it('detects device locale from navigator.languages, navigator.language, or falls back safely', () => {
    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: ['xx-XX', 'bn-BD'], language: 'en-US' },
      configurable: true
    });
    expect(detectDeviceLocale()).toBe('bn');

    Object.defineProperty(globalThis, 'navigator', {
      value: { languages: [], language: 'ru-RU' },
      configurable: true
    });
    expect(detectDeviceLocale()).toBe('ru');

    Object.defineProperty(globalThis, 'navigator', {
      get() {
        throw new Error('blocked');
      },
      configurable: true
    });
    expect(isSupportedLocale(detectDeviceLocale())).toBe(true);
  });

  it('has complete non-empty keys and exact placeholder parity across all 10 locales', () => {
    const enKeys = Object.keys(en) as Array<keyof typeof en>;
    expect(enKeys.length).toBeGreaterThan(200);

    for (const locale of SUPPORTED_LOCALE_CODES) {
      const dict = TRANSLATIONS[locale];
      expect(Object.keys(dict).sort()).toEqual([...enKeys].sort());

      for (const key of enKeys) {
        const value = dict[key];
        expect(typeof value).toBe('string');
        expect(value.trim().length).toBeGreaterThan(0);
        expect(extractPlaceholders(value), `${locale}:${key}`).toEqual(
          extractPlaceholders(en[key])
        );
      }

      if (locale !== 'en') {
        expect(dict['nav.live'], `${locale}:nav.live`).not.toBe(en['nav.live']);
        expect(dict['nav.notebook'], `${locale}:nav.notebook`).not.toBe(en['nav.notebook']);
        expect(dict['nav.quests'], `${locale}:nav.quests`).not.toBe(en['nav.quests']);
        expect(dict['nav.settings'], `${locale}:nav.settings`).not.toBe(en['nav.settings']);
      }
    }
  });

  it('interpolates parameters, keeps missing placeholders intact, and falls back to English', () => {
    expect(t('en', 'notebook.specimenCountOther', { count: 7 })).toBe('7 saved specimens');
    expect(t('es', 'notebook.specimenCountOther', { count: 3 })).toBe('3 muestras guardadas');
    expect(t('en', 'notebook.specimenCountOther')).toBe('{count} saved specimens');
    expect(t('en', 'common.save', { unused: 1 })).toBe('Save');

    const tr = createTranslator('fr');
    expect(tr('nav.settings')).toBe('Réglages');

    // Runtime unknown locale falls back to English.
    expect(t('zz' as never, 'nav.settings')).toBe('Settings');
  });

  it('formats dates and numbers cleanly across locales', () => {
    const invalid = formatLocalizedDate('not-a-date', 'es');
    expect(invalid).toBe('not-a-date');
    expect(formatLocalizedDate(new Date('invalid'), 'es')).toBe('');

    const formatted = formatLocalizedDate('2026-12-27T12:00:00.000Z', 'fr');
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatLocalizedNumber(1234, 'en')).toBe('1,234');
    expect(formatLocalizedNumber(42, 'ar').length).toBeGreaterThan(0);
  });

  it('localizes all 12 built-in starter quests and 48 steps (including safety notes & tips) across all 10 locales while leaving custom quests untouched', () => {
    for (const locale of SUPPORTED_LOCALE_CODES) {
      const quests = getLocalizedStarterQuests(locale);
      expect(quests).toHaveLength(STARTER_QUESTS.length);

      for (let i = 0; i < STARTER_QUESTS.length; i += 1) {
        const original = STARTER_QUESTS[i];
        const localized = quests[i];
        expect(localized.id).toBe(original.id);
        expect(localized.steps).toHaveLength(original.steps.length);
        expect(localized.title.trim().length).toBeGreaterThan(0);
        expect(localized.description.trim().length).toBeGreaterThan(0);
        expect(localized.badgeLabel.trim().length).toBeGreaterThan(0);

        if (original.safetyNote) {
          expect(localized.safetyNote?.trim().length).toBeGreaterThan(0);
        }

        if (locale !== 'en') {
          expect(localized.title).not.toBe(original.title);
          if (original.safetyNote) {
            expect(localized.safetyNote).not.toBe(original.safetyNote);
          }
          for (let j = 0; j < original.steps.length; j += 1) {
            expect(localized.steps[j].id).toBe(original.steps[j].id);
            expect(localized.steps[j].prompt).not.toBe(original.steps[j].prompt);
            expect(localized.steps[j].hint.trim().length).toBeGreaterThan(0);
            expect(localized.steps[j].magnificationTip?.trim().length).toBeGreaterThan(0);
            expect(localized.steps[j].lightingTip?.trim().length).toBeGreaterThan(0);
            expect(localized.steps[j].discussionQuestion?.trim().length).toBeGreaterThan(0);
          }
        }
      }
    }

    const customQuest: Quest = {
      id: 'custom-rocks',
      title: 'My Rocks',
      description: 'Custom classroom quest',
      badgeEmoji: '🪨',
      badgeLabel: 'Rock Star',
      builtIn: false,
      steps: [{ id: 's1', prompt: 'Find granite', hint: 'Look for speckles' }]
    };
    expect(localizeQuest(customQuest, 'es')).toBe(customQuest);

    const questWithProgress: QuestWithProgress = {
      ...STARTER_QUESTS[0],
      progress: { 'kitchen-crystals': { completed: true, verifiedByAI: true } },
      completedStepCount: 1,
      isComplete: false
    };
    const localizedWithProgress = localizeQuestWithProgress(questWithProgress, 'ar');
    expect(localizedWithProgress.progress).toEqual(questWithProgress.progress);
    expect(localizedWithProgress.completedStepCount).toBe(1);
    expect(localizedWithProgress.title).not.toBe(questWithProgress.title);
    expect(localizeQuestWithProgress(questWithProgress, 'en')).toBe(questWithProgress);
  });

  it('localizes getSpecimenDisplayTitle mystery and untitled fallbacks', () => {
    const mystery: Specimen = {
      id: 's1',
      type: 'photo',
      fileName: 's1.jpg',
      mimeType: 'image/jpeg',
      width: 640,
      height: 480,
      createdAt: '2026-12-27T00:00:00.000Z',
      title: '',
      notes: '',
      chatHistory: [],
      questLinks: [],
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '6-9',
        title: 'Salt',
        identification: 'NaCl',
        confidence: 'high',
        summary: 'Cubes',
        coolFacts: [],
        lookCloser: [],
        revealed: false,
        analyzedAt: '2026-12-27T00:00:00.000Z'
      }
    };
    expect(getSpecimenDisplayTitle(mystery)).toBe('Mystery Specimen');
    expect(getSpecimenDisplayTitle(mystery, 'es')).toBe('Muestra misteriosa');
    expect(getSpecimenDisplayTitle(mystery, 'ar')).toBe('عينة غامضة');

    const untitled: Specimen = { ...mystery, aiAnalysis: undefined };
    expect(getSpecimenDisplayTitle(untitled, 'fr')).toBe('Échantillon sans titre');
  });

  it('adds output-language guidance to AI prompts for non-English locales while preserving English JSON key instructions', () => {
    expect(buildLanguageGuidance('en')).toBeNull();
    expect(buildSystemPrompt('6-9', 'en')).not.toContain('Response Language:');

    for (const locale of SUPPORTED_LOCALE_CODES) {
      if (locale === 'en') continue;
      const info = getLocaleInfo(locale);
      const sys = buildSystemPrompt('10-13', locale);
      expect(sys).toContain(info.englishName);
      expect(sys).toContain(info.bcp47);
      expect(sys).toContain('keep all JSON property names');
      expect(sys).toContain('Safety & Prompt-Injection Defense:');

      const followUp = buildFollowUpSystemPrompt('14+', 'Leaf', 'Green veins', locale);
      expect(followUp).toContain(info.englishName);
    }
  });

  it('covers locale-utils, translator, and localizeQuest fallback branches', () => {
    expect(resolveSupportedLocale(null)).toBe('en');
    expect(resolveSupportedLocale(['', 'xx-YY', 'fr_CA'])).toBe('fr');
    expect(resolveSupportedLocale(['xx-YY'])).toBe('en');
    expect(resolveSupportedLocale([42 as unknown as string, 'es-ES'])).toBe('es');
    expect(getLocaleInfo('xx' as never).code).toBe('en');

    // detectDeviceLocale fallback through Intl and when Intl throws
    const origIntl = Intl.DateTimeFormat;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: { languages: ['xx-XX'], language: 'xx-YY' },
        configurable: true
      });
      Intl.DateTimeFormat = (() => ({
        resolvedOptions: () => ({ locale: 'pt-BR' })
      })) as unknown as typeof Intl.DateTimeFormat;
      expect(detectDeviceLocale()).toBe('pt');

      Intl.DateTimeFormat = (() => {
        throw new Error('no intl');
      }) as unknown as typeof Intl.DateTimeFormat;
      expect(detectDeviceLocale()).toBe('en');
    } finally {
      Intl.DateTimeFormat = origIntl;
    }

    const customDate = formatLocalizedDate(new Date('2026-12-27T12:00:00.000Z'), 'en', {
      year: 'numeric'
    });
    expect(customDate).toContain('2026');
    expect(formatLocalizedNumber(12.345, 'en', { maximumFractionDigits: 1 })).toBe('12.3');

    // Unknown key fallback
    expect(t('en', 'missing.key' as never)).toBe('missing.key');

    // Unknown built-in quest ID and unknown step ID inside known built-in quest
    const unknownBuiltIn: Quest = {
      ...STARTER_QUESTS[0],
      id: 'unknown-quest',
      builtIn: true
    };
    expect(localizeQuest(unknownBuiltIn, 'es')).toBe(unknownBuiltIn);

    const questWithUnknownStep: Quest = {
      ...STARTER_QUESTS[0],
      steps: [
        ...STARTER_QUESTS[0].steps,
        { id: 'unknown-step', prompt: 'Original prompt', hint: 'Original hint' }
      ]
    };
    const localized = localizeQuest(questWithUnknownStep, 'es');
    expect(localized.steps[localized.steps.length - 1]).toEqual({
      id: 'unknown-step',
      prompt: 'Original prompt',
      hint: 'Original hint'
    });
  });
});
