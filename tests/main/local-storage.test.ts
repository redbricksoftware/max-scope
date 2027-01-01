import { access, chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STARTER_QUESTS } from '@shared/starter-quests';
import type { AIAnalysis, Specimen } from '@shared/types';
import { LocalStorageProvider, getSpecimenDisplayTitle } from '@main/local-storage';

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function makeAIAnalysis(overrides: Partial<AIAnalysis> = {}): AIAnalysis {
  return {
    provider: 'openai',
    model: 'gpt-4o-mini',
    ageLevel: '10-13',
    title: 'Table Salt',
    identification: 'Sodium chloride crystals',
    confidence: 'high',
    summary: 'Tiny cubic crystals that sparkle under side lighting.',
    coolFacts: ['Salt forms square cubes because of how its atoms stack.'],
    lookCloser: ['Count how many flat sides you can spot on a single crystal.'],
    revealed: true,
    analyzedAt: '2026-12-25T18:21:06.000Z',
    ...overrides
  };
}

describe('getSpecimenDisplayTitle', () => {
  const baseSpecimen: Specimen = {
    id: 'spec-1',
    type: 'photo',
    fileName: 'sample.jpg',
    mimeType: 'image/jpeg',
    width: 640,
    height: 480,
    createdAt: '2026-12-25T18:21:06.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: []
  };

  it('returns Mystery Specimen when aiAnalysis exists and revealed is false', () => {
    const specimen: Specimen = {
      ...baseSpecimen,
      title: 'Salt Slide',
      aiAnalysis: makeAIAnalysis({ revealed: false, title: 'Table Salt' })
    };
    expect(getSpecimenDisplayTitle(specimen)).toBe('Mystery Specimen');
  });

  it('falls back from specimen title to aiAnalysis title to Untitled Specimen when revealed or absent', () => {
    expect(
      getSpecimenDisplayTitle({
        ...baseSpecimen,
        title: 'Kitchen Sample',
        aiAnalysis: makeAIAnalysis({ revealed: true, title: 'Table Salt' })
      })
    ).toBe('Kitchen Sample');

    expect(
      getSpecimenDisplayTitle({
        ...baseSpecimen,
        title: '   ',
        aiAnalysis: makeAIAnalysis({ revealed: true, title: 'Table Salt' })
      })
    ).toBe('Table Salt');

    expect(getSpecimenDisplayTitle(baseSpecimen)).toBe('Untitled Specimen');
  });
});

