import type {
  AgeLevel,
  Quest,
  QuestCategory,
  QuestDifficulty,
  QuestStepProgress,
  QuestWithProgress
} from './types';

export const QUEST_CATEGORIES: readonly QuestCategory[] = [
  'kitchen',
  'nature',
  'materials',
  'craft',
  'water',
  'earth',
  'biology',
  'tech',
  'forensics',
  'optics',
  'custom'
];

export type QuestStatusFilter = 'all' | 'in-progress' | 'completed' | 'assigned';

export interface QuestFilterOptions {
  search?: string;
  status?: QuestStatusFilter;
  category?: QuestCategory | 'all';
  assignedQuestIds?: ReadonlySet<string>;
}

export interface QuestProgressEvaluation {
  requiredStepCount: number;
  completedRequiredStepCount: number;
  bonusStepCount: number;
  completedBonusStepCount: number;
  completedStepCount: number;
  isComplete: boolean;
  isMastered: boolean;
}

/**
 * Evaluates base completion and optional bonus-step mastery for a quest.
 * Steps with `required === false` are bonus steps: they do not block `isComplete`
 * (when at least one required step exists), and completing all bonus steps along
 * with required steps earns `isMastered`.
 */
export function evaluateQuestProgress(
  quest: Quest,
  progressMap?: Record<string, QuestStepProgress>
): QuestProgressEvaluation {
  let requiredStepCount = 0;
  let completedRequiredStepCount = 0;
  let bonusStepCount = 0;
  let completedBonusStepCount = 0;
  let completedStepCount = 0;

  for (const step of quest.steps) {
    const isCompleted = Boolean(progressMap?.[step.id]?.completed);
    if (isCompleted) {
      completedStepCount += 1;
    }

    if (step.required === false) {
      bonusStepCount += 1;
      if (isCompleted) {
        completedBonusStepCount += 1;
      }
    } else {
      requiredStepCount += 1;
      if (isCompleted) {
        completedRequiredStepCount += 1;
      }
    }
  }

  const isComplete =
    requiredStepCount > 0
      ? completedRequiredStepCount === requiredStepCount
      : quest.steps.length > 0 && completedStepCount === quest.steps.length;
  const isMastered = isComplete && bonusStepCount > 0 && completedBonusStepCount === bonusStepCount;

  return {
    requiredStepCount,
    completedRequiredStepCount,
    bonusStepCount,
    completedBonusStepCount,
    completedStepCount,
    isComplete,
    isMastered
  };
}

/**
 * Produces a `QuestWithProgress` copy with cloned steps/progress entries and
 * computed required/bonus step counts and mastery state.
 */
export function toQuestWithProgress(
  quest: Quest,
  progressMap?: Record<string, QuestStepProgress>
): QuestWithProgress {
  const progress: Record<string, QuestStepProgress> = {};
  for (const step of quest.steps) {
    const entry = progressMap?.[step.id];
    if (entry) {
      progress[step.id] = { ...entry };
    }
  }

  const evaluated = evaluateQuestProgress(quest, progress);

  return {
    ...quest,
    steps: quest.steps.map((step) => ({ ...step })),
    progress,
    completedStepCount: evaluated.completedStepCount,
    isComplete: evaluated.isComplete,
    isMastered: evaluated.isMastered,
    requiredStepCount: evaluated.requiredStepCount,
    completedRequiredStepCount: evaluated.completedRequiredStepCount,
    bonusStepCount: evaluated.bonusStepCount,
    completedBonusStepCount: evaluated.completedBonusStepCount
  };
}

/**
 * Filters quests by status, category, and free-text query across metadata and steps.
 */
export function filterQuests(
  quests: readonly QuestWithProgress[],
  options: QuestFilterOptions = {}
): QuestWithProgress[] {
  const status = options.status ?? 'all';
  const category = options.category ?? 'all';
  const queryLower = options.search?.trim().toLowerCase() ?? '';
  const assignedQuestIds = options.assignedQuestIds;

  return quests.filter((quest) => {
    const evaluated = evaluateQuestProgress(quest, quest.progress);

    if (status === 'in-progress') {
      if (evaluated.isComplete || evaluated.completedStepCount === 0) {
        return false;
      }
    } else if (status === 'completed') {
      if (!evaluated.isComplete) {
        return false;
      }
    } else if (status === 'assigned') {
      const isAssigned =
        (assignedQuestIds?.has(quest.id) ?? false) || quest.source === 'cloud-org';
      if (!isAssigned) {
        return false;
      }
    }

    if (category !== 'all' && (quest.category ?? 'custom') !== category) {
      return false;
    }

    if (queryLower) {
      const haystacks: string[] = [
        quest.title,
        quest.description,
        quest.badgeLabel,
        ...(quest.safetyNote ? [quest.safetyNote] : []),
        ...(quest.tags ?? []),
        ...quest.steps.flatMap((step) => [step.prompt, step.hint])
      ];
      if (!haystacks.some((field) => field.toLowerCase().includes(queryLower))) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Returns true when a quest's target difficulty specifically matches the active `AgeLevel`.
 */
export function isDifficultyMatchForAge(
  difficulty: QuestDifficulty | undefined,
  ageLevel: AgeLevel
): boolean {
  return difficulty === ageLevel;
}

/**
 * Finds the canonical AI `sampleObjective` for a quest step, if defined.
 */
export function findQuestStepSampleObjective(
  quests: readonly Quest[],
  questId: string,
  stepId: string
): string | undefined {
  const quest = quests.find((item) => item.id === questId);
  const step = quest?.steps.find((item) => item.id === stepId);
  const trimmed = step?.sampleObjective?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}
