import {
  getSpecimenDisplayTitle,
  t as translateKey,
  type Specimen,
  type SupportedLocale
} from '@max-scope/core';

/**
 * Builds a spoiler-safe share caption for a specimen.
 * While Guess-First `revealed === false`, no AI title, identification, summary,
 * facts, or hints are included.
 */
export function buildSpecimenShareText(
  specimen: Specimen,
  locale: SupportedLocale = 'en'
): string {
  const displayTitle = getSpecimenDisplayTitle(specimen, locale);
  const lines: string[] = [displayTitle];

  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    if (specimen.notes.trim()) {
      lines.push(translateKey(locale, 'notebook.shareNotesPrefix', { notes: specimen.notes.trim() }));
    }
    lines.push(translateKey(locale, 'notebook.shareMysteryPrompt'));
    lines.push(translateKey(locale, 'notebook.shareFooter'));
    return lines.join('\n');
  }

  if (specimen.aiAnalysis?.revealed) {
    const aiTitle = specimen.aiAnalysis.title.trim();
    if (aiTitle && aiTitle.toLowerCase() !== displayTitle.toLowerCase()) {
      lines.push(aiTitle);
    }
    const identification = specimen.aiAnalysis.identification.trim();
    if (identification && identification.toLowerCase() !== displayTitle.toLowerCase()) {
      lines.push(translateKey(locale, 'notebook.shareIdPrefix', { identification }));
    }
    if (specimen.aiAnalysis.summary.trim()) {
      lines.push(specimen.aiAnalysis.summary.trim());
    }
  }

  if (specimen.notes.trim()) {
    lines.push(translateKey(locale, 'notebook.shareNotesPrefix', { notes: specimen.notes.trim() }));
  }

  lines.push(translateKey(locale, 'notebook.shareFooter'));
  return lines.join('\n');
}

/**
 * Shares a specimen media file via `expo-sharing` (loaded lazily) alongside
 * spoiler-safe share text for fallback platforms or copy sheets.
 */
export async function shareSpecimen(
  specimen: Specimen,
  mediaUri?: string,
  loadSharing?: () => Promise<typeof import('expo-sharing')>,
  locale: SupportedLocale = 'en'
): Promise<{ shared: boolean; text: string }> {
  const text = buildSpecimenShareText(specimen, locale);
  if (!mediaUri) {
    return { shared: false, text };
  }

  const Sharing = loadSharing ? await loadSharing() : await import('expo-sharing');
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    return { shared: false, text };
  }

  await Sharing.shareAsync(mediaUri, {
    dialogTitle: getSpecimenDisplayTitle(specimen, locale)
  });
  return { shared: true, text };
}
