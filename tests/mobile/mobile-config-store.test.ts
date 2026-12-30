import { createHash, randomBytes as nodeRandomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS, PinRequiredError } from '@max-scope/core';
import type {
  CryptoAdapter,
  FileSystemAdapter,
  SecureStoreAdapter
} from '../../apps/mobile/src/storage/adapters';
import { MobileConfigStore } from '../../apps/mobile/src/storage/mobile-config-store';

function normalizeKey(uri: string): string {
  return uri.replace(/\/+$/, '');
}

class InMemoryFileSystem implements FileSystemAdapter {
  readonly files = new Map<string, string | Uint8Array>();
  readonly dirs = new Set<string>();
  onBeforeReadText?: (uri: string) => Promise<void>;
  failNextMove = false;

  async readText(uri: string): Promise<string | null> {
    if (this.onBeforeReadText) {
      await this.onBeforeReadText(uri);
    }
    const val = this.files.get(normalizeKey(uri));
    if (val === undefined) {
      return null;
    }
    return typeof val === 'string' ? val : new TextDecoder().decode(val);
  }

  async writeText(uri: string, content: string): Promise<void> {
    this.files.set(normalizeKey(uri), content);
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
    this.files.delete(normalizeKey(uri));
  }

  async moveFile(fromUri: string, toUri: string): Promise<void> {
    if (this.failNextMove) {
      this.failNextMove = false;
      throw new Error('Simulated config write failure');
    }
    const fromKey = normalizeKey(fromUri);
    const content = this.files.get(fromKey);
    if (content === undefined) {
      throw new Error(`Missing temp file: ${fromKey}`);
    }
    this.files.set(normalizeKey(toUri), content);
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

class InMemorySecureStore implements SecureStoreAdapter {
  readonly entries = new Map<string, string>();
  deletedKeys: string[] = [];

  async getItem(key: string): Promise<string | null> {
    return this.entries.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.entries.set(key, value);
  }

  async deleteItem(key: string): Promise<void> {
    this.deletedKeys.push(key);
    this.entries.delete(key);
  }
}

function createNodeCryptoAdapter(): CryptoAdapter {
  let hashDelayMs = 0;
  const adapter: CryptoAdapter & { setHashDelay(ms: number): void } = {
    setHashDelay(ms: number) {
      hashDelayMs = ms;
    },
    async randomBytes(length: number): Promise<Uint8Array> {
      return new Uint8Array(nodeRandomBytes(length));
    },
    async sha256Hex(input: string): Promise<string> {
      if (hashDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, hashDelayMs));
      }
      return createHash('sha256').update(input, 'utf8').digest('hex');
    },
    randomUuid(): string {
      return randomUUID();
    }
  };
  return adapter;
}

const ROOT = 'file:///documents/max-scope';
const CONFIG_URI = `${ROOT}/config.json`;

