import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_QUEST_IDS,
  QUEST_PACK_SCHEMA_ID,
  STARTER_QUESTS_V2,
  escapeCsvCell,
  exportQuestsToCsv,
  isBuiltInQuestId,
  parseQuestPackJson,
  parseQuestsCsv,
} from '../src/index.js';

describe('STARTER_QUESTS_V2 catalog', () => {
  it('ships 12 unique built-in packs with 48 unique steps', () => {
    expect(STARTER_QUESTS_V2).toHaveLength(12);
    expect(BUILT_IN_QUEST_IDS.size).toBe(12);

    const stepIds = new Set<string>();
    for (const quest of STARTER_QUESTS_V2) {
      expect(quest.builtIn).toBe(true);
      expect(quest.steps).toHaveLength(4);
      expect(quest.category).toBeTruthy();
      expect(quest.difficulty).toBeTruthy();
      expect(isBuiltInQuestId(quest.id)).toBe(true);
      for (const step of quest.steps) {
        expect(stepIds.has(step.id)).toBe(false);
        stepIds.add(step.id);
        expect(step.prompt.length).toBeGreaterThan(5);
        expect(step.sampleObjective?.length).toBeGreaterThan(5);
      }
    }
    expect(stepIds.size).toBe(48);
  });
});

describe('Quest pack JSON import', () => {
  it('validates a canonical v1 quest pack', () => {
    const raw = JSON.stringify({
      schema: QUEST_PACK_SCHEMA_ID,
      packId: 'grade5-earth',
      title: 'Grade 5 Earth Unit',
      author: 'Ms. Alvarez',
      quests: [
        {
          id: 'earth-rocks',
          title: 'Rock Kit',
          description: 'Explore rock textures.',
          badgeEmoji: '🪨',
          badgeLabel: 'Rock Ranger',
          category: 'earth',
          difficulty: '10-13',
          steps: [
            {
              id: 's1',
              prompt: 'Find granite crystals',
              hint: 'Check shiny mica',
              sampleObjective: 'Speckled granite rock',
              required: true,
            },
          ],
        },
      ],
    });

    const res = parseQuestPackJson(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.warnings).toHaveLength(0);
    expect(res.pack.quests[0].id).toBe('earth-rocks');
    expect(res.pack.quests[0].builtIn).toBe(false);
  });

  it('remaps reserved built-in quest IDs with a warning', () => {
    const raw = JSON.stringify({
      schema: QUEST_PACK_SCHEMA_ID,
      title: 'Override Attempt',
      quests: [
        {
          id: 'kitchen-lab',
          title: 'Fake Kitchen Lab',
          badgeLabel: 'Chef',
          steps: [{ id: 'x1', prompt: 'Look at salt' }],
        },
      ],
    });

    const res = parseQuestPackJson(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.pack.quests[0].id).toBe('imported-kitchen-lab');
    expect(res.warnings[0]).toContain('kitchen-lab');
  });

  it('rejects malformed JSON and invalid schemas', () => {
    expect(parseQuestPackJson('{not json').ok).toBe(false);
    const bad = parseQuestPackJson(JSON.stringify({ schema: 'wrong', title: '', quests: [] }));
    expect(bad.ok).toBe(false);
  });
});

describe('Quest CSV import/export', () => {
  it('round-trips exported quests through CSV preserving quotes and fields', () => {
    const sample = STARTER_QUESTS_V2.slice(0, 2).map((q, i) => ({
      ...q,
      id: `custom-${i}`,
      builtIn: false,
      description: 'Compare "salt, sugar", and spices\nclosely',
    }));

    const csv = exportQuestsToCsv(sample);
    const parsed = parseQuestsCsv(csv, 'Roundtrip Pack');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.pack.quests).toHaveLength(2);
    expect(parsed.pack.quests[0].description).toBe(sample[0].description);
    expect(parsed.pack.quests[0].steps).toHaveLength(4);
  });

  it('neutralizes CSV formula injection prefixes on export', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-cmd|calc')).toBe("'-cmd|calc");
    expect(escapeCsvCell('@evil')).toBe("'@evil");
  });

  it('reports exact row and column errors for invalid CSV rows', () => {
    const csv = [
      'quest_id,quest_title,step_prompt',
      'q1,My Quest,Find a leaf',
      'q1,,Missing title',
      'q1,My Quest,',
    ].join('\n');

    const res = parseQuestsCsv(csv);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors).toEqual([
      expect.objectContaining({ row: 3, column: 'quest_title' }),
      expect.objectContaining({ row: 4, column: 'step_prompt' }),
    ]);
  });
});
