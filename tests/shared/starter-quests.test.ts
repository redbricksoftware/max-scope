import { describe, expect, it } from 'vitest';
import { QUEST_CATEGORIES } from '@max-scope/core/quest-helpers';
import { BUILT_IN_QUEST_IDS, STARTER_QUESTS, isBuiltInQuestId } from '@shared/starter-quests';

describe('STARTER_QUESTS', () => {
  it('contains all 12 built-in v2 quest packs in order', () => {
    expect(STARTER_QUESTS).toHaveLength(12);
    expect(STARTER_QUESTS.map((q) => q.id)).toEqual([
      'kitchen-lab',
      'backyard-plants',
      'everyday-materials',
      'print-craft',
      'water-drop-lab',
      'rocks-minerals',
      'feathers-shells',
      'tech-pixels',
      'secret-codes',
      'kitchen-chemistry',
      'seeds-cells',
      'light-optics'
    ]);
    expect(BUILT_IN_QUEST_IDS.size).toBe(12);
    expect(isBuiltInQuestId('kitchen-lab')).toBe(true);
    expect(isBuiltInQuestId('  light-optics  ')).toBe(true);
    expect(isBuiltInQuestId('custom-quest')).toBe(false);
  });

  it('gives each pack 4 non-empty v2 steps with unique IDs and metadata (48 total steps)', () => {
    const seenQuestIds = new Set<string>();
    const seenStepIds = new Set<string>();
    const validCategories = new Set(QUEST_CATEGORIES);
    const validDifficulties = new Set(['all', '6-9', '10-13', '14+']);
    let totalSteps = 0;

    for (const quest of STARTER_QUESTS) {
      expect(seenQuestIds.has(quest.id)).toBe(false);
      seenQuestIds.add(quest.id);

      expect(quest.builtIn).toBe(true);
      expect(quest.source).toBe('built-in');
      expect(quest.version).toBe(2);
      expect(quest.category && validCategories.has(quest.category)).toBe(true);
      expect(quest.difficulty && validDifficulties.has(quest.difficulty)).toBe(true);
      expect(quest.estimatedMinutes).toBeGreaterThan(0);
      expect(quest.tags && quest.tags.length > 0).toBe(true);
      expect(quest.title.trim().length).toBeGreaterThan(0);
      expect(quest.description.trim().length).toBeGreaterThan(0);
      expect(quest.badgeEmoji.trim().length).toBeGreaterThan(0);
      expect(quest.badgeLabel.trim().length).toBeGreaterThan(0);
      expect(quest.steps).toHaveLength(4);

      for (const step of quest.steps) {
        totalSteps += 1;
        expect(seenStepIds.has(step.id)).toBe(false);
        seenStepIds.add(step.id);
        expect(step.prompt.trim().length).toBeGreaterThan(0);
        expect(step.hint.trim().length).toBeGreaterThan(0);
        expect(step.sampleObjective?.trim().length).toBeGreaterThan(0);
        expect(step.magnificationTip?.trim().length).toBeGreaterThan(0);
        expect(step.lightingTip?.trim().length).toBeGreaterThan(0);
        expect(step.discussionQuestion?.trim().length).toBeGreaterThan(0);
        expect(step.required).toBe(true);
      }
    }

    expect(totalSteps).toBe(48);
  });
});
