import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Specimen } from '@max-scope/core';
import {
  base64ToBytes,
  basenameUri,
  bytesToBase64,
  bytesToHex,
  createExpoCryptoAdapter,
  createExpoFileSystemAdapter,
  createExpoSecureStoreAdapter,
  generateUuid,
  joinUri,
  normalizeDirUri,
  type FileSystemAdapter
} from '../../apps/mobile/src/storage/adapters';
import {
  createExpoCameraAdapter,
  createFilePreferencesAdapter
} from '../../apps/mobile/src/camera/expo-camera-adapter';
import { buildSpecimenShareText, shareSpecimen } from '../../apps/mobile/src/storage/share';

const secureStoreMock = {
  getItemAsync: vi.fn(async (k: string) => `val:${k}`),
  setItemAsync: vi.fn(async () => undefined),
  deleteItemAsync: vi.fn(async () => undefined)
};

const cryptoMock = {
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  getRandomBytesAsync: vi.fn(async (n: number) => new Uint8Array(n).fill(7)),
  digestStringAsync: vi.fn(async (_alg: string, input: string) => `sha:${input}`)
};

const sharingMock = {
  isAvailableAsync: vi.fn(async () => true),
  shareAsync: vi.fn(async () => undefined)
};

const cameraMock = {
  requestCameraPermissionsAsync: vi.fn(async () => ({ granted: true }))
};

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-share-1',
    type: 'photo',
    fileName: 'spec-share-1.jpg',
    mimeType: 'image/jpeg',
    width: 1280,
    height: 720,
    createdAt: '2026-12-25T12:00:00.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: [],
    ...overrides
  };
}

class MemoryFs implements FileSystemAdapter {
  readonly files = new Map<string, string>();
  readonly dirs = new Set<string>();
  failNextMove = false;

