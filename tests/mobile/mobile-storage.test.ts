import { describe, expect, it, vi } from 'vitest';
import type { Specimen } from '@max-scope/core';
import { STARTER_QUESTS } from '@max-scope/core';
import {
  base64ToBytes,
  createExpoFileSystemAdapter,
  type FileSystemAdapter
} from '../../apps/mobile/src/storage/adapters';
import { MobileStorageProvider } from '../../apps/mobile/src/storage/mobile-storage';
import { buildSpecimenShareText } from '../../apps/mobile/src/storage/share';

function normalizeKey(uri: string): string {
  return uri.replace(/\/+$/, '');
}

class InMemoryFileSystem implements FileSystemAdapter {
  readonly files = new Map<string, string | Uint8Array>();
  readonly dirs = new Set<string>();
  failNextIndexWrite = false;
  failNextMove = false;
  failBackupMove: 'none' | 'primary' | 'all' = 'none';
  deleteCalls: string[] = [];

  async readText(uri: string): Promise<string | null> {
    const val = this.files.get(normalizeKey(uri));
    if (val === undefined) {
      return null;
    }
    return typeof val === 'string' ? val : new TextDecoder().decode(val);
  }

  async writeText(uri: string, content: string): Promise<void> {
    const key = normalizeKey(uri);
    if (this.failNextIndexWrite && key.includes('max-scope-data.json')) {
      this.failNextIndexWrite = false;
      throw new Error('Disk full while writing workspace index');
    }
    this.files.set(key, content);
  }

  async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
    this.files.set(normalizeKey(uri), new Uint8Array(bytes));
  }

  async readBytes(uri: string): Promise<Uint8Array | null> {
    const val = this.files.get(normalizeKey(uri));
    if (val === undefined) {
      return null;
    }
    return typeof val === 'string' ? new TextEncoder().encode(val) : new Uint8Array(val);
  }

  async deleteFile(uri: string): Promise<void> {
    const key = normalizeKey(uri);
    this.deleteCalls.push(key);
    this.files.delete(key);
  }

  async moveFile(fromUri: string, toUri: string): Promise<void> {
    const fromKey = normalizeKey(fromUri);
    const toKey = normalizeKey(toUri);
    if (this.failNextMove) {
      this.failNextMove = false;
      throw new Error('Atomic rename failed');
    }
    if (
      toKey.endsWith('.corrupt.bak') &&
      (this.failBackupMove === 'all' ||
        (this.failBackupMove === 'primary' && toKey.endsWith('max-scope-data.json.corrupt.bak')))
    ) {
      throw new Error('Backup move failed');
    }
    const content = this.files.get(fromKey);
    if (content === undefined) {
      throw new Error(`Source missing: ${fromKey}`);
    }
    this.files.set(toKey, content);
    this.files.delete(fromKey);
  }

  async ensureDir(dirUri: string): Promise<void> {
    this.dirs.add(normalizeKey(dirUri));
  }

  async exists(uri: string): Promise<boolean> {
    const key = normalizeKey(uri);
    return this.files.has(key) || this.dirs.has(key);
  }
}

const ROOT = 'file:///documents/max-scope';
const INDEX_URI = `${ROOT}/max-scope-data.json`;

