import type { AIModelOption, BYOKProviderKind } from './types';

export const MAX_CURATED_MODELS_PER_PROVIDER = 6;

export const RECOMMENDED_MODEL_IDS: Record<BYOKProviderKind, readonly string[]> = {
  anthropic: ['claude-opus-5-6', 'claude-sonnet-5-6'],
  gemini: ['gemini-3.8-flash', 'gemini-pro-latest'],
  openai: []
};

export const CURATED_OTHER_MODEL_IDS: Record<BYOKProviderKind, readonly string[]> = {
  anthropic: [
    'claude-haiku-5-5',
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'claude-3-5-haiku-latest'
  ],
  gemini: ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-4-neon', 'gemini-2.0-flash'],
  openai: [
    'gpt-6.3-astra',
    'gpt-4.1',
    'gpt-6.2-sol',
    'gpt-6.1-terra',
    'gpt-4o',
    'gpt-4.1-mini'
  ]
};

const NOISY_MODEL_ID_PATTERN = /(-preview|-exp|-\d{4}-\d{2}-\d{2}|-\d{3}$)/i;

export function isRecommendedModel(provider: BYOKProviderKind, modelId: string): boolean {
  return RECOMMENDED_MODEL_IDS[provider].includes(modelId);
}

function withRecommendedFlag(
  option: AIModelOption,
  recommended: boolean
): AIModelOption {
  if (recommended) {
    return { id: option.id, label: option.label, recommended: true };
  }
  return { id: option.id, label: option.label };
}

/**
 * Deduplicates and curates a provider's live model list down to at most `maxCount`
 * clean options, prioritizing benchmark-recommended models first, then curated
 * alternates, then clean non-preview/non-dated live models as a fallback fill.
 */
export function curateProviderModels(
  provider: BYOKProviderKind,
  rawModels: readonly AIModelOption[],
  maxCount = MAX_CURATED_MODELS_PER_PROVIDER
): AIModelOption[] {
  const byId = new Map<string, AIModelOption>();
  for (const model of rawModels) {
    const id = typeof model?.id === 'string' ? model.id.trim() : '';
    if (!id || byId.has(id)) continue;
    const label =
      typeof model.label === 'string' && model.label.trim().length > 0
        ? model.label.trim()
        : id;
    byId.set(id, { id, label });
  }

  const picked: AIModelOption[] = [];
  const usedIds = new Set<string>();

  for (const id of RECOMMENDED_MODEL_IDS[provider]) {
    if (picked.length >= maxCount) break;
    const match = byId.get(id);
    if (match && !usedIds.has(id)) {
      usedIds.add(id);
      picked.push(withRecommendedFlag(match, true));
    }
  }

  for (const id of CURATED_OTHER_MODEL_IDS[provider]) {
    if (picked.length >= maxCount) break;
    const match = byId.get(id);
    if (match && !usedIds.has(id)) {
      usedIds.add(id);
      picked.push(withRecommendedFlag(match, false));
    }
  }

  if (picked.length < maxCount) {
    const remaining = Array.from(byId.values()).filter((m) => !usedIds.has(m.id));
    const clean = remaining.filter((m) => !NOISY_MODEL_ID_PATTERN.test(m.id));
    const noisy = remaining.filter((m) => NOISY_MODEL_ID_PATTERN.test(m.id));

    for (const candidate of [...clean, ...noisy]) {
      if (picked.length >= maxCount) break;
      usedIds.add(candidate.id);
      picked.push(withRecommendedFlag(candidate, false));
    }
  }

  return picked;
}