  async readText(uri: string): Promise<string | null> {
    return this.files.get(uri) ?? null;
  }
  async writeText(uri: string, content: string): Promise<void> {
    this.files.set(uri, content);
  }
  async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
    this.files.set(uri, bytesToBase64(bytes));
  }
  async readBytes(uri: string): Promise<Uint8Array | null> {
    const val = this.files.get(uri);
    return val !== undefined ? base64ToBytes(val) : null;
  }
  async deleteFile(uri: string): Promise<void> {
    this.files.delete(uri);
  }
  async moveFile(fromUri: string, toUri: string): Promise<void> {
    if (this.failNextMove) {
      this.failNextMove = false;
      throw new Error('move boom');
    }
    const val = this.files.get(fromUri);
    if (val === undefined) throw new Error('missing source');
    this.files.set(toUri, val);
    this.files.delete(fromUri);
  }
  async ensureDir(dirUri: string): Promise<void> {
    this.dirs.add(dirUri);
  }
  async exists(uri: string): Promise<boolean> {
    return this.files.has(uri) || this.dirs.has(uri);
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mobile storage adapters', () => {
  it('encodes/decodes hex and base64 cleanly and rejects invalid base64', () => {
    expect(bytesToHex(new Uint8Array([0, 15, 255]))).toBe('000fff');

    const samples = [
      new Uint8Array([]),
      new Uint8Array([65]),
      new Uint8Array([65, 66]),
      new Uint8Array([65, 66, 67]),
      new Uint8Array([0, 1, 2, 127, 128, 254, 255])
    ];
    for (const sample of samples) {
      expect(base64ToBytes(bytesToBase64(sample))).toEqual(sample);
    }

    expect(() => base64ToBytes('a')).toThrow('Invalid base64');
    expect(() => base64ToBytes('ab$d')).toThrow('Invalid base64');
  });

  it('normalizes, joins, and extracts basenames for URIs', () => {
    expect(normalizeDirUri('file:///')).toBe('file:///');
    expect(normalizeDirUri('/')).toBe('/');
    expect(normalizeDirUri('file:///docs/max///')).toBe('file:///docs/max');
    expect(() => normalizeDirUri('   ')).toThrow('empty');

    expect(joinUri('file:///docs/', '/media/', '', 'photo.jpg')).toBe(
      'file:///docs/media/photo.jpg'
    );
    expect(joinUri('file:///', 'max-scope')).toBe('file:///max-scope');

    expect(basenameUri('file:///docs/max-scope/')).toBe('max-scope');
    expect(basenameUri('photo.jpg')).toBe('photo.jpg');
  });

  it('generates valid v4 UUIDs with Web Crypto, getRandomValues, and JS fallback', () => {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(generateUuid()).toMatch(uuidRegex);

    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    try {
      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: {
          getRandomValues: (arr: Uint8Array) => arr.fill(0xab)
        }
      });
      expect(generateUuid()).toMatch(uuidRegex);

      Object.defineProperty(globalThis, 'crypto', {
        configurable: true,
        value: undefined
      });
      expect(generateUuid()).toMatch(uuidRegex);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'crypto', originalDescriptor);
      }
    }
  });

  it('wraps expo-file-system operations including atomic backup+rollback in moveFile', async () => {
    const store = new Map<string, string>();
    let failOnMoveFrom = '';
    const fakeFs = {
      EncodingType: { UTF8: 'utf8', Base64: 'base64' },
      getInfoAsync: vi.fn(async (uri: string) => ({ exists: store.has(uri) })),
      readAsStringAsync: vi.fn(async (uri: string) => store.get(uri) ?? ''),
      writeAsStringAsync: vi.fn(async (uri: string, content: string) => {
        store.set(uri, content);
      }),
      deleteAsync: vi.fn(async (uri: string) => {
        store.delete(uri);
      }),
      moveAsync: vi.fn(async ({ from, to }: { from: string; to: string }) => {
        if (failOnMoveFrom && from === failOnMoveFrom) {
          throw new Error('rename failed');
        }
        const value = store.get(from);
        if (value === undefined) throw new Error('ENOENT');
        store.set(to, value);
        store.delete(from);
      }),
      makeDirectoryAsync: vi.fn(async () => undefined)
    };

    const adapter = createExpoFileSystemAdapter(async () => fakeFs as unknown as typeof import('expo-file-system'));

    await adapter.ensureDir('file:///root/media');
    expect(await adapter.exists('file:///root/a.txt')).toBe(false);
    expect(await adapter.readText('file:///root/a.txt')).toBeNull();
    expect(await adapter.readBytes('file:///root/a.bin')).toBeNull();

    await adapter.writeText('file:///root/a.txt', 'hello');
    expect(await adapter.readText('file:///root/a.txt')).toBe('hello');
    expect(await adapter.exists('file:///root/a.txt')).toBe(true);

    await adapter.writeBytes('file:///root/a.bin', new Uint8Array([1, 2, 3, 255]));
    expect(await adapter.readBytes('file:///root/a.bin')).toEqual(new Uint8Array([1, 2, 3, 255]));

    // moveFile same URI is a no-op.
    await adapter.moveFile('file:///root/a.txt', 'file:///root/a.txt');
    expect(await adapter.readText('file:///root/a.txt')).toBe('hello');

    // moveFile when destination doesn't exist.
    await adapter.moveFile('file:///root/a.txt', 'file:///root/b.txt');
    expect(await adapter.readText('file:///root/a.txt')).toBeNull();
    expect(await adapter.readText('file:///root/b.txt')).toBe('hello');

    // moveFile when destination exists swaps via backup cleanly.
    await adapter.writeText('file:///root/tmp.txt', 'updated');
    await adapter.moveFile('file:///root/tmp.txt', 'file:///root/b.txt');
    expect(await adapter.readText('file:///root/b.txt')).toBe('updated');

    // moveFile rollback restores original destination on move failure.
    await adapter.writeText('file:///root/tmp2.txt', 'broken');
    failOnMoveFrom = 'file:///root/tmp2.txt';
    await expect(
      adapter.moveFile('file:///root/tmp2.txt', 'file:///root/b.txt')
    ).rejects.toThrow('rename failed');
    failOnMoveFrom = '';
    expect(await adapter.readText('file:///root/b.txt')).toBe('updated');

    await adapter.deleteFile('file:///root/b.txt');
    expect(await adapter.exists('file:///root/b.txt')).toBe(false);
  });

  it('wraps expo-secure-store and expo-crypto adapters lazily', async () => {
    const secure = createExpoSecureStoreAdapter(
      async () => secureStoreMock as unknown as typeof import('expo-secure-store')
    );
    expect(await secure.getItem('k1')).toBe('val:k1');
    await secure.setItem('k1', 'secret');
    await secure.deleteItem('k1');
    expect(secureStoreMock.setItemAsync).toHaveBeenCalledWith('k1', 'secret');
    expect(secureStoreMock.deleteItemAsync).toHaveBeenCalledWith('k1');

    const crypto = createExpoCryptoAdapter(
      async () => cryptoMock as unknown as typeof import('expo-crypto')
    );
    expect(await crypto.randomBytes(4)).toEqual(new Uint8Array([7, 7, 7, 7]));
    expect(await crypto.sha256Hex('salt:1234')).toBe('sha:salt:1234');
    expect(crypto.randomUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
  });
});

