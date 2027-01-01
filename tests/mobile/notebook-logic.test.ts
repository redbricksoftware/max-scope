import { describe, expect, it } from 'vitest';
import type { QuestWithProgress, Specimen } from '@max-scope/core';
import {
  computeQuestSummary,
  filterNotebookSpecimens,
  formatMobileError,
  formatSpecimenDuration,
  formatSpecimenTimestamp,
  getCardSubtitle,
  getCardTitle,
  getQuestVerificationCandidates,
  getSafeSpecimenLabel,
  matchesNotebookSearch
} from '../../apps/mobile/src/screens/notebook-logic';

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-1',
    type: 'photo',
    fileName: '2026-12-25_10-00-00_spec-1.jpg',
    mimeType: 'image/jpeg',
    width: 1280,
    height: 960,
    createdAt: '2026-12-25T10:00:00.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: [],
    ...overrides
  };
}

function makeQuest(overrides: Partial<QuestWithProgress> = {}): QuestWithProgress {
  const steps = overrides.steps ?? [
    { id: 's1', prompt: 'Step 1', hint: 'Hint 1' },
    { id: 's2', prompt: 'Step 2', hint: 'Hint 2' }
  ];
  const progress = overrides.progress ?? {};
  const completedStepCount = steps.filter((step) => progress[step.id]?.completed).length;
  const isComplete = steps.length > 0 && completedStepCount === steps.length;
  return {
    id: 'q1',
    title: 'Starter Quest',
    description: 'Explore something cool',
    badgeEmoji: '🔬',
    badgeLabel: 'Micro Master',
    builtIn: true,
    steps,
    progress,
    completedStepCount,
    isComplete,
    ...overrides
  };
}

