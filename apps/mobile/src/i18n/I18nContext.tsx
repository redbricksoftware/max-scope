import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { Platform } from 'react-native';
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
} from '@max-scope/core';

export interface MobileI18nContextValue {
  locale: SupportedLocale;
  dir: TextDirection;
  isRTL: boolean;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  formatDate: (isoOrDate: string | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
}

const DEFAULT_CONTEXT: MobileI18nContextValue = {
  locale: DEFAULT_LOCALE,
  dir: 'ltr',
  isRTL: false,
  t: (key, params) => translateKey(DEFAULT_LOCALE, key, params),
  formatDate: (isoOrDate, options) => formatLocalizedDate(isoOrDate, DEFAULT_LOCALE, options),
  formatNumber: (value, options) => formatLocalizedNumber(value, DEFAULT_LOCALE, options)
};

const I18nContext = createContext<MobileI18nContextValue>(DEFAULT_CONTEXT);

export interface I18nProviderProps {
  locale: SupportedLocale;
  children: ReactNode;
}

export function I18nProvider({ locale, children }: I18nProviderProps) {
  const info = getLocaleInfo(locale);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = info.code;
      document.documentElement.dir = info.dir;
    }
  }, [info.code, info.dir]);

  const value = useMemo<MobileI18nContextValue>(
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

export function useI18n(): MobileI18nContextValue {
  return useContext(I18nContext);
}
