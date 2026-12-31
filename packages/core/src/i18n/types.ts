export type SupportedLocale = 'en' | 'zh' | 'hi' | 'es' | 'ar' | 'fr' | 'bn' | 'pt' | 'ru' | 'ur';

export type TextDirection = 'ltr' | 'rtl';

export interface LocaleInfo {
  code: SupportedLocale;
  englishName: string;
  nativeName: string;
  dir: TextDirection;
  bcp47: string;
}

export const DEFAULT_LOCALE: SupportedLocale = 'en';

export const SUPPORTED_LOCALES: readonly LocaleInfo[] = [
  { code: 'en', englishName: 'English', nativeName: 'English', dir: 'ltr', bcp47: 'en-US' },
  { code: 'zh', englishName: 'Chinese (Simplified)', nativeName: '中文', dir: 'ltr', bcp47: 'zh-CN' },
  { code: 'hi', englishName: 'Hindi', nativeName: 'हिन्दी', dir: 'ltr', bcp47: 'hi-IN' },
  { code: 'es', englishName: 'Spanish', nativeName: 'Español', dir: 'ltr', bcp47: 'es-ES' },
  { code: 'ar', englishName: 'Arabic', nativeName: 'العربية', dir: 'rtl', bcp47: 'ar-SA' },
  { code: 'fr', englishName: 'French', nativeName: 'Français', dir: 'ltr', bcp47: 'fr-FR' },
  { code: 'bn', englishName: 'Bengali', nativeName: 'বাংলা', dir: 'ltr', bcp47: 'bn-BD' },
  { code: 'pt', englishName: 'Portuguese', nativeName: 'Português', dir: 'ltr', bcp47: 'pt-BR' },
  { code: 'ru', englishName: 'Russian', nativeName: 'Русский', dir: 'ltr', bcp47: 'ru-RU' },
  { code: 'ur', englishName: 'Urdu', nativeName: 'اردو', dir: 'rtl', bcp47: 'ur-PK' }
] as const;

export const SUPPORTED_LOCALE_CODES: readonly SupportedLocale[] = SUPPORTED_LOCALES.map(
  (locale) => locale.code
);
