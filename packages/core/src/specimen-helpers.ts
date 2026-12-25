import type { Specimen } from './types';

/**
 * Returns the UI-safe display title for a specimen, hiding AI identification
 * behind `"Mystery Specimen"` while Guess-First `revealed === false`.
 */
export function getSpecimenDisplayTitle(specimen: Specimen): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return 'Mystery Specimen';
  }
  return specimen.title.trim() || specimen.aiAnalysis?.title.trim() || 'Untitled Specimen';
}