describe('LocalStorageProvider', () => {
  let rootDir: string;
  let workspaceA: string;
  let workspaceB: string;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'max-scope-storage-'));
    workspaceA = join(rootDir, 'Lab-A');
    workspaceB = join(rootDir, 'Lab-B');
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it('saves photos to media/ with timestamped filename and atomically persists v1 index', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02, 0x03]);

    const specimen = await storage.savePhoto({
      imageBytes: bytes,
      width: 1280,
      height: 720,
      title: 'Leaf Vein',
      notes: 'Shiny green ridge',
      questLink: { questId: 'backyard-plants', stepId: 'plants-veins' }
    });

    expect(specimen.type).toBe('photo');
    expect(specimen.mimeType).toBe('image/jpeg');
    expect(specimen.width).toBe(1280);
    expect(specimen.height).toBe(720);
    expect(specimen.title).toBe('Leaf Vein');
    expect(specimen.notes).toBe('Shiny green ridge');
    expect(specimen.questLinks).toEqual([{ questId: 'backyard-plants', stepId: 'plants-veins' }]);
    expect(specimen.fileName).toMatch(
      new RegExp(`^\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}_${specimen.id}\\.jpg$`)
    );

    const mediaPath = storage.resolveMediaPath(specimen.fileName);
    expect(await readFile(mediaPath)).toEqual(Buffer.from(bytes));

    const dataPath = join(workspaceA, 'max-scope-data.json');
    const persisted = JSON.parse(await readFile(dataPath, 'utf8')) as {
      version: number;
      specimens: Specimen[];
    };
    expect(persisted.version).toBe(1);
    expect(persisted.specimens).toHaveLength(1);
    expect(persisted.specimens[0].id).toBe(specimen.id);

    // No stray temp files left in workspace dir
    const entries = await readdir(workspaceA);
    expect(entries.some((name) => name.includes('.tmp.'))).toBe(false);

    const info = await storage.getWorkspaceInfo();
    expect(info.folderPath).toBe(workspaceA);
    expect(info.folderName).toBe('Lab-A');
    expect(info.mediaDir).toBe(join(workspaceA, 'media'));
    expect(info.dataFilePath).toBe(dataPath);
    expect(info.specimenCount).toBe(1);
  });

  it('saves videos with optional poster thumbnail and durationMs', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const videoBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f]);
    const thumbBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);

    const videoWithThumb = await storage.saveVideo({
      videoBytes,
      thumbnailBytes: thumbBytes,
      mimeType: 'video/webm;codecs=vp9',
      durationMs: 4250,
      width: 1920,
      height: 1080,
      title: 'Moving Pond Drop'
    });

    expect(videoWithThumb.type).toBe('video');
    expect(videoWithThumb.durationMs).toBe(4250);
    expect(videoWithThumb.fileName.endsWith('.webm')).toBe(true);
    expect(videoWithThumb.thumbnailFileName).toBe(
      videoWithThumb.fileName.replace(/\.webm$/, '_thumb.jpg')
    );
    expect(await readFile(storage.resolveMediaPath(videoWithThumb.fileName))).toEqual(
      Buffer.from(videoBytes)
    );
    expect(await readFile(storage.resolveMediaPath(videoWithThumb.thumbnailFileName!))).toEqual(
      Buffer.from(thumbBytes)
    );

    const mp4NoThumb = await storage.saveVideo({
      videoBytes,
      mimeType: 'video/mp4',
      durationMs: 1200,
      width: 640,
      height: 480
    });

    expect(mp4NoThumb.fileName.endsWith('.mp4')).toBe(true);
    expect(mp4NoThumb.thumbnailFileName).toBeUndefined();
  });

  it('updates specimens and filters by type, aiIdentifiedOnly, and search', async () => {
    const storage = new LocalStorageProvider(workspaceA);

    const photo1 = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 800,
      height: 600,
      title: 'Red Thread',
      notes: 'Fuzzy wool fiber'
    });

    const photo2 = await storage.savePhoto({
      imageBytes: new Uint8Array([4, 5, 6]),
      width: 800,
      height: 600,
      title: 'Sparkle Rock',
      notes: 'Found near porch'
    });

    const video1 = await storage.saveVideo({
      videoBytes: new Uint8Array([7, 8, 9]),
      mimeType: 'video/webm',
      durationMs: 2500,
      width: 640,
      height: 480,
      title: 'Thread Wiggle'
    });

    const updated = await storage.updateSpecimen(photo2.id, {
      notes: 'Glitters under lamp',
      aiAnalysis: makeAIAnalysis({
        title: 'Quartz Grain',
        identification: 'Silicon dioxide crystal',
        summary: 'Clear mineral fragment found in sand.',
        revealed: true
      }),
      chatHistory: [
        {
          id: 'msg-1',
          role: 'user',
          content: 'Why does it shine?',
          createdAt: '2026-12-25T18:22:00.000Z'
        }
      ]
    });

    expect(updated.notes).toBe('Glitters under lamp');
    expect(updated.aiAnalysis?.title).toBe('Quartz Grain');
    expect(updated.chatHistory).toHaveLength(1);

    const reloaded = new LocalStorageProvider(workspaceA);
    expect((await reloaded.getSpecimen(photo2.id))?.aiAnalysis?.title).toBe('Quartz Grain');
    expect(await reloaded.getSpecimen('non-existent')).toBeNull();
    await expect(reloaded.updateSpecimen('non-existent', { title: 'Nope' })).rejects.toThrow();

    expect((await reloaded.listSpecimens({ type: 'photo' })).map((s) => s.id).sort()).toEqual(
      [photo1.id, photo2.id].sort()
    );
    expect((await reloaded.listSpecimens({ type: 'video' })).map((s) => s.id)).toEqual([video1.id]);
    expect((await reloaded.listSpecimens({ aiIdentifiedOnly: true })).map((s) => s.id)).toEqual([
      photo2.id
    ]);
    expect((await reloaded.listSpecimens({ search: 'fuzzy' })).map((s) => s.id)).toEqual([
      photo1.id
    ]);
    expect((await reloaded.listSpecimens({ search: 'silicon' })).map((s) => s.id)).toEqual([
      photo2.id
    ]);
    expect((await reloaded.listSpecimens({ search: 'mineral fragment' })).map((s) => s.id)).toEqual(
      [photo2.id]
    );
  });

  it('prevents Guess-First spoilers in search and display title while revealed is false', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const specimen = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 1024,
      height: 768,
      title: '',
      notes: 'White dots from kitchen table'
    });

    const hidden = await storage.updateSpecimen(specimen.id, {
      aiAnalysis: makeAIAnalysis({
        revealed: false,
        title: 'Table Salt',
        identification: 'Sodium chloride',
        summary: 'Edible cubic mineral crystal.'
      })
    });

    expect(getSpecimenDisplayTitle(hidden)).toBe('Mystery Specimen');

    // Spoiler fields MUST NOT match while revealed === false
    expect(await storage.listSpecimens({ search: 'Table Salt' })).toEqual([]);
    expect(await storage.listSpecimens({ search: 'Sodium chloride' })).toEqual([]);
    expect(await storage.listSpecimens({ search: 'cubic mineral' })).toEqual([]);

    // Non-spoiler fields remain searchable
    expect((await storage.listSpecimens({ search: 'mystery' })).map((s) => s.id)).toEqual([
      specimen.id
    ]);
    expect((await storage.listSpecimens({ search: 'kitchen table' })).map((s) => s.id)).toEqual([
      specimen.id
    ]);

    const revealed = await storage.updateSpecimen(specimen.id, {
      aiAnalysis: { ...hidden.aiAnalysis!, revealed: true }
    });

    expect(getSpecimenDisplayTitle(revealed)).toBe('Table Salt');
    expect((await storage.listSpecimens({ search: 'Table Salt' })).map((s) => s.id)).toEqual([
      specimen.id
    ]);
    expect((await storage.listSpecimens({ search: 'sodium' })).map((s) => s.id)).toEqual([
      specimen.id
    ]);
    expect((await storage.listSpecimens({ search: 'cubic mineral' })).map((s) => s.id)).toEqual([
      specimen.id
    ]);
  });

  it('isolates specimens, custom quests, and progress when switching workspace folders', async () => {
    const storage = new LocalStorageProvider(workspaceA);

    const specA = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 1, 1]),
      width: 640,
      height: 480,
      title: 'Workspace A Specimen'
    });
    const customA = await storage.saveCustomQuest({
      title: 'Room 101 Hunt',
      description: 'Special classroom lab quest',
      badgeEmoji: '🔬',
      badgeLabel: 'Room 101 Pro',
      steps: [{ prompt: 'Spot a paperclip tip', hint: 'Zoom in close' }]
    });
    await storage.setQuestStepCompletion({
      questId: customA.id,
      stepId: customA.steps[0].id,
      completed: true,
      specimenId: specA.id
    });

    const infoB = await storage.setWorkspaceFolder(workspaceB);
    expect(infoB.folderPath).toBe(workspaceB);
    expect(infoB.specimenCount).toBe(0);
    expect(await storage.listSpecimens()).toEqual([]);

    const questsB = await storage.listQuests();
    expect(questsB.map((q) => q.id)).toEqual(STARTER_QUESTS.map((q) => q.id));
    expect(questsB.every((q) => q.completedStepCount === 0)).toBe(true);

    const specB = await storage.savePhoto({
      imageBytes: new Uint8Array([2, 2, 2]),
      width: 640,
      height: 480,
      title: 'Workspace B Specimen'
    });

    const infoA = await storage.setWorkspaceFolder(workspaceA);
    expect(infoA.folderPath).toBe(workspaceA);
    expect(infoA.specimenCount).toBe(1);

    const specimensA = await storage.listSpecimens();
    expect(specimensA.map((s) => s.id)).toEqual([specA.id]);
    expect(specimensA.some((s) => s.id === specB.id)).toBe(false);

    const questsA = await storage.listQuests();
    const restoredCustom = questsA.find((q) => q.id === customA.id);
    expect(restoredCustom).toBeDefined();
    expect(restoredCustom?.completedStepCount).toBe(1);
    expect(restoredCustom?.isComplete).toBe(true);
    expect(restoredCustom?.progress[customA.steps[0].id].specimenId).toBe(specA.id);
  });

  it('deletes media and thumbnail files and unlinks quest step specimenId on deleteSpecimen', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const video = await storage.saveVideo({
      videoBytes: new Uint8Array([10, 20, 30]),
      thumbnailBytes: new Uint8Array([40, 50, 60]),
      mimeType: 'video/webm',
      durationMs: 3000,
      width: 640,
      height: 480,
      title: 'Crystal Video'
    });

    const videoPath = storage.resolveMediaPath(video.fileName);
    const thumbPath = storage.resolveMediaPath(video.thumbnailFileName!);
    expect(await exists(videoPath)).toBe(true);
    expect(await exists(thumbPath)).toBe(true);

    await storage.setQuestStepCompletion({
      questId: 'kitchen-lab',
      stepId: 'kitchen-crystals',
      completed: true,
      specimenId: video.id,
      verifiedByAI: true
    });

    await storage.deleteSpecimen(video.id);

    expect(await storage.getSpecimen(video.id)).toBeNull();
    expect(await exists(videoPath)).toBe(false);
    expect(await exists(thumbPath)).toBe(false);

    const quests = await storage.listQuests();
    const kitchen = quests.find((q) => q.id === 'kitchen-lab')!;
    const stepProgress = kitchen.progress['kitchen-crystals'];
    expect(stepProgress.completed).toBe(true);
    expect(stepProgress.specimenId).toBeUndefined();

    // Missing media files on disk (ENOENT) should not crash deleteSpecimen
    const orphan = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2]),
      width: 100,
      height: 100
    });
    await rm(storage.resolveMediaPath(orphan.fileName));
    await expect(storage.deleteSpecimen(orphan.id)).resolves.toBeUndefined();
    expect(await storage.getSpecimen(orphan.id)).toBeNull();

    // Deleting unknown specimen ID is a no-op
    await expect(storage.deleteSpecimen('does-not-exist')).resolves.toBeUndefined();
  });

  it('keeps media files on disk if updating max-scope-data.json fails during deleteSpecimen', async () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
      return;
    }
    const storage = new LocalStorageProvider(workspaceA);
    const photo = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3, 4]),
      width: 640,
      height: 480,
      title: 'Protected Sample'
    });
    const mediaPath = storage.resolveMediaPath(photo.fileName);

    await chmod(workspaceA, 0o555);
    try {
      await expect(storage.deleteSpecimen(photo.id)).rejects.toThrow();
    } finally {
      await chmod(workspaceA, 0o755);
    }

    // Index could not be updated, so media file must remain intact.
    expect(await exists(mediaPath)).toBe(true);
    expect(await storage.getSpecimen(photo.id)).not.toBeNull();
  });

  it('merges custom quests with starter quests and supports create, edit, delete, and progress updates', async () => {
    const storage = new LocalStorageProvider(workspaceA);

    const initialQuests = await storage.listQuests();
    expect(initialQuests).toHaveLength(STARTER_QUESTS.length);
    expect(initialQuests.every((q) => q.builtIn)).toBe(true);

    const created = await storage.saveCustomQuest({
      title: 'Fossil Hunt',
      description: 'Find rock patterns',
      badgeEmoji: '🦴',
      badgeLabel: 'Paleo Scout',
      steps: [
        { prompt: 'Look at a seashell', hint: 'Check for tiny ridges' },
        { prompt: 'Check a pebble', hint: 'Spot speckled dots' }
      ]
    });
    expect(created.builtIn).toBe(false);
    expect(created.id).toBeTruthy();
    expect(created.steps).toHaveLength(2);

    // Edit existing custom quest
    const edited = await storage.saveCustomQuest({
      id: created.id,
      title: 'Fossil & Rock Hunt',
      description: 'Updated description',
      badgeEmoji: '🪨',
      badgeLabel: 'Rock Explorer',
      steps: [{ id: created.steps[0].id, prompt: 'Look at a shell edge', hint: 'Rotate gently' }]
    });
    expect(edited.id).toBe(created.id);
    expect(edited.title).toBe('Fossil & Rock Hunt');
    expect(edited.steps).toHaveLength(1);

    const updatedQuest = await storage.setQuestStepCompletion({
      questId: created.id,
      stepId: edited.steps[0].id,
      completed: true,
      verifiedByAI: false
    });
    expect(updatedQuest.completedStepCount).toBe(1);
    expect(updatedQuest.isComplete).toBe(true);
    expect(updatedQuest.progress[edited.steps[0].id].completedAt).toBeTruthy();

    const undoneQuest = await storage.setQuestStepCompletion({
      questId: created.id,
      stepId: edited.steps[0].id,
      completed: false
    });
    expect(undoneQuest.completedStepCount).toBe(0);
    expect(undoneQuest.isComplete).toBe(false);

    // Cannot overwrite or delete built-in starter quest
    await expect(
      storage.saveCustomQuest({
        id: 'kitchen-lab',
        title: 'Override',
        description: 'Nope',
        badgeEmoji: '❌',
        badgeLabel: 'Nope',
        steps: []
      })
    ).rejects.toThrow();
    await expect(storage.deleteCustomQuest('kitchen-lab')).rejects.toThrow();

    await storage.deleteCustomQuest(created.id);
    const afterDelete = await storage.listQuests();
    expect(afterDelete.map((q) => q.id)).toEqual(STARTER_QUESTS.map((q) => q.id));
  });

  it('backs up corrupted max-scope-data.json to .corrupt.bak and initializes clean v1 state', async () => {
    await mkdir(workspaceA, { recursive: true });
    const dataPath = join(workspaceA, 'max-scope-data.json');
    const corruptPayload = '{broken json!!!';
    await writeFile(dataPath, corruptPayload, 'utf8');

    const storage = new LocalStorageProvider(workspaceA);
    expect(await storage.listSpecimens()).toEqual([]);

    const backupPath = `${dataPath}.corrupt.bak`;
    expect(await exists(backupPath)).toBe(true);
    expect(await readFile(backupPath, 'utf8')).toBe(corruptPayload);

    const recovered = JSON.parse(await readFile(dataPath, 'utf8')) as {
      version: number;
      specimens: Specimen[];
    };
    expect(recovered.version).toBe(1);
    expect(recovered.specimens).toEqual([]);

    // Also handle valid JSON with wrong root shape (e.g. array)
    const wrongShape = '["not-an-object"]';
    await writeFile(dataPath, wrongShape, 'utf8');
    expect(await storage.listSpecimens()).toEqual([]);
    expect(await readFile(backupPath, 'utf8')).toBe(wrongShape);
  });

  it('sanitizes media filenames and rejects path traversal in resolveMediaPath', () => {
    const storage = new LocalStorageProvider(workspaceA);
    const valid = storage.resolveMediaPath('2026-12-25_18-21-06_abc123.jpg');
    expect(valid).toBe(join(workspaceA, 'media', '2026-12-25_18-21-06_abc123.jpg'));
    expect(basename(valid)).toBe('2026-12-25_18-21-06_abc123.jpg');

    const badNames = [
      '',
      '.',
      '..',
      '../secret.txt',
      '../../config.json',
      'sub/file.jpg',
      'sub\\file.jpg',
      'photo.jpg\0.png'
    ];
    for (const bad of badNames) {
      expect(() => storage.resolveMediaPath(bad)).toThrow();
    }
  });

  it('serializes concurrent mutations and recovers cleanly after a rejected mutation', async () => {
    const storage = new LocalStorageProvider(workspaceA);

    const saved = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        storage.savePhoto({
          imageBytes: new Uint8Array([idx]),
          width: 640,
          height: 480,
          title: `Sample ${idx}`
        })
      )
    );

    const listed = await storage.listSpecimens();
    expect(listed).toHaveLength(8);
    expect(new Set(listed.map((s) => s.id))).toEqual(new Set(saved.map((s) => s.id)));

    // Trigger a rejected mutation, then ensure subsequent writes succeed
    await expect(storage.updateSpecimen('missing-id', { title: 'Fail' })).rejects.toThrow();
    const afterFailure = await storage.savePhoto({
      imageBytes: new Uint8Array([99]),
      width: 640,
      height: 480,
      title: 'Recovered'
    });
    expect((await storage.getSpecimen(afterFailure.id))?.title).toBe('Recovered');
  });

  it('rejects custom quests with no valid steps and prunes specimen questLinks on deleteCustomQuest', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    await expect(
      storage.saveCustomQuest({
        title: 'Empty Quest',
        description: 'No prompts',
        badgeEmoji: '🔬',
        badgeLabel: 'Scout',
        steps: [{ prompt: '   ', hint: 'blank' }]
      })
    ).rejects.toThrow('at least one step');

    const quest = await storage.saveCustomQuest({
      title: 'Mineral Hunt',
      description: 'Find rocks',
      badgeEmoji: '💎',
      badgeLabel: 'Geologist',
      steps: [{ prompt: 'Find quartz', hint: 'Glassy sheen' }]
    });

    const specimen = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480,
      questLink: { questId: quest.id, stepId: quest.steps[0].id }
    });
    expect(specimen.questLinks).toHaveLength(1);

    await storage.deleteCustomQuest(quest.id);
    const updated = await storage.getSpecimen(specimen.id);
    expect(updated?.questLinks).toEqual([]);
  });

  it('picks appropriate video file extensions for mp4, mov, ogv, and webm', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const cases: Array<[string, string]> = [
      ['video/mp4', '.mp4'],
      ['video/quicktime', '.mov'],
      ['video/ogg', '.ogv'],
      ['video/webm;codecs=vp9', '.webm']
    ];
    for (const [mimeType, expectedExt] of cases) {
      const saved = await storage.saveVideo({
        videoBytes: new Uint8Array([1, 2]),
        mimeType,
        width: 320,
        height: 240,
        durationMs: 1000
      });
      expect(saved.fileName.endsWith(expectedExt)).toBe(true);
    }
  });

  it('loads v1 max-scope-data.json seamlessly alongside 12 v2 starter quests and preserves progress', async () => {
    await mkdir(workspaceA, { recursive: true });
    const dataPath = join(workspaceA, 'max-scope-data.json');
    const v1Payload = {
      version: 1,
      specimens: [],
      customQuests: [
        {
          id: 'v1-custom',
          title: 'Legacy Custom Quest',
          description: 'Created before v2 schema',
          badgeEmoji: '🧪',
          badgeLabel: 'Legacy Scout',
          builtIn: false,
          steps: [{ id: 'legacy-s1', prompt: 'Check dust', hint: 'Use bright light' }]
        }
      ],
      questProgress: {
        'kitchen-lab': {
          'kitchen-crystals': { completed: true, completedAt: '2026-12-20T12:00:00.000Z' }
        }
      }
    };
    await writeFile(dataPath, JSON.stringify(v1Payload), 'utf8');

    const storage = new LocalStorageProvider(workspaceA);
    const quests = await storage.listQuests();
    expect(quests).toHaveLength(STARTER_QUESTS.length + 1);

    const kitchen = quests.find((q) => q.id === 'kitchen-lab')!;
    expect(kitchen.progress['kitchen-crystals'].completed).toBe(true);
    expect(kitchen.completedStepCount).toBe(1);
    expect(kitchen.isComplete).toBe(false);

    const legacy = quests.find((q) => q.id === 'v1-custom')!;
    expect(legacy.title).toBe('Legacy Custom Quest');
    expect(legacy.isComplete).toBe(false);
    expect(legacy.isMastered).toBe(false);
  });

  it('persists v2 quest metadata and evaluates bonus steps without blocking base completion', async () => {
    const storage = new LocalStorageProvider(workspaceA);
    const created = await storage.saveCustomQuest({
      title: 'Optics Bonus Quest',
      description: 'Includes optional bonus step',
      badgeEmoji: '🌈',
      badgeLabel: 'Optics Ace',
      category: 'optics',
      difficulty: '10-13',
      estimatedMinutes: 15,
      tags: ['light', 'bonus'],
      safetyNote: 'Avoid staring into bright LEDs.',
      author: 'Ms. Rivera',
      source: 'local-custom',
      packId: 'pack-1',
      version: 2,
      steps: [
        {
          prompt: 'Side-lit coin',
          hint: 'Use grazing light',
          sampleObjective: 'Coin edge texture',
          magnificationTip: 'Low zoom',
          lightingTip: 'Side flashlight',
          discussionQuestion: 'Why do shadows appear?',
          referenceImageUrl: 'https://example.com/coin.jpg',
          required: true
        },
        {
          prompt: 'CD rainbow',
          hint: 'Tilt gently',
          required: false
        }
      ]
    });

    expect(created.category).toBe('optics');
    expect(created.safetyNote).toBe('Avoid staring into bright LEDs.');
    expect(created.steps[0].sampleObjective).toBe('Coin edge texture');
    expect(created.steps[1].required).toBe(false);

    const afterRequired = await storage.setQuestStepCompletion({
      questId: created.id,
      stepId: created.steps[0].id,
      completed: true
    });
    expect(afterRequired.isComplete).toBe(true);
    expect(afterRequired.isMastered).toBe(false);
    expect(afterRequired.completedRequiredStepCount).toBe(1);
    expect(afterRequired.bonusStepCount).toBe(1);

    const afterBonus = await storage.setQuestStepCompletion({
      questId: created.id,
      stepId: created.steps[1].id,
      completed: true
    });
    expect(afterBonus.isComplete).toBe(true);
    expect(afterBonus.isMastered).toBe(true);
    expect(afterBonus.completedBonusStepCount).toBe(1);
  });
});