describe('expo-camera-adapter', () => {
  it('lists built-in cameras, requests camera permission, and starts a lightweight session', async () => {
    const adapter = createExpoCameraAdapter(
      async () => ({ Camera: cameraMock }) as unknown as typeof import('expo-camera')
    );
    const builtIn = await adapter.listBuiltInCameras();
    expect(builtIn.map((d) => d.id)).toEqual(['builtin-back', 'builtin-front']);

    expect(await adapter.requestCameraPermission()).toBe(true);
    expect(cameraMock.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);

    const session = await adapter.startStream(builtIn[0]);
    expect(session.sourceId).toBe('builtin-back');
    expect(() => session.stop()).not.toThrow();

    expect(await adapter.isUsbUvcSupported()).toBe(false);
    expect(await adapter.listUsbDevices()).toEqual([]);
    expect(await adapter.requestUsbPermission('usb-1')).toBe(false);
    const sub = adapter.addUsbDeviceChangeListener?.(() => undefined);
    expect(() => sub?.remove()).not.toThrow();
  });

  it('persists preferences to camera-prefs.json, recovers from corrupt JSON, and cleans temp file on write failure', async () => {
    const fs = new MemoryFs();
    const prefs = createFilePreferencesAdapter(fs, 'file:///root');

    expect(await prefs.getItem('missing')).toBeNull();
    await prefs.setItem('cam', 'builtin-back');
    expect(await prefs.getItem('cam')).toBe('builtin-back');
    await prefs.deleteItem?.('cam');
    expect(await prefs.getItem('cam')).toBeNull();

    // Corrupt JSON recovers cleanly.
    fs.files.set('file:///root/camera-prefs.json', '{not-json');
    expect(await prefs.getItem('cam')).toBeNull();

    // Non-object JSON recovers cleanly.
    fs.files.set('file:///root/camera-prefs.json', '[]');
    expect(await prefs.getItem('cam')).toBeNull();

    // Failed atomic move deletes temp file and rejects cleanly.
    fs.failNextMove = true;
    await expect(prefs.setItem('cam', 'builtin-front')).rejects.toThrow('move boom');
    const tempFiles = Array.from(fs.files.keys()).filter((k) => k.includes('.tmp-'));
    expect(tempFiles).toEqual([]);
  });
});

describe('shareSpecimen', () => {
  it('builds spoiler-safe share text for unrevealed, revealed, and plain specimens', () => {
    const mystery = makeSpecimen({
      notes: 'Shiny white squares',
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '10-13',
        title: 'Secret Salt Cube',
        identification: 'Halite',
        confidence: 'high',
        summary: 'Hidden sodium chloride summary',
        coolFacts: ['Hidden fact'],
        lookCloser: ['Hidden tip'],
        revealed: false,
        analyzedAt: '2026-12-25T12:00:00.000Z'
      }
    });
    const mysteryText = buildSpecimenShareText(mystery);
    expect(mysteryText).toContain('Mystery Specimen');
    expect(mysteryText).toContain('Shiny white squares');
    expect(mysteryText).not.toContain('Secret Salt Cube');
    expect(mysteryText).not.toContain('Halite');
    expect(mysteryText).not.toContain('Hidden sodium chloride');

    const revealed = makeSpecimen({
      title: 'Kitchen Find',
      notes: 'From table shaker',
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '10-13',
        title: 'Salt Crystal',
        identification: 'Sodium chloride',
        confidence: 'high',
        summary: 'Cubic mineral crystal.',
        coolFacts: [],
        lookCloser: [],
        revealed: true,
        analyzedAt: '2026-12-25T12:00:00.000Z'
      }
    });
    const revealedText = buildSpecimenShareText(revealed);
    expect(revealedText).toContain('Kitchen Find');
    expect(revealedText).toContain('Salt Crystal');
    expect(revealedText).toContain('Identification: Sodium chloride');
    expect(revealedText).toContain('Cubic mineral crystal.');
    expect(revealedText).toContain('Field notes: From table shaker');
  });

  it('handles missing mediaUri, unavailable sharing, and available sharing', async () => {
    const specimen = makeSpecimen({ title: 'Leaf' });

    const noUri = await shareSpecimen(specimen);
    expect(noUri.shared).toBe(false);
    expect(noUri.text).toContain('Leaf');

    const loadSharing = async () => sharingMock as unknown as typeof import('expo-sharing');
    sharingMock.isAvailableAsync.mockResolvedValueOnce(false);
    const unavailable = await shareSpecimen(specimen, 'file:///leaf.jpg', loadSharing);
    expect(unavailable.shared).toBe(false);

    sharingMock.isAvailableAsync.mockResolvedValueOnce(true);
    const shared = await shareSpecimen(specimen, 'file:///leaf.jpg', loadSharing);
    expect(shared.shared).toBe(true);
    expect(sharingMock.shareAsync).toHaveBeenCalledWith('file:///leaf.jpg', {
      dialogTitle: 'Leaf'
    });
  });
});
