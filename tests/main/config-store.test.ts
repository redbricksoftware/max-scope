import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PinRequiredError } from '@shared/errors';
import { DEFAULT_MODELS } from '@shared/types';
import {
  ConfigStore,
  ElectronSafeStorageCipher,
  type SafeStorageLike,
  type SecretCipher
} from '@main/config-store';

function createMockCipher(available = true): SecretCipher {
  const prefix = 'enc:';
  return {
    isAvailable: () => available,
    encrypt: (plain: string) => `${prefix}${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (blob: string) => {
      if (!blob.startsWith(prefix)) {
        throw new Error('Invalid ciphertext');
      }
      return Buffer.from(blob.slice(prefix.length), 'base64').toString('utf8');
    }
  };
}

describe('ConfigStore', () => {
  let userDataDir: string;
  let defaultWorkspaceDir: string;

  beforeEach(async () => {
    userDataDir = await mkdtemp(join(tmpdir(), 'max-scope-config-'));
    defaultWorkspaceDir = join(userDataDir, 'Documents', 'Max-Scope');
  });

  afterEach(async () => {
    await rm(userDataDir, { recursive: true, force: true });
  });

  it('initializes default settings when config.json does not exist', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    const view = await store.getSettingsView();
    expect(view).toEqual({
      workspacePath: defaultWorkspaceDir,
      workspaceName: 'Max-Scope',
      ageLevel: '10-13',
      language: 'en',
      activeProvider: 'anthropic',
      models: { ...DEFAULT_MODELS },
      apiKeys: {
        anthropic: { configured: false },
        gemini: { configured: false },
        openai: { configured: false }
      },
      pinEnabled: false,
      safeStorageAvailable: true
    });
    expect(await store.isPinEnabled()).toBe(false);
    expect(await store.getDecryptedApiKey('anthropic')).toBeNull();
  });

  it('persists language changes, supports defaultLanguage, and rejects unsupported locales', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true), Date.now, 'es');
    expect((await store.getSettingsView()).language).toBe('es');

    const updated = await store.setLanguage('ar');
    expect(updated.language).toBe('ar');

    const reloaded = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    expect((await reloaded.getSettingsView()).language).toBe('ar');

    await expect(store.setLanguage('zz' as never)).rejects.toThrow('Unsupported language');
  });

  it('auto-activates first configured provider, preserves it on second key, and falls back on clear', async () => {
    const cipher = createMockCipher(true);
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, cipher);

    // First saved key becomes active automatically
    let view = await store.setApiKey('gemini', 'AIza-first-key-1111');
    expect(view.activeProvider).toBe('gemini');

    // Saving a second key does not hijack the already-configured active provider
    view = await store.setApiKey('openai', 'sk-second-key-2222');
    expect(view.activeProvider).toBe('gemini');

    // Clearing the active key falls back to the first remaining configured provider
    view = await store.clearApiKey('gemini');
    expect(view.activeProvider).toBe('openai');

    // Clearing the last remaining key falls back to the first provider (anthropic)
    view = await store.clearApiKey('openai');
    expect(view.activeProvider).toBe('anthropic');

    // Explicit setActiveProvider is still honored even when another provider has a key
    await store.setApiKey('openai', 'sk-saved-key-3333');
    await store.setActiveProvider('anthropic');
    const reloaded = new ConfigStore(userDataDir, defaultWorkspaceDir, cipher);
    expect((await reloaded.getSettingsView()).activeProvider).toBe('anthropic');
  });

  it('persists workspace, age level, active provider, and model overrides across instances', async () => {
    const cipher = createMockCipher(true);
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, cipher);
    const customWorkspace = join(userDataDir, 'Grade5-Lab');

    await store.setWorkspaceFolder(customWorkspace);
    await store.setAgeLevel('6-9');
    await store.setActiveProvider('anthropic');
    await store.setModelOverride('anthropic', 'claude-3-5-haiku-latest');
    await store.setModelOverride('openai', '   ');

    const reloaded = new ConfigStore(userDataDir, defaultWorkspaceDir, cipher);
    const view = await reloaded.getSettingsView();

    expect(view.workspacePath).toBe(customWorkspace);
    expect(view.workspaceName).toBe('Grade5-Lab');
    expect(view.ageLevel).toBe('6-9');
    expect(view.activeProvider).toBe('anthropic');
    expect(view.models.anthropic).toBe('claude-3-5-haiku-latest');
    expect(view.models.openai).toBe(DEFAULT_MODELS.openai);
  });

  it('encrypts API keys via SecretCipher, never stores plaintext, and exposes only last4', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    const secret = 'sk-ant-api03-very-secret-key-6789';

    await store.setApiKey('anthropic', secret);

    const rawDisk = await readFile(join(userDataDir, 'config.json'), 'utf8');
    expect(rawDisk).not.toContain(secret);
    expect(rawDisk).toContain('enc:');

    const view = await store.getSettingsView();
    expect(view.apiKeys.anthropic).toEqual({ configured: true, last4: '6789' });
    expect(view.apiKeys.gemini).toEqual({ configured: false });
    expect(view.apiKeys.openai).toEqual({ configured: false });

    expect(await store.getDecryptedApiKey('anthropic')).toBe(secret);

    await store.clearApiKey('anthropic');
    expect(await store.getDecryptedApiKey('anthropic')).toBeNull();
    expect((await store.getSettingsView()).apiKeys.anthropic).toEqual({ configured: false });
  });

  it('omits last4 when a saved API key is shorter than 8 characters or config has short last4', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    await store.setApiKey('openai', 'abcd');
    await store.setApiKey('gemini', '1234567');

    const rawDisk = await readFile(join(userDataDir, 'config.json'), 'utf8');
    expect(rawDisk).not.toContain('abcd');
    expect(rawDisk).not.toContain('1234567');

    const view = await store.getSettingsView();
    expect(view.apiKeys.openai).toEqual({ configured: true });
    expect('last4' in view.apiKeys.openai).toBe(false);
    expect(view.apiKeys.gemini).toEqual({ configured: true });
    expect('last4' in view.apiKeys.gemini).toBe(false);
    expect(await store.getDecryptedApiKey('openai')).toBe('abcd');

    // Also strip invalid short last4 from persisted config on load
    const parsed = JSON.parse(rawDisk) as {
      encryptedKeys: Record<string, { ciphertext: string; last4?: string }>;
    };
    parsed.encryptedKeys.openai.last4 = 'abcd';
    parsed.encryptedKeys.gemini.last4 = 'ab';
    await writeFile(join(userDataDir, 'config.json'), JSON.stringify(parsed), 'utf8');

    const reloaded = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    const reloadedView = await reloaded.getSettingsView();
    expect(reloadedView.apiKeys.openai).toEqual({ configured: true, last4: 'abcd' });
    expect(reloadedView.apiKeys.gemini).toEqual({ configured: true });
    expect('last4' in reloadedView.apiKeys.gemini).toBe(false);
  });

  it('refuses to store API keys when SecretCipher is unavailable or key is empty', async () => {
    const unavailableStore = new ConfigStore(
      userDataDir,
      defaultWorkspaceDir,
      createMockCipher(false)
    );
    await expect(unavailableStore.setApiKey('openai', 'sk-test-1234')).rejects.toThrow();

    const availableStore = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    await expect(availableStore.setApiKey('openai', '   ')).rejects.toThrow();
  });

  it('hashes 4-digit PIN with scrypt, validates PIN format, and enforces current PIN on disablePin', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    await expect(store.setPin('123')).rejects.toThrow();
    await expect(store.setPin('12345')).rejects.toThrow();
    await expect(store.setPin('12a4')).rejects.toThrow();
    await expect(store.setPin(' 123')).rejects.toThrow();
    await expect(store.setPin('')).rejects.toThrow();

    await store.setPin('1234');

    const rawDisk = await readFile(join(userDataDir, 'config.json'), 'utf8');
    expect(rawDisk).not.toContain('"1234"');

    expect(await store.isPinEnabled()).toBe(true);
    expect((await store.getSettingsView()).pinEnabled).toBe(true);
    expect(await store.verifyPin('1234')).toBe(true);
    expect(await store.verifyPin('0000')).toBe(false);
    expect(await store.verifyPin('123')).toBe(false);

    await expect(store.disablePin('0000')).rejects.toThrow(PinRequiredError);
    expect(await store.isPinEnabled()).toBe(true);

    await store.disablePin('1234');
    expect(await store.isPinEnabled()).toBe(false);
    expect(await store.verifyPin('1234')).toBe(false);
  });

  it('serializes disablePin against concurrent setPin so old PIN cannot wipe new PIN', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    await store.setPin('1234');

    const setPromise = store.setPin('9999');
    const disablePromise = store.disablePin('1234');

    await setPromise;
    await expect(disablePromise).rejects.toThrow(PinRequiredError);
    expect(await store.isPinEnabled()).toBe(true);
    expect(await store.verifyPin('9999')).toBe(true);
    expect(await store.verifyPin('1234')).toBe(false);
  });

  it('resetPinAndClearKeys clears PIN and wipes all encrypted API keys atomically', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    await store.setAgeLevel('14+');
    await store.setPin('4321');
    await store.setApiKey('anthropic', 'sk-ant-1111');
    await store.setApiKey('gemini', 'AIza-gem-2222');
    await store.setApiKey('openai', 'sk-oai-3333');
    await store.setActiveProvider('gemini');

    await store.resetPinAndClearKeys();

    expect(await store.isPinEnabled()).toBe(false);
    expect(await store.verifyPin('4321')).toBe(false);
    expect(await store.getDecryptedApiKey('anthropic')).toBeNull();
    expect(await store.getDecryptedApiKey('gemini')).toBeNull();
    expect(await store.getDecryptedApiKey('openai')).toBeNull();

    const view = await store.getSettingsView();
    expect(view.pinEnabled).toBe(false);
    expect(view.apiKeys).toEqual({
      anthropic: { configured: false },
      gemini: { configured: false },
      openai: { configured: false }
    });
    // Non-secret settings remain intact
    expect(view.ageLevel).toBe('14+');
    expect(view.activeProvider).toBe('gemini');
  });

  it('falls back cleanly to defaults when config.json is corrupted', async () => {
    await writeFile(join(userDataDir, 'config.json'), '{not valid json!!!', 'utf8');
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    const view = await store.getSettingsView();
    expect(view.workspacePath).toBe(defaultWorkspaceDir);
    expect(view.ageLevel).toBe('10-13');
    expect(view.activeProvider).toBe('anthropic');
    expect(view.pinEnabled).toBe(false);

    // Also handle valid JSON of wrong shape
    await writeFile(join(userDataDir, 'config.json'), '["bad-shape"]', 'utf8');
    const view2 = await store.getSettingsView();
    expect(view2.workspacePath).toBe(defaultWorkspaceDir);
    expect(view2.models).toEqual(DEFAULT_MODELS);
  });

  it('re-throws non-ENOENT/non-SyntaxError filesystem errors instead of silently returning defaults', async () => {
    // Creating a directory where config.json is expected causes readFile to fail with EISDIR.
    await mkdir(join(userDataDir, 'config.json'));
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));

    await expect(store.getSettingsView()).rejects.toMatchObject({ code: 'EISDIR' });
  });

  it('writes config.json with 0o600 permissions', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    await store.setAgeLevel('14+');

    if (process.platform !== 'win32') {
      const info = await stat(join(userDataDir, 'config.json'));
      expect(info.mode & 0o777).toBe(0o600);
    }
  });

  it('throttles PIN attempts after 5 consecutive failures and resets after cooldown or success', async () => {
    let clock = 1_000_000;
    const store = new ConfigStore(
      userDataDir,
      defaultWorkspaceDir,
      createMockCipher(true),
      () => clock
    );
    await store.setPin('2468');

    for (let i = 0; i < 5; i += 1) {
      expect(await store.verifyPin('0000')).toBe(false);
    }

    await expect(store.verifyPin('2468')).rejects.toThrow(/Too many incorrect PIN attempts/i);
    await expect(store.disablePin('2468')).rejects.toThrow(/Too many incorrect PIN attempts/i);

    // Advance past 30s cooldown -> valid PIN works and clears lockout state
    clock += 30_001;
    expect(await store.verifyPin('2468')).toBe(true);

    // Also verify resetPinAndClearKeys clears lockout immediately
    for (let i = 0; i < 5; i += 1) {
      expect(await store.verifyPin('1111')).toBe(false);
    }
    await expect(store.verifyPin('2468')).rejects.toThrow(PinRequiredError);
    await store.resetPinAndClearKeys();
    expect(await store.isPinEnabled()).toBe(false);
  });

  it('rejects unsupported provider, age level, and blank workspace folder paths', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    await expect(store.setAgeLevel('99+' as never)).rejects.toThrow('Unsupported age level');
    await expect(store.setActiveProvider('bogus' as never)).rejects.toThrow(
      'Unsupported AI provider'
    );
    await expect(store.setWorkspaceFolder('   ')).rejects.toThrow('cannot be empty');
  });

  it('persists, reloads, and clears macOS security-scoped workspace bookmarks', async () => {
    const store = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    expect(await store.getWorkspaceBookmark()).toBeNull();

    await store.setWorkspaceFolder(defaultWorkspaceDir, '  bookmark-data-123  ');
    const reloaded = new ConfigStore(userDataDir, defaultWorkspaceDir, createMockCipher(true));
    expect(await reloaded.getWorkspaceBookmark()).toBe('bookmark-data-123');

    await reloaded.setWorkspaceFolder(defaultWorkspaceDir);
    expect(await reloaded.getWorkspaceBookmark()).toBeNull();
  });
});

describe('ElectronSafeStorageCipher', () => {
  it('wraps safeStorage-like object for base64 encrypt/decrypt', () => {
    const fakeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(`sealed:${plain}`, 'utf8'),
      decryptString: (buf: Buffer) => {
        const text = buf.toString('utf8');
        if (!text.startsWith('sealed:')) throw new Error('Bad buffer');
        return text.slice('sealed:'.length);
      }
    };

    const cipher = new ElectronSafeStorageCipher(fakeStorage);
    expect(cipher.isAvailable()).toBe(true);
    const blob = cipher.encrypt('sk-secret');
    expect(blob).not.toContain('sk-secret');
    expect(cipher.decrypt(blob)).toBe('sk-secret');
  });

  it('throws on encrypt/decrypt when safeStorage reports unavailable', () => {
    const unavailable: SafeStorageLike = {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.alloc(0),
      decryptString: () => ''
    };

    const cipher = new ElectronSafeStorageCipher(unavailable);
    expect(cipher.isAvailable()).toBe(false);
    expect(() => cipher.encrypt('abc')).toThrow();
    expect(() => cipher.decrypt('YWJj')).toThrow();
  });

  it('reports unavailable safely when instantiated outside Electron runtime', () => {
    const cipher = new ElectronSafeStorageCipher();
    expect(cipher.isAvailable()).toBe(false);
  });
});
