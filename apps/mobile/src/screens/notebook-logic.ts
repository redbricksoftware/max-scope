import {
  formatLocalizedDate,
  getSpecimenDisplayTitle,
  t as translateKey,
  type QuestWithProgress,
  type Specimen,
  type SupportedLocale
} from '@max-scope/core';

export type NotebookFilter = 'all' | 'photo' | 'video' | 'ai';
export type NotebookSortOrder = 'newest' | 'oldest';

export interface FilterNotebookOptions {
  filter?: NotebookFilter;
  search?: string;
  sort?: NotebookSortOrder;
}

export interface EarnedQuestBadge {
  id: string;
  emoji: string;
  label: string;
}

export interface QuestSummary {
  totalQuests: number;
  completedQuests: number;
  starterQuestCount: number;
  completedStarterQuests: number;
  customQuestCount: number;
  completedCustomQuests: number;
  totalSteps: number;
  completedSteps: number;
  overallPercent: number;
  earnedBadges: EarnedQuestBadge[];
}

/**
 * Formats a specimen duration in milliseconds as `MM:SS`.
 */
export function formatSpecimenDuration(durationMs: number | undefined): string {
  const safeMs =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? durationMs
      : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats an ISO timestamp for compact mobile cards and headers.
 */
export function formatSpecimenTimestamp(
  isoString: string,
  locale: SupportedLocale = 'en'
): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return formatLocalizedDate(date, locale);
}

/**
 * Extracts a safe user-facing error message with fallback.
 */
export function formatMobileError(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return fallback;
}

/**
 * Returns the spoiler-safe card title, delegating to `@max-scope/core`.
 */
export function getCardTitle(specimen: Specimen, locale: SupportedLocale = 'en'): string {
  return getSpecimenDisplayTitle(specimen, locale);
}

/**
 * Returns the spoiler-safe label for linked specimen chips in QuestsScreen.
 */
export function getSafeSpecimenLabel(
  specimen: Specimen,
  locale: SupportedLocale = 'en'
): string {
  return getSpecimenDisplayTitle(specimen, locale);
}

/**
 * Returns the spoiler-safe subtitle for Notebook gallery cards.
 * Never exposes AI identification, summary, or hints while `revealed === false`.
 */
export function getCardSubtitle(specimen: Specimen, locale: SupportedLocale = 'en'): string {
  if (specimen.aiAnalysis && !specimen.aiAnalysis.revealed) {
    return translateKey(locale, 'specimen.mysteryHint');
  }
  if (specimen.aiAnalysis?.revealed) {
    const identification = specimen.aiAnalysis.identification.trim();
    if (identification) {
      return identification;
    }
    const summary = specimen.aiAnalysis.summary.trim();
    if (summary) {
      return summary;
    }
  }
  const notes = specimen.notes.trim();
  if (notes) {
    return notes;
  }
  if (specimen.type === 'video') {
    return specimen.durationMs !== undefined && specimen.durationMs > 0
      ? translateKey(locale, 'specimen.videoDuration', {
          duration: formatSpecimenDuration(specimen.durationMs)
        })
      : translateKey(locale, 'specimen.videoClip');
  }
  return translateKey(locale, 'specimen.photoCapture');
}

/**
 * Case-insensitive search matcher that enforces the Guess-First spoiler guard:
 * unrevealed `aiAnalysis` fields are never inspected.
 */
export function matchesNotebookSearch(specimen: Specimen, query: string): boolean {
  const queryLower = query.trim().toLowerCase();
  if (!queryLower) {
    return true;
  }

  const haystacks: string[] = [
    specimen.title,
    specimen.notes,
    getSpecimenDisplayTitle(specimen)
  ];

  if (specimen.aiAnalysis && specimen.aiAnalysis.revealed) {
    haystacks.push(
      specimen.aiAnalysis.title,
      specimen.aiAnalysis.identification,
      specimen.aiAnalysis.summary
    );
  }

  return haystacks.some((field) => field.toLowerCase().includes(queryLower));
}

/**
 * Filters and sorts specimens for the Field Notebook gallery without mutating input.
 */
export function filterNotebookSpecimens(
  specimens: readonly Specimen[],
  options: FilterNotebookOptions = {}
): Specimen[] {
  const filter = options.filter ?? 'all';
  const search = options.search ?? '';
  const sort = options.sort ?? 'newest';

  const filtered = specimens.filter((specimen) => {
    if (filter === 'photo' && specimen.type !== 'photo') {
      return false;
    }
    if (filter === 'video' && specimen.type !== 'video') {
      return false;
    }
    if (filter === 'ai' && !specimen.aiAnalysis) {
      return false;
    }
    return matchesNotebookSearch(specimen, search);
  });

  return filtered.sort((a, b) => {
    const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (Number.isNaN(diff)) {
      return 0;
    }
    return sort === 'oldest' ? -diff : diff;
  });
}

/**
 * Returns photo specimens sorted newest-first for AI quest step verification.
 */
export function getQuestVerificationCandidates(specimens: readonly Specimen[]): Specimen[] {
  return filterNotebookSpecimens(specimens, { filter: 'photo', sort: 'newest' });
}

/**
 * Aggregates quest and step completion counts across starter and custom quests.
 */
export function computeQuestSummary(quests: readonly QuestWithProgress[]): QuestSummary {
  let totalQuests = 0;
  let completedQuests = 0;
  let starterQuestCount = 0;
  let completedStarterQuests = 0;
  let customQuestCount = 0;
  let completedCustomQuests = 0;
  let totalSteps = 0;
  let completedSteps = 0;
  const earnedBadges: EarnedQuestBadge[] = [];

  for (const quest of quests) {
    totalQuests += 1;
    const stepCount = quest.steps.length;
    const questCompletedSteps = quest.steps.reduce(
      (count, step) => count + (quest.progress[step.id]?.completed ? 1 : 0),
      0
    );
    const questComplete = stepCount > 0 && questCompletedSteps === stepCount;

    totalSteps += stepCount;
    completedSteps += questCompletedSteps;

    if (quest.builtIn) {
      starterQuestCount += 1;
      if (questComplete) {
        completedStarterQuests += 1;
      }
    } else {
      customQuestCount += 1;
      if (questComplete) {
        completedCustomQuests += 1;
      }
    }

    if (questComplete) {
      completedQuests += 1;
      earnedBadges.push({
        id: quest.id,
        emoji: quest.badgeEmoji,
        label: quest.badgeLabel
      });
    }
  }

  const overallPercent = totalSteps > 0 ? Math.round((completedSteps / totalSteps) * 100) : 0;

  return {
    totalQuests,
    completedQuests,
    starterQuestCount,
    completedStarterQuests,
    customQuestCount,
    completedCustomQuests,
    totalSteps,
    completedSteps,
    overallPercent,
    earnedBadges
  };
}
