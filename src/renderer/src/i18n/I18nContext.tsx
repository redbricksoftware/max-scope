import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import {
  DEFAULT_LOCALE,
  formatLocalizedDate,
  formatLocalizedNumber,
  getLocaleInfo,
  t as translateKey,
  type SupportedLocale,
  type TextDirection,
  type TranslationKey,
  type TranslationParams
} from '@shared/i18n';

export interface I18nContextValue {
  locale: SupportedLocale;
  dir: TextDirection;
  isRTL: boolean;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  formatDate: (isoOrDate: string | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}

const DEFAULT_CONTEXT: I18nContextValue = {
  locale: DEFAULT_LOCALE,
  dir: 'ltr',
  isRTL: false,
  t: (key, params) => translateKey(DEFAULT_LOCALE, key, params),
  formatDate: (isoOrDate, options) => formatLocalizedDate(isoOrDate, DEFAULT_LOCALE, options),
  formatNumber: (value, options) => formatLocalizedNumber(value, DEFAULT_LOCALE, options)
};

const I18nContext = createContext<I18nContextValue>(DEFAULT_CONTEXT);

export interface I18nProviderProps {
  locale: SupportedLocale;
  children: ReactNode;
}

export function I18nProvider({ locale, children }: I18nProviderProps) {
  const info = getLocaleInfo(locale);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = info.code;
      document.documentElement.dir = info.dir;
    }
  }, [info.code, info.dir]);

  const value = useMemo<I18nContextValue>(
    () => ({
      locale: info.code,
      dir: info.dir,
      isRTL: info.dir === 'rtl',
      t: (key, params) => translateKey(info.code, key, params),
      formatDate: (isoOrDate, options) => formatLocalizedDate(isoOrDate, info.code, options),
      formatNumber: (value, options) => formatLocalizedNumber(value, info.code, options)
    }),
    [info.code, info.dir]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Returns the active i18n context. Safely falls back to English LTR when
 * rendered outside an `<I18nProvider>` (e.g., isolated component unit tests).
 */
export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
