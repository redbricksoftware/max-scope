import { getSpecimenDisplayTitle, type Specimen } from '@max-scope/core';

/**
 * Builds a spoiler-safe share caption for a specimen.
 * While Guess-First `revealed === false`, no AI title, identification, summary,
 * facts, or hints are included.
 */
export function buildSpecimenShareText(specimen: Specimen): string {
  const displayTitle = getSpecimenDisplayTitle(specimen);
  const lines: string[] = [displayTitle];

  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    if (specimen.notes.trim()) {
      lines.push(`Field notes: ${specimen.notes.trim()}`);
    }
    lines.push('Guess-First challenge: can you guess what this is before revealing it?');
    lines.push('Captured with Max-Scope');
    return lines.join('\n');
  }

  if (specimen.aiAnalysis?.revealed) {
    const aiTitle = specimen.aiAnalysis.title.trim();
    if (aiTitle && aiTitle.toLowerCase() !== displayTitle.toLowerCase()) {
      lines.push(aiTitle);
    }
    const identification = specimen.aiAnalysis.identification.trim();
    if (identification && identification.toLowerCase() !== displayTitle.toLowerCase()) {
      lines.push(`Identification: ${identification}`);
    }
    if (specimen.aiAnalysis.summary.trim()) {
      lines.push(specimen.aiAnalysis.summary.trim());
    }
  }

  if (specimen.notes.trim()) {
    lines.push(`Field notes: ${specimen.notes.trim()}`);
  }

  lines.push('Captured with Max-Scope');
  return lines.join('\n');
}

/**
 * Shares a specimen media file via `expo-sharing` (loaded lazily) alongside
 * spoiler-safe share text for fallback platforms or copy sheets.
 */
export async function shareSpecimen(
  specimen: Specimen,
  mediaUri?: string
): Promise<{ shared: boolean; text: string }> {
  const text = buildSpecimenShareText(specimen);
  if (!mediaUri) {
    return { shared: false, text };
  }

  const Sharing = await import('expo-sharing');
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    return { shared: false, text };
  }

  await Sharing.shareAsync(mediaUri, {
    dialogTitle: getSpecimenDisplayTitle(specimen)
  });
  return { shared: true, text };
}
