import {
  DEFAULT_MODELS,
  MAX_CURATED_MODELS_PER_PROVIDER,
  curateProviderModels,
  isRecommendedModel,
  t as translateKey,
  type AIModelOption,
  type AppSettingsView,
  type BYOKProviderKind,
  type SupportedLocale
} from '@max-scope/core';

export interface ProviderMeta {
  id: BYOKProviderKind;
  name: string;
  subtitle: string;
  placeholder: string;
}

export const PROVIDER_LIST: readonly ProviderMeta[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    subtitle: 'Claude',
    placeholder: 'sk-ant-...'
  },
  {
    id: 'gemini',
    name: 'Google',
    subtitle: 'Gemini',
    placeholder: 'AIza...'
  },
  {
    id: 'openai',
    name: 'OpenAI',
    subtitle: 'GPT',
    placeholder: 'sk-...'
  }
];

export const OPENAI_MICROSCOPE_TIP =
  'Tip: Anthropic (Opus / Sonnet) and Google (Gemini) scored highest on microscope slides.';

const PIN_PATTERN = /^\d{4}$/;

export interface GroupedModelsForPicker {
  recommended: AIModelOption[];
  other: AIModelOption[];
}

export interface PinValidationResult {
  valid: boolean;
  error?: string;
}

export interface StorageSummaryStats {
  total: number;
  photos: number;
  videos: number;
  aiIdentified: number;
}

export function getProviderMeta(provider: BYOKProviderKind): ProviderMeta {
  return PROVIDER_LIST.find((item) => item.id === provider) ?? PROVIDER_LIST[0];
}

/**
 * Curates a provider's model list down to at most `maxCount` (default 6) and splits
 * it into `recommended` and `other` groups for the Settings model picker.
 */
export function groupModelsForPicker(
  provider: BYOKProviderKind,
  models: readonly AIModelOption[],
  maxCount = MAX_CURATED_MODELS_PER_PROVIDER
): GroupedModelsForPicker {
  const curated = curateProviderModels(provider, models, maxCount);
  const recommended: AIModelOption[] = [];
  const other: AIModelOption[] = [];

  for (const model of curated) {
    if (model.recommended || isRecommendedModel(provider, model.id)) {
      recommended.push({ ...model, recommended: true });
    } else {
      other.push({ id: model.id, label: model.label });
    }
  }

  return { recommended, other };
}

/**
 * Formats the unmistakable active-provider summary strip at the top of AI Provider
 * settings, e.g. `Using Anthropic · claude-opus-5-6`.
 */
export function formatActiveProviderBanner(
  settings: AppSettingsView,
  providerOverride?: BYOKProviderKind,
  modelOverride?: string,
  locale: SupportedLocale = 'en'
): string {
  const provider = providerOverride ?? settings.activeProvider;
  const meta = getProviderMeta(provider);
  const rawModel = modelOverride ?? settings.models[provider];
  const model = rawModel.trim() || DEFAULT_MODELS[provider];

  if (settings.apiKeys[provider]?.configured) {
    return translateKey(locale, 'settings.usingProviderBanner', {
      provider: meta.name,
      model
    });
  }
  return translateKey(locale, 'settings.mobileNoKeyBanner', { provider: meta.name });
}

export function sanitizePinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 4);
}

export function validatePinEntry(
  pin: string,
  locale: SupportedLocale = 'en'
): PinValidationResult {
  if (!PIN_PATTERN.test(pin)) {
    return { valid: false, error: translateKey(locale, 'settings.pinMustBe4Digits') };
  }
  return { valid: true };
}

export function validateNewPinPair(
  pin: string,
  confirmPin: string,
  locale: SupportedLocale = 'en'
): PinValidationResult {
  const pinCheck = validatePinEntry(pin, locale);
  if (!pinCheck.valid) {
    return pinCheck;
  }
  if (pin !== confirmPin) {
    return { valid: false, error: translateKey(locale, 'settings.pinsDoNotMatch') };
  }
  return { valid: true };
}

/**
 * Fail-closed gate for Settings access whenever Parent/Teacher PIN is enabled.
 */
export function shouldGateSettingsAccess(
  settings: Pick<AppSettingsView, 'pinEnabled'>,
  isPinUnlocked: boolean
): boolean {
  return settings.pinEnabled && !isPinUnlocked;
}

export function getStorageSummaryStats(
  specimens: ReadonlyArray<{ type: 'photo' | 'video'; aiAnalysis?: unknown }>
): StorageSummaryStats {
  let photos = 0;
  let videos = 0;
  let aiIdentified = 0;

  for (const specimen of specimens) {
    if (specimen.type === 'video') {
      videos += 1;
    } else {
      photos += 1;
    }
    if (specimen.aiAnalysis) {
      aiIdentified += 1;
    }
  }

  return {
    total: specimens.length,
    photos,
    videos,
    aiIdentified
  };
}

export function formatSettingsError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  if (typeof err === 'string' && err.trim().length > 0) {
    return err.trim();
  }
  return fallback;
}
