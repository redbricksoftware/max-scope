import { describe, expect, it } from 'vitest';
import {
  STARTER_QUESTS,
  buildQuestVerifyPrompt,
  evaluateQuestProgress,
  filterQuests,
  findQuestStepSampleObjective,
  isDifficultyMatchForAge,
  toQuestWithProgress,
  type Quest
} from '@max-scope/core';

describe('@max-scope/core quest-helpers', () => {
  it('evaluates required vs bonus steps and mastery accurately', () => {
    const bonusQuest: Quest = {
      id: 'bonus-test',
      title: 'Bonus Test',
      description: 'Has required and bonus steps',
      badgeEmoji: '⭐',
      badgeLabel: 'Star Explorer',
      builtIn: false,
      steps: [
        { id: 'r1', prompt: 'Req 1', hint: 'Hint', required: true },
        { id: 'r2', prompt: 'Req 2', hint: 'Hint' },
        { id: 'b1', prompt: 'Bonus 1', hint: 'Bonus hint', required: false }
      ]
    };

    const none = evaluateQuestProgress(bonusQuest);
    expect(none).toEqual({
      requiredStepCount: 2,
      completedRequiredStepCount: 0,
      bonusStepCount: 1,
      completedBonusStepCount: 0,
      completedStepCount: 0,
      isComplete: false,
      isMastered: false
    });

    const bonusOnly = toQuestWithProgress(bonusQuest, { b1: { completed: true } });
    expect(bonusOnly.completedStepCount).toBe(1);
    expect(bonusOnly.isComplete).toBe(false);
    expect(bonusOnly.isMastered).toBe(false);

    const requiredDone = toQuestWithProgress(bonusQuest, {
      r1: { completed: true },
      r2: { completed: true }
    });
    expect(requiredDone.isComplete).toBe(true);
    expect(requiredDone.isMastered).toBe(false);
    expect(requiredDone.completedBonusStepCount).toBe(0);

    const allDone = toQuestWithProgress(bonusQuest, {
      r1: { completed: true },
      r2: { completed: true },
      b1: { completed: true }
    });
    expect(allDone.isComplete).toBe(true);
    expect(allDone.isMastered).toBe(true);
    expect(allDone.completedBonusStepCount).toBe(1);

    // Bonus-only quest falls back to requiring all steps for base completion.
    const bonusOnlyQuest: Quest = {
      ...bonusQuest,
      id: 'only-bonus',
      steps: [{ id: 'b1', prompt: 'Bonus 1', hint: 'Hint', required: false }]
    };
    expect(evaluateQuestProgress(bonusOnlyQuest, {}).isComplete).toBe(false);
    expect(evaluateQuestProgress(bonusOnlyQuest, { b1: { completed: true } }).isMastered).toBe(true);

    // Empty quest is never complete.
    const emptyQuest: Quest = { ...bonusQuest, id: 'empty', steps: [] };
    expect(evaluateQuestProgress(emptyQuest, {}).isComplete).toBe(false);
  });

  it('filters quests by status, category, assigned set/source, and search query', () => {
    const qInProgress = toQuestWithProgress(STARTER_QUESTS[0], {
      'kitchen-crystals': { completed: true }
    });
    const qCompleted = toQuestWithProgress(
      STARTER_QUESTS[1],
      Object.fromEntries(STARTER_QUESTS[1].steps.map((s) => [s.id, { completed: true }]))
    );
    const qAssignedCloud = toQuestWithProgress({
      id: 'cloud-1',
      title: 'Assigned Lab',
      description: 'Teacher assigned',
      badgeEmoji: '🏫',
      badgeLabel: 'Class Pro',
      builtIn: false,
      source: 'cloud-org',
      safetyNote: 'Wear goggles',
      tags: ['classroom', 'goggles'],
      steps: [{ id: 's1', prompt: 'Find wool', hint: 'Check sweater' }]
    });
    const qUncategorized = toQuestWithProgress({
      id: 'custom-plain',
      title: 'Plain Custom',
      description: 'Simple',
      badgeEmoji: '🧪',
      badgeLabel: 'Scout',
      builtIn: false,
      steps: [{ id: 'p1', prompt: 'Check chalk', hint: 'Dusty' }]
    });

    const all = [qInProgress, qCompleted, qAssignedCloud, qUncategorized];

    expect(filterQuests(all).map((q) => q.id)).toEqual(all.map((q) => q.id));
    expect(filterQuests(all, { status: 'in-progress' }).map((q) => q.id)).toEqual(['kitchen-lab']);
    expect(filterQuests(all, { status: 'completed' }).map((q) => q.id)).toEqual(['backyard-plants']);
    expect(filterQuests(all, { status: 'assigned' }).map((q) => q.id)).toEqual(['cloud-1']);
    expect(
      filterQuests(all, { status: 'assigned', assignedQuestIds: new Set(['kitchen-lab']) }).map(
        (q) => q.id
      )
    ).toEqual(['kitchen-lab', 'cloud-1']);

    expect(filterQuests(all, { category: 'kitchen' }).map((q) => q.id)).toEqual(['kitchen-lab']);
    expect(filterQuests(all, { category: 'custom' }).map((q) => q.id)).toEqual([
      'cloud-1',
      'custom-plain'
    ]);

    expect(filterQuests(all, { search: 'goggles' }).map((q) => q.id)).toEqual(['cloud-1']);
    expect(filterQuests(all, { search: 'classroom' }).map((q) => q.id)).toEqual(['cloud-1']);
    expect(filterQuests(all, { search: 'sweater' }).map((q) => q.id)).toEqual(['cloud-1']);
    expect(filterQuests(all, { search: 'nonexistent-xyz' })).toEqual([]);
  });

  it('matches difficulty to age level and finds sampleObjective safely', () => {
    expect(isDifficultyMatchForAge('10-13', '10-13')).toBe(true);
    expect(isDifficultyMatchForAge('6-9', '10-13')).toBe(false);
    expect(isDifficultyMatchForAge('all', '10-13')).toBe(false);
    expect(isDifficultyMatchForAge(undefined, '10-13')).toBe(false);

    expect(findQuestStepSampleObjective(STARTER_QUESTS, 'kitchen-lab', 'kitchen-crystals')).toContain(
      'salt'
    );
    expect(findQuestStepSampleObjective(STARTER_QUESTS, 'kitchen-lab', 'missing')).toBeUndefined();
    expect(findQuestStepSampleObjective(STARTER_QUESTS, 'missing', 's1')).toBeUndefined();
  });

  it('includes sanitized sampleObjective in buildQuestVerifyPrompt only when provided', () => {
    const withoutObj = buildQuestVerifyPrompt({
      imageBase64: '',
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find salt crystals',
      ageLevel: '10-13'
    });
    expect(withoutObj).not.toContain('<sample_objective>');

    const withObj = buildQuestVerifyPrompt({
      imageBase64: '',
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find salt crystals',
      sampleObjective: 'Cubic <script>table salt</script> crystals',
      ageLevel: '10-13'
    });
    expect(withObj).toContain('<sample_objective>Cubic ‹script›table salt‹/script› crystals</sample_objective>');
  });
});
