import {
  DEFAULT_LOCALE,
  SUPPORTED_LOCALES,
  SUPPORTED_LOCALE_CODES,
  type LocaleInfo,
  type SupportedLocale
} from './types';

const LOCALE_INFO_MAP: Record<SupportedLocale, LocaleInfo> = SUPPORTED_LOCALES.reduce(
  (acc, info) => {
    acc[info.code] = info;
    return acc;
  },
  {} as Record<SupportedLocale, LocaleInfo>
);

const SUPPORTED_CODE_SET = new Set<string>(SUPPORTED_LOCALE_CODES);

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return typeof value === 'string' && SUPPORTED_CODE_SET.has(value);
}

export function getLocaleInfo(locale: SupportedLocale): LocaleInfo {
  return LOCALE_INFO_MAP[locale] ?? LOCALE_INFO_MAP[DEFAULT_LOCALE];
}

export function isRtlLocale(locale: SupportedLocale): boolean {
  return getLocaleInfo(locale).dir === 'rtl';
}

function matchSingleTag(rawTag: string): SupportedLocale | null {
  const normalized = rawTag.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) {
    return null;
  }
  const primary = normalized.split('-')[0];
  if (SUPPORTED_CODE_SET.has(primary)) {
    return primary as SupportedLocale;
  }
  return null;
}

/**
 * Resolves a BCP-47 locale tag or ordered list of tags to a supported Max-Scope locale.
 * Falls back to `'en'` when no tag matches.
 */
export function resolveSupportedLocale(
  input?: string | readonly string[] | null
): SupportedLocale {
  if (!input) {
    return DEFAULT_LOCALE;
  }
  if (typeof input === 'string') {
    return matchSingleTag(input) ?? DEFAULT_LOCALE;
  }
  for (const tag of input) {
    if (typeof tag === 'string') {
      const matched = matchSingleTag(tag);
      if (matched) {
        return matched;
      }
    }
  }
  return DEFAULT_LOCALE;
}

/**
 * Safely detects the current device/browser locale across web, Electron, and React Native.
 */
export function detectDeviceLocale(): SupportedLocale {
  try {
    const nav = (globalThis as { navigator?: { languages?: readonly string[]; language?: string } })
      .navigator;
    if (nav) {
      if (Array.isArray(nav.languages) && nav.languages.length > 0) {
        for (const tag of nav.languages) {
          const matched = matchSingleTag(tag);
          if (matched) {
            return matched;
          }
        }
      }
      if (typeof nav.language === 'string') {
        const matched = matchSingleTag(nav.language);
        if (matched) {
          return matched;
        }
      }
    }
  } catch {
    // Ignore environments where navigator access throws.
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (typeof intlLocale === 'string') {
      return resolveSupportedLocale(intlLocale);
    }
  } catch {
    // Ignore environments where Intl is unavailable.
  }

  return DEFAULT_LOCALE;
}

/**
 * Formats an ISO timestamp or Date using the selected locale's BCP-47 tag.
 */
export function formatLocalizedDate(
  isoOrDate: string | Date,
  locale: SupportedLocale,
  options?: Intl.DateTimeFormatOptions
): string {
  const date = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) {
    return typeof isoOrDate === 'string' ? isoOrDate : '';
  }
  const bcp47 = getLocaleInfo(locale).bcp47;
  try {
    return date.toLocaleString(
      bcp47,
      options ?? {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      }
    );
  } catch {
    return date.toLocaleString();
  }
}

/**
 * Formats a number using the selected locale's BCP-47 tag.
 */
export function formatLocalizedNumber(
  value: number,
  locale: SupportedLocale,
  options?: Intl.NumberFormatOptions
): string {
  const bcp47 = getLocaleInfo(locale).bcp47;
  try {
    return new Intl.NumberFormat(bcp47, options).format(value);
  } catch {
    return String(value);
  }
}
