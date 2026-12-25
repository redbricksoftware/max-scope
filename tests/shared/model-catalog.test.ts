import { describe, expect, it } from 'vitest';
import {
  MAX_CURATED_MODELS_PER_PROVIDER,
  RECOMMENDED_MODEL_IDS,
  curateProviderModels,
  isRecommendedModel
} from '@shared/model-catalog';
import { FALLBACK_MODELS, type BYOKProviderKind } from '@shared/types';

describe('model-catalog', () => {
  it('tags Anthropic Opus 5.6 and Sonnet 5.6 as recommended, orders them first, and caps to 6', () => {
    const raw = [
      { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
      { id: 'claude-3-opus-20240229', label: 'Claude 3 Opus' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
      { id: 'claude-sonnet-5-6', label: 'Duplicate Sonnet' },
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' },
      { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
      { id: 'claude-extra-1', label: 'Extra 1' },
      { id: 'claude-extra-2', label: 'Extra 2' },
      { id: 'claude-extra-3', label: 'Extra 3' }
    ];

    const curated = curateProviderModels('anthropic', raw);
    expect(curated).toHaveLength(MAX_CURATED_MODELS_PER_PROVIDER);
    expect(curated.map((m) => m.id)).toEqual([
      'claude-opus-5-6',
      'claude-sonnet-5-6',
      'claude-haiku-5-5',
      'claude-sonnet-4-20250514',
      'claude-opus-4-20250514',
      'claude-3-5-haiku-latest'
    ]);
    expect(curated[0].recommended).toBe(true);
    expect(curated[1].recommended).toBe(true);
    expect(curated.slice(2).every((m) => m.recommended === undefined)).toBe(true);
  });

  it('tags Gemini 3.8 Flash and Gemini Pro Latest as recommended and drops noisy previews when filling', () => {
    const raw = [
      { id: 'gemini-2.5-pro-preview-06-05', label: 'Gemini 2.5 Pro Preview' },
      { id: 'gemini-2.5-flash-exp', label: 'Gemini 2.5 Flash Exp' },
      { id: 'gemini-pro-latest', label: 'Gemini Pro Latest' },
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
      { id: 'gemini-3.0-001', label: 'Gemini 3.0 001' }
    ];

    const curated = curateProviderModels('gemini', raw);
    expect(curated).toHaveLength(6);
    expect(curated.slice(0, 2)).toEqual([
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', recommended: true },
      { id: 'gemini-pro-latest', label: 'Gemini Pro Latest', recommended: true }
    ]);
    expect(curated.map((m) => m.id)).toEqual([
      'gemini-3.8-flash',
      'gemini-pro-latest',
      'gemini-2.5-flash',
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'gemini-2.5-pro-preview-06-05'
    ]);
  });

  it('tags zero OpenAI models as recommended and prioritizes curated models up to 6', () => {
    const raw = Array.from({ length: 40 }, (_, i) => ({
      id: `gpt-noise-${i}`,
      label: `gpt-noise-${i}`
    })).concat([
      { id: 'gpt-4o', label: 'gpt-4o' },
      { id: 'gpt-4.1', label: 'gpt-4.1' },
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
      { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
      { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' }
    ]);

    const curated = curateProviderModels('openai', raw);
    expect(curated).toHaveLength(6);
    expect(curated.map((m) => m.id)).toEqual([
      'gpt-6.3-astra',
      'gpt-4.1',
      'gpt-6.2-sol',
      'gpt-6.1-terra',
      'gpt-4o',
      'gpt-4.1-mini'
    ]);
    expect(curated.every((m) => !m.recommended)).toBe(true);
  });

  it('keeps FALLBACK_MODELS within cap and aligned with RECOMMENDED_MODEL_IDS', () => {
    for (const provider of ['anthropic', 'gemini', 'openai'] as BYOKProviderKind[]) {
      const models = FALLBACK_MODELS[provider];
      expect(models.length).toBeGreaterThan(0);
      expect(models.length).toBeLessThanOrEqual(MAX_CURATED_MODELS_PER_PROVIDER);
      const flagged = models.filter((m) => m.recommended).map((m) => m.id);
      expect(flagged).toEqual([...RECOMMENDED_MODEL_IDS[provider]]);
      for (const id of RECOMMENDED_MODEL_IDS[provider]) {
        expect(isRecommendedModel(provider, id)).toBe(true);
      }
    }
    expect(isRecommendedModel('openai', 'gpt-6.3-astra')).toBe(false);
  });
});
