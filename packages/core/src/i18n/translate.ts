import { ar } from './locales/ar';
import { bn } from './locales/bn';
import { en, type TranslationDictionary, type TranslationKey } from './locales/en';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { hi } from './locales/hi';
import { pt } from './locales/pt';
import { ru } from './locales/ru';
import { ur } from './locales/ur';
import { zh } from './locales/zh';
import type { SupportedLocale } from './types';

export type { TranslationDictionary, TranslationKey };

export const TRANSLATIONS: Record<SupportedLocale, TranslationDictionary> = {
  en,
  zh,
  hi,
  es,
  ar,
  fr,
  bn,
  pt,
  ru,
  ur
};

export type TranslationParams = Record<string, string | number>;

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(params, name)) {
      return String(params[name]);
    }
    return match;
  });
}

/**
 * Translates a typed key into the requested locale with optional `{param}` interpolation.
 * Falls back to English if a runtime lookup misses.
 */
export function t(
  locale: SupportedLocale,
  key: TranslationKey,
  params?: TranslationParams
): string {
  const dict = TRANSLATIONS[locale] ?? en;
  const template = dict[key] ?? en[key] ?? String(key);
  return interpolate(template, params);
}

/**
 * Creates a locale-bound translator function for ergonomic component and helper usage.
 */
export function createTranslator(locale: SupportedLocale) {
  return (key: TranslationKey, params?: TranslationParams): string => t(locale, key, params);
}