describe('MobileStorageProvider', () => {
  it('saves photo and video bytes under media/ and writes the index atomically', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    const photo = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3, 4]),
      width: 1280,
      height: 720,
      title: 'Salt crystal',
      notes: 'Shiny cubes',
      questLink: { questId: 'kitchen-lab', stepId: 'kitchen-crystals' }
    });

    const video = await storage.saveVideo({
      videoBytes: new Uint8Array([9, 8, 7]),
      thumbnailBytes: new Uint8Array([5, 6]),
      mimeType: 'video/mp4',
      durationMs: 4200,
      width: 1920,
      height: 1080,
      title: 'Moving paramecium'
    });

    expect(photo.type).toBe('photo');
    expect(photo.fileName.endsWith('.jpg')).toBe(true);
    expect(photo.questLinks).toEqual([{ questId: 'kitchen-lab', stepId: 'kitchen-crystals' }]);
    expect(await fs.readBytes(storage.resolveMediaUri(photo.fileName))).toEqual(
      new Uint8Array([1, 2, 3, 4])
    );

    expect(video.type).toBe('video');
    expect(video.fileName.endsWith('.mp4')).toBe(true);
    expect(video.thumbnailFileName?.endsWith('_thumb.jpg')).toBe(true);
    expect(await fs.readBytes(storage.resolveMediaUri(video.fileName))).toEqual(
      new Uint8Array([9, 8, 7])
    );
    expect(await fs.readBytes(storage.resolveMediaUri(video.thumbnailFileName!))).toEqual(
      new Uint8Array([5, 6])
    );

    const rawIndex = await fs.readText(INDEX_URI);
    expect(rawIndex).not.toBeNull();
    const parsed = JSON.parse(rawIndex!);
    expect(parsed.specimens).toHaveLength(2);

    const info = await storage.getWorkspaceInfo();
    expect(info.specimenCount).toBe(2);
    expect(info.folderName).toBe('max-scope');
  });

  it('rejects path traversal in resolveMediaUri', () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    expect(() => storage.resolveMediaUri('../config.json')).toThrow();
    expect(() => storage.resolveMediaUri('nested/file.jpg')).toThrow();
    expect(() => storage.resolveMediaUri('a\\b.jpg')).toThrow();
    expect(() => storage.resolveMediaUri('')).toThrow();
  });

  it('rolls back written media file when saving index fails', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);
    fs.failNextIndexWrite = true;

    await expect(
      storage.savePhoto({
        imageBytes: new Uint8Array([1, 2, 3]),
        width: 100,
        height: 100
      })
    ).rejects.toThrow('Disk full');

    expect([...fs.files.keys()].filter((key) => key.endsWith('.jpg'))).toHaveLength(0);
  });

  it('lists, filters, updates, and searches specimens', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    const first = await storage.savePhoto({
      imageBytes: new Uint8Array([1]),
      width: 640,
      height: 480,
      title: 'Onion skin',
      notes: 'Brick wall cells'
    });
    const second = await storage.saveVideo({
      videoBytes: new Uint8Array([2]),
      mimeType: 'video/quicktime',
      durationMs: 1500,
      width: 640,
      height: 480,
      title: 'Leaf vein',
      notes: 'Green highways'
    });

    await storage.updateSpecimen(first.id, {
      notes: 'Purple onion cells',
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '10-13',
        title: 'Red Onion Epidermis',
        identification: 'Allium cepa epidermal cells',
        confidence: 'high',
        summary: 'Tiny rectangular plant cells lined up like bricks.',
        coolFacts: ['Onion skin is only one cell thick!'],
        lookCloser: ['Find the darker nuclei.'],
        revealed: true,
        analyzedAt: new Date().toISOString()
      }
    });

    expect((await storage.listSpecimens({ type: 'photo' })).map((s) => s.id)).toEqual([first.id]);
    expect((await storage.listSpecimens({ type: 'video' })).map((s) => s.id)).toEqual([second.id]);
    expect((await storage.listSpecimens({ aiIdentifiedOnly: true })).map((s) => s.id)).toEqual([
      first.id
    ]);
    expect((await storage.listSpecimens({ search: 'allium' })).map((s) => s.id)).toEqual([
      first.id
    ]);
    expect((await storage.listSpecimens({ search: 'highways' })).map((s) => s.id)).toEqual([
      second.id
    ]);
  });

  it('enforces Guess-First spoiler guard in search, exportWorkspaceSummary, and buildSpecimenShareText', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([7]),
      width: 800,
      height: 600,
      title: 'Backyard find',
      notes: 'Fuzzy yellow center'
    });

    const unrevealed = await storage.updateSpecimen(saved.id, {
      aiAnalysis: {
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        ageLevel: '6-9',
        title: 'Dandelion Pollen',
        identification: 'Taraxacum officinale pollen grains',
        confidence: 'high',
        summary: 'Spiky golden spheres designed to hitch rides on bees.',
        coolFacts: ['Bees carry pollen in leg baskets.'],
        lookCloser: ['Count the tiny spikes.'],
        revealed: false,
        analyzedAt: new Date().toISOString()
      }
    });

    // Search must not leak unrevealed AI title, identification, or summary.
    expect(await storage.listSpecimens({ search: 'dandelion' })).toHaveLength(0);
    expect(await storage.listSpecimens({ search: 'taraxacum' })).toHaveLength(0);
    expect(await storage.listSpecimens({ search: 'spheres' })).toHaveLength(0);
    // Searching own notes or "mystery" still matches.
    expect((await storage.listSpecimens({ search: 'fuzzy' })).map((s) => s.id)).toEqual([saved.id]);
    expect((await storage.listSpecimens({ search: 'mystery' })).map((s) => s.id)).toEqual([
      saved.id
    ]);

    const hiddenShareText = buildSpecimenShareText(unrevealed);
    expect(hiddenShareText).toContain('Mystery Specimen');
    expect(hiddenShareText).not.toMatch(/dandelion/i);
    expect(hiddenShareText).not.toMatch(/taraxacum/i);
    expect(hiddenShareText).not.toMatch(/spheres/i);
    expect(hiddenShareText).not.toMatch(/baskets/i);

    const hiddenSummary = await storage.exportWorkspaceSummary();
    expect(hiddenSummary.specimens[0].displayTitle).toBe('Mystery Specimen');
    expect(hiddenSummary.specimens[0].revealed).toBe(false);
    expect(JSON.stringify(hiddenSummary)).not.toMatch(/dandelion/i);

    // Once revealed, details appear in share text and summary.
    const revealed: Specimen = {
      ...unrevealed,
      aiAnalysis: { ...unrevealed.aiAnalysis!, revealed: true }
    };
    const revealedShareText = buildSpecimenShareText(revealed);
    expect(revealedShareText).toContain('Dandelion Pollen');
    expect(revealedShareText).toContain('Taraxacum officinale pollen grains');
  });

  it('backs up corrupted max-scope-data.json to .corrupt.bak and resets cleanly', async () => {
    const fs = new InMemoryFileSystem();
    const corrupted = '{not valid json!!!';
    await fs.writeText(INDEX_URI, corrupted);

    const storage = new MobileStorageProvider(ROOT, fs);
    const specimens = await storage.listSpecimens();

    expect(specimens).toEqual([]);
    expect(await fs.readText(`${INDEX_URI}.corrupt.bak`)).toBe(corrupted);
    const repaired = JSON.parse((await fs.readText(INDEX_URI))!);
    expect(repaired).toEqual({
      version: 1,
      specimens: [],
      customQuests: [],
      questProgress: {}
    });
  });

  it('persists index before unlinking media so delete failure leaves media intact', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    const video = await storage.saveVideo({
      videoBytes: new Uint8Array([10, 20, 30]),
      thumbnailBytes: new Uint8Array([40, 50]),
      mimeType: 'video/mp4',
      durationMs: 2000,
      width: 640,
      height: 480
    });

    const videoUri = storage.resolveMediaUri(video.fileName);
    const thumbUri = storage.resolveMediaUri(video.thumbnailFileName!);

    fs.failNextIndexWrite = true;
    await expect(storage.deleteSpecimen(video.id)).rejects.toThrow('Disk full');

    expect(await fs.exists(videoUri)).toBe(true);
    expect(await fs.exists(thumbUri)).toBe(true);
    expect(await storage.getSpecimen(video.id)).not.toBeNull();

    // Retry succeeds and deletes both media files after index update.
    await storage.deleteSpecimen(video.id);
    expect(await storage.getSpecimen(video.id)).toBeNull();
    expect(await fs.exists(videoUri)).toBe(false);
    expect(await fs.exists(thumbUri)).toBe(false);
  });

  it('supports custom quest CRUD, progress tracking, and clears specimen links on delete', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    const initialQuests = await storage.listQuests();
    expect(initialQuests).toHaveLength(STARTER_QUESTS.length);

    const custom = await storage.createQuest({
      title: 'Classroom Fabrics',
      description: 'Compare uniform weaves.',
      badgeEmoji: '🧶',
      badgeLabel: 'Fiber Ace',
      steps: [
        { prompt: 'Look at denim threads', hint: 'Try blue jeans.' },
        { prompt: 'Look at cotton jersey', hint: 'Try a t-shirt.' }
      ]
    });

    expect(custom.builtIn).toBe(false);
    expect(custom.steps).toHaveLength(2);

    const updated = await storage.updateQuest(custom.id, {
      title: 'Classroom Textiles',
      description: 'Compare fabric weaves.',
      badgeEmoji: '🧵',
      badgeLabel: 'Textile Scout',
      steps: custom.steps
    });
    expect(updated.title).toBe('Classroom Textiles');

    const specimen = await storage.savePhoto({
      imageBytes: new Uint8Array([3, 3, 3]),
      width: 640,
      height: 480
    });

    const stepId = updated.steps[0].id;
    const afterFirst = await storage.setQuestStepComplete(custom.id, stepId, true, {
      specimenId: specimen.id,
      verifiedByAI: true
    });
    expect(afterFirst.completedStepCount).toBe(1);
    expect(afterFirst.isComplete).toBe(false);
    expect(afterFirst.progress[stepId].specimenId).toBe(specimen.id);
    expect(afterFirst.progress[stepId].verifiedByAI).toBe(true);

    // Deleting specimen removes dangling specimenId from quest progress.
    await storage.deleteSpecimen(specimen.id);
    const afterSpecimenDelete = (await storage.listQuests()).find((q) => q.id === custom.id)!;
    expect(afterSpecimenDelete.progress[stepId].completed).toBe(true);
    expect(afterSpecimenDelete.progress[stepId].specimenId).toBeUndefined();

    // Completing second step finishes the quest.
    const afterSecond = await storage.setQuestStepComplete(custom.id, updated.steps[1].id, true);
    expect(afterSecond.isComplete).toBe(true);

    // Built-in quests cannot be deleted or modified.
    await expect(storage.deleteQuest(STARTER_QUESTS[0].id)).rejects.toThrow();
    await expect(
      storage.updateQuest(STARTER_QUESTS[0].id, {
        title: 'Nope',
        description: '',
        badgeEmoji: '',
        badgeLabel: '',
        steps: []
      })
    ).rejects.toThrow();

    await storage.deleteQuest(custom.id);
    expect(await storage.listQuests()).toHaveLength(STARTER_QUESTS.length);
  });

  it('preserves corrupted max-scope-data.json and throws when backup moveFile fails', async () => {
    const fs = new InMemoryFileSystem();
    const corrupted = '{corrupt payload}';
    await fs.writeText(INDEX_URI, corrupted);
    fs.failBackupMove = 'all';

    const storage = new MobileStorageProvider(ROOT, fs);

    await expect(storage.listSpecimens()).rejects.toThrow('Backup move failed');
    expect(await fs.readText(INDEX_URI)).toBe(corrupted);
  });

  it('falls back to a timestamped .corrupt.bak path when primary backup move fails', async () => {
    const fs = new InMemoryFileSystem();
    const corrupted = '{corrupt payload}';
    await fs.writeText(INDEX_URI, corrupted);
    fs.failBackupMove = 'primary';

    const storage = new MobileStorageProvider(ROOT, fs);

    expect(await storage.listSpecimens()).toEqual([]);
    const backupKey = [...fs.files.keys()].find(
      (key) => key.startsWith(`${INDEX_URI}.`) && key.endsWith('.corrupt.bak')
    );
    expect(backupKey).toBeDefined();
    expect(await fs.readText(backupKey!)).toBe(corrupted);
    expect(JSON.parse((await fs.readText(INDEX_URI))!)).toEqual({
      version: 1,
      specimens: [],
      customQuests: [],
      questProgress: {}
    });
  });
});

