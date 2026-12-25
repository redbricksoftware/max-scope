import { describe, expect, it } from 'vitest';
import { STARTER_QUESTS } from '@shared/starter-quests';

describe('STARTER_QUESTS', () => {
  it('contains the 4 expected built-in quest packs', () => {
    expect(STARTER_QUESTS).toHaveLength(4);
    expect(STARTER_QUESTS.map((q) => q.id)).toEqual([
      'kitchen-lab',
      'backyard-plants',
      'everyday-materials',
      'print-craft'
    ]);
  });

  it('gives each pack 4–5 non-empty steps with unique IDs and metadata', () => {
    const seenQuestIds = new Set<string>();
    const seenStepIds = new Set<string>();

    for (const quest of STARTER_QUESTS) {
      expect(seenQuestIds.has(quest.id)).toBe(false);
      seenQuestIds.add(quest.id);

      expect(quest.builtIn).toBe(true);
      expect(quest.title.trim().length).toBeGreaterThan(0);
      expect(quest.description.trim().length).toBeGreaterThan(0);
      expect(quest.badgeEmoji.trim().length).toBeGreaterThan(0);
      expect(quest.badgeLabel.trim().length).toBeGreaterThan(0);
      expect(quest.steps.length).toBeGreaterThanOrEqual(4);
      expect(quest.steps.length).toBeLessThanOrEqual(5);

      for (const step of quest.steps) {
        expect(seenStepIds.has(step.id)).toBe(false);
        seenStepIds.add(step.id);
        expect(step.prompt.trim().length).toBeGreaterThan(0);
        expect(step.hint.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
