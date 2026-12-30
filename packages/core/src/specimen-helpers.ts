import { t } from './i18n/translate';
import type { SupportedLocale } from './i18n/types';
import type { Specimen } from './types';

/**
 * Returns the UI-safe display title for a specimen, hiding AI identification
 * behind the localized mystery label while Guess-First `revealed === false`.
 */
export function getSpecimenDisplayTitle(
  specimen: Specimen,
  locale: SupportedLocale = 'en'
): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return t(locale, 'specimen.mystery');
  }
  return specimen.title.trim() || specimen.aiAnalysis?.title.trim() || t(locale, 'specimen.untitled');
}
