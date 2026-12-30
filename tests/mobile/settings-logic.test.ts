import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MODELS,
  FALLBACK_MODELS,
  MAX_CURATED_MODELS_PER_PROVIDER,
  type AIModelOption,
  type AppSettingsView
} from '@max-scope/core';
import {
  OPENAI_MICROSCOPE_TIP,
  formatActiveProviderBanner,
  formatSettingsError,
  getProviderMeta,
  getStorageSummaryStats,
  groupModelsForPicker,
  sanitizePinInput,
  shouldGateSettingsAccess,
  validateNewPinPair,
  validatePinEntry
} from '../../apps/mobile/src/screens/settings-logic';

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    workspacePath: 'file:///app/documents/max-scope/',
    workspaceName: 'max-scope',
    ageLevel: '10-13',
    language: 'en',
    activeProvider: 'anthropic',
    models: { ...DEFAULT_MODELS },
    apiKeys: {
      anthropic: { configured: true, last4: '1234' },
      gemini: { configured: false },
      openai: { configured: false }
    },
    pinEnabled: false,
    safeStorageAvailable: true,
    ...overrides
  };
}

describe('settings-logic', () => {
  describe('groupModelsForPicker', () => {
    it('splits Anthropic models into recommended and other, capped at 6', () => {
      const rawModels: AIModelOption[] = [
        { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
        { id: 'claude-opus-5-6', label: 'Duplicate Opus' },
        { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        { id: 'claude-opus-4-20250514', label: 'Claude Opus 4' },
        { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' },
        { id: 'claude-extra-one', label: 'Claude Extra One' },
        { id: 'claude-extra-two', label: 'Claude Extra Two' }
      ];

      const grouped = groupModelsForPicker('anthropic', rawModels);

      expect(grouped.recommended.map((m) => m.id)).toEqual([
        'claude-opus-5-6',
        'claude-sonnet-5-6'
      ]);
      expect(grouped.recommended.every((m) => m.recommended === true)).toBe(true);
      expect(grouped.other.length).toBe(4);
      expect(grouped.recommended.length + grouped.other.length).toBe(
        MAX_CURATED_MODELS_PER_PROVIDER
      );
      expect(grouped.other.some((m) => m.id === 'claude-opus-5-6')).toBe(false);
    });

    it('splits Gemini models into recommended and other, capped at 6', () => {
      const rawModels: AIModelOption[] = [
        ...FALLBACK_MODELS.gemini,
        { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash' },
        { id: 'gemini-1.5-pro', label: 'Gemini 1.5 Pro' },
        { id: 'gemini-1.5-flash-preview', label: 'Gemini 1.5 Flash Preview' }
      ];

      const grouped = groupModelsForPicker('gemini', rawModels);

      expect(grouped.recommended.map((m) => m.id)).toEqual([
        'gemini-3.8-flash',
        'gemini-pro-latest'
      ]);
      expect(grouped.recommended.every((m) => m.recommended === true)).toBe(true);
      expect(grouped.other.length).toBe(4);
      expect(grouped.recommended.length + grouped.other.length).toBe(
        MAX_CURATED_MODELS_PER_PROVIDER
      );
    });

    it('puts zero OpenAI models in recommended and caps other at 6', () => {
      const rawModels: AIModelOption[] = [
        ...FALLBACK_MODELS.openai,
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
        { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
        { id: 'o4-mini', label: 'o4-mini' }
      ];

      const grouped = groupModelsForPicker('openai', rawModels);

      expect(grouped.recommended).toEqual([]);
      expect(grouped.other.length).toBe(MAX_CURATED_MODELS_PER_PROVIDER);
      expect(grouped.other[0].id).toBe('gpt-6.3-astra');
    });

    it('handles empty model lists cleanly', () => {
      expect(groupModelsForPicker('anthropic', [])).toEqual({
        recommended: [],
        other: []
      });
    });
  });

  describe('formatActiveProviderBanner', () => {
    it('formats active configured Anthropic summary string', () => {
      const settings = makeSettings();
      expect(formatActiveProviderBanner(settings)).toBe('Using Anthropic · claude-opus-5-6');
    });

    it('formats active configured Gemini and OpenAI summary strings', () => {
      const geminiSettings = makeSettings({
        activeProvider: 'gemini',
        apiKeys: {
          anthropic: { configured: false },
          gemini: { configured: true, last4: '9999' },
          openai: { configured: false }
        }
      });
      expect(formatActiveProviderBanner(geminiSettings)).toBe(
        'Using Google · gemini-3.8-flash'
      );

      const openaiSettings = makeSettings({
        activeProvider: 'openai',
        models: { ...DEFAULT_MODELS, openai: '  ' },
        apiKeys: {
          anthropic: { configured: false },
          gemini: { configured: false },
          openai: { configured: true, last4: '4321' }
        }
      });
      expect(formatActiveProviderBanner(openaiSettings)).toBe('Using OpenAI · gpt-6.3-astra');
    });

    it('handles unconfigured state cleanly without claiming active usage', () => {
      const unconfigured = makeSettings({
        activeProvider: 'openai',
        apiKeys: {
          anthropic: { configured: false },
          gemini: { configured: false },
          openai: { configured: false }
        }
      });

      const banner = formatActiveProviderBanner(unconfigured);
      expect(banner).toContain('OpenAI');
      expect(banner).not.toMatch(/^Using /);
      expect(banner.toLowerCase()).toContain('api key');
    });

    it('supports provider and model overrides for previewing another tab', () => {
      const settings = makeSettings({
        apiKeys: {
          anthropic: { configured: true, last4: '1234' },
          gemini: { configured: true, last4: '5678' },
          openai: { configured: false }
        }
      });

      expect(formatActiveProviderBanner(settings, 'gemini', 'gemini-pro-latest')).toBe(
        'Using Google · gemini-pro-latest'
      );
      expect(formatActiveProviderBanner(settings, 'openai')).toContain('OpenAI');
    });
  });

  describe('PIN validation helpers', () => {
    it('accepts valid 4-digit PINs and rejects invalid values', () => {
      expect(validatePinEntry('1234')).toEqual({ valid: true });
      expect(validatePinEntry('0000')).toEqual({ valid: true });

      expect(validatePinEntry('12').valid).toBe(false);
      expect(validatePinEntry('abcd').valid).toBe(false);
      expect(validatePinEntry('12345').valid).toBe(false);
      expect(validatePinEntry('').valid).toBe(false);
      expect(validatePinEntry('12 4').valid).toBe(false);
      expect(validatePinEntry('12a4').valid).toBe(false);
    });

    it('validates matching new PIN pairs', () => {
      expect(validateNewPinPair('2468', '2468')).toEqual({ valid: true });
      expect(validateNewPinPair('24', '24').valid).toBe(false);
      expect(validateNewPinPair('2468', '1357')).toEqual({
        valid: false,
        error: 'PINs do not match.'
      });
    });

    it('sanitizes PIN input to at most 4 digits', () => {
      expect(sanitizePinInput('1a2b3c4d5e')).toBe('1234');
      expect(sanitizePinInput('98')).toBe('98');
      expect(sanitizePinInput('xyz')).toBe('');
    });

    it('gates Settings access fail-closed when PIN is enabled and locked', () => {
      expect(shouldGateSettingsAccess(makeSettings({ pinEnabled: true }), false)).toBe(true);
      expect(shouldGateSettingsAccess(makeSettings({ pinEnabled: true }), true)).toBe(false);
      expect(shouldGateSettingsAccess(makeSettings({ pinEnabled: false }), false)).toBe(false);
    });
  });

  describe('metadata and summary helpers', () => {
    it('exposes provider metadata and desktop-matching OpenAI tip', () => {
      expect(getProviderMeta('anthropic').name).toBe('Anthropic');
      expect(getProviderMeta('gemini').name).toBe('Google');
      expect(getProviderMeta('openai').name).toBe('OpenAI');
      expect(OPENAI_MICROSCOPE_TIP).toBe(
        'Tip: Anthropic (Opus / Sonnet) and Google (Gemini) scored highest on microscope slides.'
      );
    });

    it('computes photo, video, and AI-identified counts for Storage summary', () => {
      expect(
        getStorageSummaryStats([
          { type: 'photo', aiAnalysis: undefined },
          { type: 'photo', aiAnalysis: { revealed: false } },
          { type: 'video', aiAnalysis: { revealed: true } }
        ])
      ).toEqual({
        total: 3,
        photos: 2,
        videos: 1,
        aiIdentified: 2
      });
    });

    it('formats errors safely with fallback', () => {
      expect(formatSettingsError(new Error('  Invalid API key  '), 'Fallback')).toBe(
        'Invalid API key'
      );
      expect(formatSettingsError(new Error('   '), 'Fallback')).toBe('Fallback');
      expect(formatSettingsError(null, 'Fallback')).toBe('Fallback');
    });
  });
});
