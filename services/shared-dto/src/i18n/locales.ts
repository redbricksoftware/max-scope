import { SupportedLocaleENUM } from '../enums/index.js';

export type TextDirection = 'ltr' | 'rtl';

export interface LocaleMetadata {
  code: SupportedLocaleENUM;
  englishName: string;
  nativeName: string;
  bcp47: string;
  dir: TextDirection;
}

export const SUPPORTED_LOCALE_METADATA: readonly LocaleMetadata[] = [
  { code: SupportedLocaleENUM.EN, englishName: 'English', nativeName: 'English', bcp47: 'en-US', dir: 'ltr' },
  { code: SupportedLocaleENUM.ZH, englishName: 'Chinese (Simplified)', nativeName: '中文', bcp47: 'zh-CN', dir: 'ltr' },
  { code: SupportedLocaleENUM.HI, englishName: 'Hindi', nativeName: 'हिन्दी', bcp47: 'hi-IN', dir: 'ltr' },
  { code: SupportedLocaleENUM.ES, englishName: 'Spanish', nativeName: 'Español', bcp47: 'es-ES', dir: 'ltr' },
  { code: SupportedLocaleENUM.AR, englishName: 'Arabic', nativeName: 'العربية', bcp47: 'ar-SA', dir: 'rtl' },
  { code: SupportedLocaleENUM.FR, englishName: 'French', nativeName: 'Français', bcp47: 'fr-FR', dir: 'ltr' },
  { code: SupportedLocaleENUM.BN, englishName: 'Bengali', nativeName: 'বাংলা', bcp47: 'bn-BD', dir: 'ltr' },
  { code: SupportedLocaleENUM.PT, englishName: 'Portuguese', nativeName: 'Português', bcp47: 'pt-BR', dir: 'ltr' },
  { code: SupportedLocaleENUM.RU, englishName: 'Russian', nativeName: 'Русский', bcp47: 'ru-RU', dir: 'ltr' },
  { code: SupportedLocaleENUM.UR, englishName: 'Urdu', nativeName: 'اردو', bcp47: 'ur-PK', dir: 'rtl' },
] as const;

const METADATA_BY_CODE = new Map<SupportedLocaleENUM, LocaleMetadata>(
  SUPPORTED_LOCALE_METADATA.map((entry) => [entry.code, entry]),
);

export function resolveSupportedLocale(raw?: string | null): SupportedLocaleENUM {
  if (!raw || typeof raw !== 'string') return SupportedLocaleENUM.EN;
  const normalized = raw.trim().toLowerCase().replaceAll('_', '-');
  if (!normalized) return SupportedLocaleENUM.EN;
  const base = normalized.split('-')[0];
  switch (base) {
    case 'zh':
      return SupportedLocaleENUM.ZH;
    case 'hi':
      return SupportedLocaleENUM.HI;
    case 'es':
      return SupportedLocaleENUM.ES;
    case 'ar':
      return SupportedLocaleENUM.AR;
    case 'fr':
      return SupportedLocaleENUM.FR;
    case 'bn':
      return SupportedLocaleENUM.BN;
    case 'pt':
      return SupportedLocaleENUM.PT;
    case 'ru':
      return SupportedLocaleENUM.RU;
    case 'ur':
      return SupportedLocaleENUM.UR;
    case 'en':
    default:
      return SupportedLocaleENUM.EN;
  }
}

export function getLocaleMetadata(locale?: string | null): LocaleMetadata {
  const resolved = resolveSupportedLocale(locale);
  return METADATA_BY_CODE.get(resolved) ?? SUPPORTED_LOCALE_METADATA[0];
}