describe('MobileConfigStore', () => {
  it('returns fresh defaults matching desktop models and provider', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    const view = await store.getSettingsView();
    expect(view.activeProvider).toBe('anthropic');
    expect(view.ageLevel).toBe('10-13');
    expect(view.language).toBe('en');
    expect(view.models).toEqual(DEFAULT_MODELS);
    expect(view.apiKeys).toEqual({
      anthropic: { configured: false },
      gemini: { configured: false },
      openai: { configured: false }
    });
    expect(view.pinEnabled).toBe(false);
    expect(view.safeStorageAvailable).toBe(true);
  });

  it('persists language changes, supports defaultLanguage, and rejects unsupported locales', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(
      fs,
      secureStore,
      createNodeCryptoAdapter(),
      ROOT,
      Date.now,
      'fr'
    );
    expect((await store.getSettingsView()).language).toBe('fr');

    await store.setLanguage('ur');
    expect((await store.getSettingsView()).language).toBe('ur');

    const updated = await store.updateSettings({ language: 'zh' });
    expect(updated.language).toBe('zh');

    const reloaded = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);
    expect((await reloaded.getSettingsView()).language).toBe('zh');

    await expect(store.setLanguage('invalid' as never)).rejects.toThrow('Unsupported language');
    await expect(store.updateSettings({ language: 'invalid' as never })).rejects.toThrow(
      'Unsupported language'
    );
  });

  it('stores API keys exclusively in SecureStore and exposes last4 only for keys >= 8 chars', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    const secretLong = 'sk-ant-api03-secret-9876';
    const afterLong = await store.saveApiKey('anthropic', secretLong);
    expect(afterLong.apiKeys.anthropic).toEqual({ configured: true, last4: '9876' });
    expect(await store.getDecryptedApiKey('anthropic')).toBe(secretLong);

    // Raw API key must never appear in config.json.
    const rawConfig = await fs.readText(CONFIG_URI);
    expect(rawConfig).not.toBeNull();
    expect(rawConfig).not.toContain(secretLong);
    expect(rawConfig).not.toContain('sk-ant-api03');

    // Keys shorter than 8 chars must omit last4.
    const afterShort = await store.saveApiKey('openai', 'short77');
    expect(afterShort.apiKeys.openai).toEqual({ configured: true });
    expect(afterShort.apiKeys.openai.last4).toBeUndefined();
    expect(await store.getDecryptedApiKey('openai')).toBe('short77');
  });

  it('auto-activates first configured provider without hijacking active key and falls back on clear', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    // First saved key (gemini) auto-activates because default anthropic has no key.
    const afterGemini = await store.saveApiKey('gemini', 'AIza-gemini-key-1111');
    expect(afterGemini.activeProvider).toBe('gemini');

    // Saving a second key (openai) must NOT hijack activeProvider away from gemini.
    const afterOpenAI = await store.saveApiKey('openai', 'sk-openai-key-2222');
    expect(afterOpenAI.activeProvider).toBe('gemini');

    // Clearing the active key (gemini) falls back to remaining configured key (openai).
    const afterClearGemini = await store.clearApiKey('gemini');
    expect(afterClearGemini.activeProvider).toBe('openai');
    expect(await store.getDecryptedApiKey('gemini')).toBeNull();

    // Clearing the last key resets activeProvider to default anthropic.
    const afterClearOpenAI = await store.clearApiKey('openai');
    expect(afterClearOpenAI.activeProvider).toBe('anthropic');
  });

  it('updates ageLevel, activeProvider, workspacePath, and resets blank model overrides to default', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    const updated = await store.updateSettings({
      ageLevel: '6-9',
      activeProvider: 'openai',
      workspacePath: 'file:///documents/classroom',
      models: {
        gemini: 'gemini-pro-latest'
      }
    });

    expect(updated.ageLevel).toBe('6-9');
    expect(updated.activeProvider).toBe('openai');
    expect(updated.workspacePath).toBe('file:///documents/classroom');
    expect(updated.models.gemini).toBe('gemini-pro-latest');

    const resetModel = await store.updateSettings({
      models: {
        gemini: '   '
      }
    });
    expect(resetModel.models.gemini).toBe(DEFAULT_MODELS.gemini);
  });

  it('validates 4-digit PIN, hashes with random salt, and tracks unlock/lock state', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    await expect(store.setPin('123')).rejects.toThrow('4 digits');
    await expect(store.setPin('abcd')).rejects.toThrow('4 digits');

    const afterSet = await store.setPin('1234');
    expect(afterSet.pinEnabled).toBe(true);
    expect(store.isPinUnlocked()).toBe(false);

    const firstRaw = JSON.parse((await fs.readText(CONFIG_URI))!);
    expect(firstRaw.pin.hash).not.toBe('1234');
    expect(firstRaw.pin.salt.length).toBeGreaterThanOrEqual(16);

    // Setting the same PIN again produces a different random salt and hash.
    await store.setPin('1234');
    const secondRaw = JSON.parse((await fs.readText(CONFIG_URI))!);
    expect(secondRaw.pin.salt).not.toBe(firstRaw.pin.salt);
    expect(secondRaw.pin.hash).not.toBe(firstRaw.pin.hash);

    expect(await store.verifyPin('9999')).toBe(false);
    expect(store.isPinUnlocked()).toBe(false);

    expect(await store.verifyPin('1234')).toBe(true);
    expect(store.isPinUnlocked()).toBe(true);

    store.lockPin();
    expect(store.isPinUnlocked()).toBe(false);

    await expect(store.disablePin('9999')).rejects.toBeInstanceOf(PinRequiredError);
    expect((await store.getSettingsView()).pinEnabled).toBe(true);

    const afterDisable = await store.disablePin('1234');
    expect(afterDisable.pinEnabled).toBe(false);
  });

  it('serializes concurrent setPin and disablePin so old PIN cannot wipe a newly set PIN', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const crypto = createNodeCryptoAdapter();
    const store = new MobileConfigStore(fs, secureStore, crypto, ROOT);

    await store.setPin('1111');

    // Race setPin('2222') and disablePin('1111') while forcing an async yield on reads.
    let releaseRead!: () => void;
    let enteredFirstRead = false;
    const gate = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    fs.onBeforeReadText = async () => {
      if (!enteredFirstRead) {
        enteredFirstRead = true;
        await gate;
      }
    };

    const setPromise = store.setPin('2222');
    const disablePromise = store.disablePin('1111');
    releaseRead();

    await setPromise;
    await expect(disablePromise).rejects.toBeInstanceOf(PinRequiredError);

    expect((await store.getSettingsView()).pinEnabled).toBe(true);
    expect(await store.verifyPin('2222')).toBe(true);
    expect(await store.verifyPin('1111')).toBe(false);
  });

  it('resetPinAndClearKeys wipes the PIN and every saved SecureStore API key atomically', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    await store.setPin('4321');
    await store.saveApiKey('anthropic', 'sk-ant-12345678');
    await store.saveApiKey('gemini', 'AIza-12345678');
    await store.saveApiKey('openai', 'sk-oai-12345678');

    await store.resetPinAndClearKeys();

    const view = await store.getSettingsView();
    expect(view.pinEnabled).toBe(false);
    expect(view.activeProvider).toBe('anthropic');
    expect(view.apiKeys).toEqual({
      anthropic: { configured: false },
      gemini: { configured: false },
      openai: { configured: false }
    });
    expect(secureStore.entries.size).toBe(0);
    expect(await store.getDecryptedApiKey('anthropic')).toBeNull();
    expect(await store.getDecryptedApiKey('gemini')).toBeNull();
    expect(await store.getDecryptedApiKey('openai')).toBeNull();
    expect(await store.verifyPin('4321')).toBe(false);
  });

  it('restores the SecureStore API key when clearApiKey fails to persist config.json', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);

    await store.saveApiKey('openai', 'sk-oai-keep-me-1234');
    fs.failNextMove = true;

    await expect(store.clearApiKey('openai')).rejects.toThrow('Simulated config write failure');

    expect(await store.getDecryptedApiKey('openai')).toBe('sk-oai-keep-me-1234');
    const view = await store.getSettingsView();
    expect(view.apiKeys.openai.configured).toBe(true);
    expect(view.apiKeys.openai.last4).toBe('1234');
  });

  it('throttles PIN verification after 5 consecutive failures and resets after cooldown', async () => {
    let clock = 500_000;
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    const store = new MobileConfigStore(
      fs,
      secureStore,
      createNodeCryptoAdapter(),
      ROOT,
      () => clock
    );

    await store.setPin('4321');
    for (let i = 0; i < 5; i += 1) {
      expect(await store.verifyPin('0000')).toBe(false);
    }

    await expect(store.verifyPin('4321')).rejects.toBeInstanceOf(PinRequiredError);
    clock += 30_001;
    expect(await store.verifyPin('4321')).toBe(true);
  });

  it('rejects empty rootDir, invalid patch fields, and restores fallback on corrupt config.json', async () => {
    const fs = new InMemoryFileSystem();
    const secureStore = new InMemorySecureStore();
    expect(() => new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), '  ')).toThrow();

    const store = new MobileConfigStore(fs, secureStore, createNodeCryptoAdapter(), ROOT);
    await expect(store.updateSettings({ ageLevel: 'bad' as never })).rejects.toThrow();
    await expect(store.updateSettings({ activeProvider: 'bad' as never })).rejects.toThrow();
    await expect(store.updateSettings({ workspacePath: '  ' })).rejects.toThrow();
    await expect(store.saveApiKey('openai', '   ')).rejects.toThrow();

    await fs.writeText(CONFIG_URI, '{corrupt json');
    const view = await store.getSettingsView();
    expect(view.activeProvider).toBe('anthropic');
    expect(view.ageLevel).toBe('10-13');
  });
});