describe('createExpoFileSystemAdapter().moveFile', () => {
  it('moves existing destination to a temp backup before replacing and cleans up temp backup', async () => {
    const files = new Map<string, string>([
      ['file:///tmp/src.tmp', 'new-content'],
      ['file:///tmp/dest.json', 'old-content']
    ]);
    const ops: string[] = [];

    const adapter = createExpoFileSystemAdapter(async () => ({
      EncodingType: { UTF8: 'utf8', Base64: 'base64' },
      async getInfoAsync(uri: string) {
        return { exists: files.has(uri) };
      },
      async moveAsync({ from, to }: { from: string; to: string }) {
        ops.push(`move:${from}->${to}`);
        if (files.has(to)) {
          throw new Error(`Android File.renameTo fails when destination exists: ${to}`);
        }
        const value = files.get(from);
        if (value === undefined) {
          throw new Error(`Missing source: ${from}`);
        }
        files.set(to, value);
        files.delete(from);
      },
      async deleteAsync(uri: string) {
        ops.push(`delete:${uri}`);
        files.delete(uri);
      }
    }) as unknown as typeof import('expo-file-system'));

    await adapter.moveFile('file:///tmp/src.tmp', 'file:///tmp/dest.json');

    expect(files.get('file:///tmp/dest.json')).toBe('new-content');
    expect(files.has('file:///tmp/src.tmp')).toBe(false);
    expect(files.size).toBe(1);
    expect(ops[0]).toMatch(/^move:file:\/\/\/tmp\/dest\.json->file:\/\/\/tmp\/dest\.json\.bak-/);
    expect(ops[1]).toBe('move:file:///tmp/src.tmp->file:///tmp/dest.json');
    expect(ops[2]).toMatch(/^delete:file:\/\/\/tmp\/dest\.json\.bak-/);
  });

  it('restores the temp backup if replacing the destination fails', async () => {
    const files = new Map<string, string>([
      ['file:///tmp/src.tmp', 'new-content'],
      ['file:///tmp/dest.json', 'old-content']
    ]);
    const ops: string[] = [];

    const adapter = createExpoFileSystemAdapter(async () => ({
      EncodingType: { UTF8: 'utf8', Base64: 'base64' },
      async getInfoAsync(uri: string) {
        return { exists: files.has(uri) };
      },
      async moveAsync({ from, to }: { from: string; to: string }) {
        ops.push(`move:${from}->${to}`);
        if (from === 'file:///tmp/src.tmp' && to === 'file:///tmp/dest.json') {
          throw new Error('Simulated rename failure');
        }
        const value = files.get(from);
        if (value === undefined) {
          throw new Error(`Missing source: ${from}`);
        }
        files.set(to, value);
        files.delete(from);
      },
      async deleteAsync(uri: string) {
        files.delete(uri);
      }
    }) as unknown as typeof import('expo-file-system'));

    await expect(
      adapter.moveFile('file:///tmp/src.tmp', 'file:///tmp/dest.json')
    ).rejects.toThrow('Simulated rename failure');

    expect(files.get('file:///tmp/dest.json')).toBe('old-content');
    expect(files.get('file:///tmp/src.tmp')).toBe('new-content');
    expect(files.size).toBe(2);
    expect(ops).toHaveLength(3);
    expect(ops[0]).toMatch(/^move:file:\/\/\/tmp\/dest\.json->file:\/\/\/tmp\/dest\.json\.bak-/);
    expect(ops[1]).toBe('move:file:///tmp/src.tmp->file:///tmp/dest.json');
    expect(ops[2]).toMatch(/^move:file:\/\/\/tmp\/dest\.json\.bak-.*->file:\/\/\/tmp\/dest\.json$/);
  });

  it('validates base64ToBytes length and characters in c2/c3 positions', () => {
    expect(() => base64ToBytes('A')).toThrow('Invalid base64 input.');
    expect(() => base64ToBytes('AA$A')).toThrow('Invalid base64 input.');
    expect(() => base64ToBytes('AAA$')).toThrow('Invalid base64 input.');
    expect(Array.from(base64ToBytes('AQID'))).toEqual([1, 2, 3]);
  });

  it('rejects empty custom quest steps and prunes dangling specimen questLinks on deleteCustomQuest', async () => {
    const fs = new InMemoryFileSystem();
    const storage = new MobileStorageProvider(ROOT, fs);

    await expect(
      storage.saveCustomQuest({
        title: 'Blank Quest',
        description: 'None',
        badgeEmoji: '🔬',
        badgeLabel: 'Scout',
        steps: [{ prompt: '   ', hint: '' }]
      })
    ).rejects.toThrow('at least one step');

    const quest = await storage.createQuest({
      title: 'Leaf Lab',
      description: 'Inspect leaves',
      badgeEmoji: '🌿',
      badgeLabel: 'Botanist',
      steps: [{ prompt: 'Find veins', hint: 'Hold to light' }]
    });

    const specimen = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480,
      questLink: { questId: quest.id, stepId: quest.steps[0].id }
    });
    expect(specimen.questLinks).toHaveLength(1);

    await storage.deleteQuest(quest.id);
    expect((await storage.getSpecimen(specimen.id))?.questLinks).toEqual([]);
  });

  it('loads v1 max-scope-data.json with 12 starter quests and preserves v2 custom metadata and bonus-step mastery', async () => {
    const fs = new InMemoryFileSystem();
    await fs.writeText(
      INDEX_URI,
      JSON.stringify({
        version: 1,
        specimens: [],
        customQuests: [
          {
            id: 'legacy-q',
            title: 'Old Quest',
            description: 'No v2 fields',
            badgeEmoji: '🔬',
            badgeLabel: 'Scout',
            builtIn: false,
            steps: [{ id: 'old-1', prompt: 'Check fabric', hint: 'Stretch flat' }]
          }
        ],
        questProgress: {
          'kitchen-lab': { 'kitchen-crystals': { completed: true } }
        }
      })
    );

    const storage = new MobileStorageProvider(ROOT, fs);
    const quests = await storage.listQuests();
    expect(quests).toHaveLength(STARTER_QUESTS.length + 1);
    expect(quests.find((q) => q.id === 'kitchen-lab')?.completedStepCount).toBe(1);
    expect(quests.find((q) => q.id === 'legacy-q')?.isMastered).toBe(false);

    const created = await storage.saveCustomQuest({
      title: 'Mobile v2 Quest',
      description: 'With bonus step',
      badgeEmoji: '💧',
      badgeLabel: 'Water Ace',
      category: 'water',
      difficulty: '6-9',
      estimatedMinutes: 10,
      tags: ['drops'],
      safetyNote: 'Keep phone dry.',
      author: 'Parent',
      source: 'local-custom',
      packId: 'm-pack',
      version: 2,
      steps: [
        {
          prompt: 'Salt ring',
          hint: 'Dry one drop',
          sampleObjective: 'Evaporated salt ring',
          magnificationTip: 'Start wide',
          lightingTip: 'Top light',
          discussionQuestion: 'Where did the water go?',
          referenceImageUrl: 'https://example.com/salt.jpg',
          required: true
        },
        {
          prompt: 'Soap film',
          hint: 'Tilt slowly',
          required: false
        }
      ]
    });

    const afterReq = await storage.setQuestStepComplete(created.id, created.steps[0].id, true);
    expect(afterReq.isComplete).toBe(true);
    expect(afterReq.isMastered).toBe(false);
    expect(afterReq.safetyNote).toBe('Keep phone dry.');

    const afterBonus = await storage.setQuestStepComplete(created.id, created.steps[1].id, true);
    expect(afterBonus.isMastered).toBe(true);
  });
});