describe('notebook-logic', () => {
  describe('filterNotebookSpecimens', () => {
    const unrevealed = makeSpecimen({
      id: 'mystery-1',
      type: 'photo',
      createdAt: '2026-12-25T12:00:00.000Z',
      title: 'Kitchen Sample',
      notes: 'Shiny white cube on dark paper',
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '10-13',
        title: 'Secret Halite Crystal',
        identification: 'Sodium chloride',
        confidence: 'high',
        summary: 'Hidden cubic salt lattice summary',
        coolFacts: ['Secret fact about oceans'],
        lookCloser: ['Secret tip about sharp corners'],
        userGuess: 'sugar',
        guessFeedback: 'Very close crystalline shape!',
        guessCorrect: false,
        revealed: false,
        analyzedAt: '2026-12-25T12:01:00.000Z'
      }
    });

    const revealed = makeSpecimen({
      id: 'revealed-1',
      type: 'photo',
      createdAt: '2026-12-25T11:00:00.000Z',
      title: 'Backyard Leaf',
      notes: 'Bright green veins',
      aiAnalysis: {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        ageLevel: '6-9',
        title: 'Oak Leaf Vein',
        identification: 'Quercus vascular tissue',
        confidence: 'medium',
        summary: 'Tiny pipelines carrying water across the leaf.',
        coolFacts: ['Veins act like leaf skeletons.'],
        lookCloser: ['Count the forks.'],
        revealed: true,
        analyzedAt: '2026-12-25T11:05:00.000Z'
      }
    });

    const plainPhoto = makeSpecimen({
      id: 'photo-1',
      type: 'photo',
      createdAt: '2026-12-25T09:00:00.000Z',
      title: 'Coin Edge',
      notes: 'Metal ridges under LED light'
    });

    const videoClip = makeSpecimen({
      id: 'video-1',
      type: 'video',
      fileName: '2026-12-25_13-00-00_video-1.mp4',
      mimeType: 'video/mp4',
      durationMs: 12_000,
      createdAt: '2026-12-25T13:00:00.000Z',
      title: 'Pond Water Drop',
      notes: 'Fast wiggly swimmers'
    });

    const all = [plainPhoto, unrevealed, videoClip, revealed];

    it('filters by all, photo, video, and ai without mutating the input array', () => {
      const originalOrder = all.map((item) => item.id);

      expect(filterNotebookSpecimens(all, { filter: 'all' }).map((s) => s.id)).toEqual([
        'video-1',
        'mystery-1',
        'revealed-1',
        'photo-1'
      ]);
      expect(filterNotebookSpecimens(all, { filter: 'photo' }).map((s) => s.id)).toEqual([
        'mystery-1',
        'revealed-1',
        'photo-1'
      ]);
      expect(filterNotebookSpecimens(all, { filter: 'video' }).map((s) => s.id)).toEqual([
        'video-1'
      ]);
      expect(filterNotebookSpecimens(all, { filter: 'ai' }).map((s) => s.id)).toEqual([
        'mystery-1',
        'revealed-1'
      ]);
      expect(all.map((item) => item.id)).toEqual(originalOrder);
    });

    it('supports oldest-first sorting and handles invalid dates', () => {
      const invalidDate = makeSpecimen({ id: 'bad-date', createdAt: 'not-a-date' });
      expect(
        filterNotebookSpecimens(all, { sort: 'oldest' }).map((s) => s.id)
      ).toEqual(['photo-1', 'revealed-1', 'mystery-1', 'video-1']);
      expect(filterNotebookSpecimens([plainPhoto, invalidDate], { sort: 'newest' })).toHaveLength(
        2
      );
    });

    it('performs case-insensitive search on visible fields and revealed AI analysis', () => {
      expect(filterNotebookSpecimens(all, { search: '  METAL RIDGES ' }).map((s) => s.id)).toEqual(
        ['photo-1']
      );
      expect(filterNotebookSpecimens(all, { search: 'quercus' }).map((s) => s.id)).toEqual([
        'revealed-1'
      ]);
      expect(filterNotebookSpecimens(all, { search: 'pipelines' }).map((s) => s.id)).toEqual([
        'revealed-1'
      ]);
      expect(filterNotebookSpecimens(all, { search: 'OAK LEAF VEIN' }).map((s) => s.id)).toEqual([
        'revealed-1'
      ]);
      expect(filterNotebookSpecimens(all, { search: 'mystery specimen' }).map((s) => s.id)).toEqual(
        ['mystery-1']
      );
      expect(filterNotebookSpecimens(all, { search: 'dark paper' }).map((s) => s.id)).toEqual([
        'mystery-1'
      ]);
    });

    it('NEVER matches unrevealed aiAnalysis fields during search (Guess-First spoiler guard)', () => {
      expect(matchesNotebookSearch(unrevealed, 'halite')).toBe(false);
      expect(matchesNotebookSearch(unrevealed, 'sodium chloride')).toBe(false);
      expect(matchesNotebookSearch(unrevealed, 'lattice')).toBe(false);
      expect(matchesNotebookSearch(unrevealed, 'oceans')).toBe(false);
      expect(matchesNotebookSearch(unrevealed, 'sharp corners')).toBe(false);
      expect(matchesNotebookSearch(unrevealed, 'crystalline')).toBe(false);

      expect(filterNotebookSpecimens(all, { search: 'halite' })).toEqual([]);
      expect(filterNotebookSpecimens(all, { search: 'SODIUM' })).toEqual([]);
      expect(filterNotebookSpecimens(all, { search: 'lattice' })).toEqual([]);
      expect(filterNotebookSpecimens(all, { search: 'sugar' })).toEqual([]);
    });

    it('combines filter chips and search queries', () => {
      expect(
        filterNotebookSpecimens(all, { filter: 'video', search: 'pond' }).map((s) => s.id)
      ).toEqual(['video-1']);
      expect(filterNotebookSpecimens(all, { filter: 'photo', search: 'pond' })).toEqual([]);
      expect(filterNotebookSpecimens(all, { filter: 'ai', search: 'coin' })).toEqual([]);
    });
  });

  describe('getCardTitle, getCardSubtitle, and getSafeSpecimenLabel', () => {
    it('hides AI title and identification while aiAnalysis.revealed === false', () => {
      const mystery = makeSpecimen({
        title: 'My Guess Specimen',
        notes: 'Looks shiny',
        aiAnalysis: {
          provider: 'openai',
          model: 'gpt-6.3-astra',
          ageLevel: '10-13',
          title: 'Top Secret Butterfly Wing',
          identification: 'Lepidoptera wing scales',
          confidence: 'high',
          summary: 'Iridescent microscopic tiles.',
          coolFacts: ['No blue pigment!'],
          lookCloser: ['Check the shingle pattern.'],
          revealed: false,
          analyzedAt: '2026-12-25T10:00:00.000Z'
        }
      });

      expect(getCardTitle(mystery)).toBe('Mystery Specimen');
      expect(getSafeSpecimenLabel(mystery)).toBe('Mystery Specimen');

      const subtitle = getCardSubtitle(mystery);
      expect(subtitle).not.toMatch(/butterfly|lepidoptera|iridescent|pigment|shingle/i);
      expect(subtitle.toLowerCase()).toContain('mystery');
    });

    it('shows revealed AI identification (or summary fallback) once revealed === true', () => {
      const revealedWithId = makeSpecimen({
        title: 'Wing Photo',
        aiAnalysis: {
          provider: 'openai',
          model: 'gpt-6.3-astra',
          ageLevel: '10-13',
          title: 'Butterfly Wing',
          identification: 'Lepidoptera wing scales',
          confidence: 'high',
          summary: 'Iridescent microscopic tiles.',
          coolFacts: [],
          lookCloser: [],
          revealed: true,
          analyzedAt: '2026-12-25T10:00:00.000Z'
        }
      });

      expect(getCardTitle(revealedWithId)).toBe('Wing Photo');
      expect(getCardSubtitle(revealedWithId)).toBe('Lepidoptera wing scales');

      const revealedSummaryOnly = makeSpecimen({
        title: '',
        aiAnalysis: {
          ...revealedWithId.aiAnalysis!,
          identification: '   '
        }
      });

      expect(getCardTitle(revealedSummaryOnly)).toBe('Butterfly Wing');
      expect(getCardSubtitle(revealedSummaryOnly)).toBe('Iridescent microscopic tiles.');
    });

    it('formats subtitles cleanly for unanalyzed photos and videos', () => {
      expect(getCardSubtitle(makeSpecimen({ notes: '  Fuzzy green moss  ' }))).toBe(
        'Fuzzy green moss'
      );
      expect(getCardSubtitle(makeSpecimen({ notes: '' }))).toBe('Photo capture');
      expect(
        getCardSubtitle(makeSpecimen({ type: 'video', durationMs: 14_000, notes: '' }))
      ).toBe('Video • 00:14');
      expect(getCardSubtitle(makeSpecimen({ type: 'video', notes: '' }))).toBe('Video clip');
    });
  });

  describe('computeQuestSummary', () => {
    it('computes accurate completed and total counts across starter and custom quests', () => {
      const quests: QuestWithProgress[] = [
        makeQuest({
          id: 'kitchen-lab',
          title: 'Kitchen Lab',
          badgeEmoji: '🧂',
          badgeLabel: 'Kitchen Explorer',
          builtIn: true,
          steps: [
            { id: 'k1', prompt: 'Salt', hint: '' },
            { id: 'k2', prompt: 'Sugar', hint: '' }
          ],
          progress: {
            k1: { completed: true },
            k2: { completed: true, verifiedByAI: true }
          }
        }),
        makeQuest({
          id: 'backyard-plants',
          title: 'Backyard & Plants',
          badgeEmoji: '🌿',
          badgeLabel: 'Nature Detective',
          builtIn: true,
          steps: [
            { id: 'p1', prompt: 'Leaf', hint: '' },
            { id: 'p2', prompt: 'Bark', hint: '' }
          ],
          progress: {
            p1: { completed: true }
          }
        }),
        makeQuest({
          id: 'custom-rocks',
          title: 'Rock Hunt',
          badgeEmoji: '💎',
          badgeLabel: 'Rock Ranger',
          builtIn: false,
          steps: [{ id: 'r1', prompt: 'Quartz speck', hint: '' }],
          progress: {
            r1: { completed: true }
          }
        }),
        makeQuest({
          id: 'custom-empty',
          title: 'Draft Quest',
          badgeEmoji: '🧪',
          badgeLabel: 'Draft',
          builtIn: false,
          steps: [],
          progress: {}
        })
      ];

      expect(computeQuestSummary(quests)).toEqual({
        totalQuests: 4,
        completedQuests: 2,
        starterQuestCount: 2,
        completedStarterQuests: 1,
        customQuestCount: 2,
        completedCustomQuests: 1,
        totalSteps: 5,
        completedSteps: 4,
        overallPercent: 80,
        earnedBadges: [
          { id: 'kitchen-lab', emoji: '🧂', label: 'Kitchen Explorer' },
          { id: 'custom-rocks', emoji: '💎', label: 'Rock Ranger' }
        ]
      });
    });

    it('handles an empty quest list cleanly', () => {
      expect(computeQuestSummary([])).toEqual({
        totalQuests: 0,
        completedQuests: 0,
        starterQuestCount: 0,
        completedStarterQuests: 0,
        customQuestCount: 0,
        completedCustomQuests: 0,
        totalSteps: 0,
        completedSteps: 0,
        overallPercent: 0,
        earnedBadges: []
      });
    });

    it('awards base badge when required steps finish even if bonus step is incomplete', () => {
      const questWithBonus = makeQuest({
        id: 'bonus-q',
        title: 'Bonus Quest',
        badgeEmoji: '🌟',
        badgeLabel: 'Bonus Finder',
        builtIn: false,
        steps: [
          { id: 'r1', prompt: 'Required step', hint: '', required: true },
          { id: 'b1', prompt: 'Bonus step', hint: '', required: false }
        ],
        progress: {
          r1: { completed: true }
        }
      });

      const summary = computeQuestSummary([questWithBonus]);
      expect(summary.completedQuests).toBe(1);
      expect(summary.completedCustomQuests).toBe(1);
      expect(summary.totalSteps).toBe(2);
      expect(summary.completedSteps).toBe(1);
      expect(summary.overallPercent).toBe(50);
      expect(summary.earnedBadges).toEqual([
        { id: 'bonus-q', emoji: '🌟', label: 'Bonus Finder' }
      ]);
    });
  });

  describe('helpers', () => {
    it('selects only photo specimens newest-first for quest verification', () => {
      const olderPhoto = makeSpecimen({ id: 'p1', createdAt: '2026-12-25T08:00:00.000Z' });
      const video = makeSpecimen({
        id: 'v1',
        type: 'video',
        createdAt: '2026-12-25T10:00:00.000Z'
      });
      const newerPhoto = makeSpecimen({ id: 'p2', createdAt: '2026-12-25T09:00:00.000Z' });

      expect(
        getQuestVerificationCandidates([olderPhoto, video, newerPhoto]).map((s) => s.id)
      ).toEqual(['p2', 'p1']);
    });

    it('formats durations, timestamps, and error messages safely', () => {
      expect(formatSpecimenDuration(65_000)).toBe('01:05');
      expect(formatSpecimenDuration(-100)).toBe('00:00');
      expect(formatSpecimenDuration(undefined)).toBe('00:00');
      expect(formatSpecimenTimestamp('not-a-date')).toBe('not-a-date');
      expect(formatSpecimenTimestamp('2026-12-25T10:30:00.000Z').length).toBeGreaterThan(0);
      expect(formatMobileError(new Error('  Network offline  '), 'Fallback')).toBe(
        'Network offline'
      );
      expect(formatMobileError(new Error('   '), 'Fallback')).toBe('Fallback');
      expect(formatMobileError(null, 'Fallback')).toBe('Fallback');
    });
  });
});
