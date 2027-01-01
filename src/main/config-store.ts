import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { PinRequiredError } from '@shared/errors';
import { DEFAULT_LOCALE, isSupportedLocale, type SupportedLocale } from '@shared/i18n';
import {
  DEFAULT_MODELS,
  type AgeLevel,
  type ApiKeyStatus,
  type AppSettingsView,
  type BYOKProviderKind
} from '@shared/types';

const CONFIG_FILE_NAME = 'config.json';
const CONFIG_VERSION = 1;
const PIN_REGEX = /^\d{4}$/;
const PIN_SALT_BYTES = 16;
const PIN_KEY_LEN = 64;
const MIN_KEY_LENGTH_FOR_LAST4 = 8;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 30_000;

const VALID_AGE_LEVELS = new Set<AgeLevel>(['6-9', '10-13', '14+']);
const VALID_PROVIDERS: readonly BYOKProviderKind[] = ['anthropic', 'gemini', 'openai'];

/**
 * Abstraction over OS secret encryption so ConfigStore can be unit-tested
 * without an active Electron runtime.
 */
export interface SecretCipher {
  isAvailable(): boolean;
  encrypt(plain: string): string;
  decrypt(blob: string): string;
}

/**
 * Subset of Electron's `safeStorage` API used by ElectronSafeStorageCipher.
 */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

interface StoredEncryptedKey {
  ciphertext: string;
  last4?: string;
}

interface StoredPin {
  salt: string;
  hash: string;
}

interface PersistedConfig {
  version: number;
  workspacePath: string;
  workspaceBookmark?: string;
  ageLevel: AgeLevel;
  language: SupportedLocale;
  activeProvider: BYOKProviderKind;
  models: Record<BYOKProviderKind, string>;
  encryptedKeys: Partial<Record<BYOKProviderKind, StoredEncryptedKey>>;
  pin?: StoredPin;
}

function resolveElectronSafeStorage(): SafeStorageLike | undefined {
  // Outside the Electron runtime, `require('electron')` resolves to the npm launcher,
  // which downloads the Electron binary as a side effect of being loaded.
  if (!process.versions.electron) {
    return undefined;
  }
  const loaders: Array<() => unknown> = [
    () => (typeof require === 'function' ? require('electron') : undefined),
    () => createRequire(import.meta.url)('electron')
  ];

  for (const load of loaders) {
    try {
      const mod = load() as { safeStorage?: SafeStorageLike } | string | undefined;
      if (typeof mod === 'object' && mod !== null && mod.safeStorage) {
        return mod.safeStorage;
      }
    } catch {
      // Ignore loader failure and try next resolution strategy.
    }
  }
  return undefined;
}

/**
 * SecretCipher implementation backed by Electron's `safeStorage` (or an
 * injected `SafeStorageLike` test double).
 */
export class ElectronSafeStorageCipher implements SecretCipher {
  private readonly storage?: SafeStorageLike;
  private resolvedStorage?: SafeStorageLike;
  private didResolve = false;

  constructor(storage?: SafeStorageLike) {
    this.storage = storage;
  }

  private getStorage(): SafeStorageLike | undefined {
    if (this.storage) {
      return this.storage;
    }
    if (!this.didResolve) {
      this.resolvedStorage = resolveElectronSafeStorage();
      this.didResolve = true;
    }
    return this.resolvedStorage;
  }

  isAvailable(): boolean {
    const storage = this.getStorage();
    return Boolean(storage && storage.isEncryptionAvailable());
  }

  encrypt(plain: string): string {
    const storage = this.getStorage();
    if (!storage || !storage.isEncryptionAvailable()) {
      throw new Error('OS secure storage is unavailable; cannot encrypt API key.');
    }
    return storage.encryptString(plain).toString('base64');
  }

  decrypt(blob: string): string {
    const storage = this.getStorage();
    if (!storage || !storage.isEncryptionAvailable()) {
      throw new Error('OS secure storage is unavailable; cannot decrypt API key.');
    }
    return storage.decryptString(Buffer.from(blob, 'base64'));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProviderKind(value: unknown): value is BYOKProviderKind {
  return typeof value === 'string' && (VALID_PROVIDERS as readonly string[]).includes(value);
}

function resolveActiveProvider(
  activeProvider: BYOKProviderKind,
  encryptedKeys: Partial<Record<BYOKProviderKind, StoredEncryptedKey>>
): BYOKProviderKind {
  if (encryptedKeys[activeProvider]) {
    return activeProvider;
  }
  const firstConfigured = VALID_PROVIDERS.find((provider) => Boolean(encryptedKeys[provider]));
  return firstConfigured ?? activeProvider;
}

function assertProviderKind(kind: BYOKProviderKind): void {
  if (!isProviderKind(kind)) {
    throw new Error(`Unsupported AI provider: ${String(kind)}`);
  }
}

function assertAgeLevel(level: AgeLevel): void {
  if (!VALID_AGE_LEVELS.has(level)) {
    throw new Error(`Unsupported age level: ${String(level)}`);
  }
}

function assertLanguage(language: SupportedLocale): void {
  if (!isSupportedLocale(language)) {
    throw new Error(`Unsupported language: ${String(language)}`);
  }
}

function hashPinWithSalt(pin: string, salt: Buffer): Buffer {
  return scryptSync(pin, salt, PIN_KEY_LEN);
}

function verifyStoredPin(pin: string, storedPin?: StoredPin): boolean {
  if (!PIN_REGEX.test(pin) || !storedPin) {
    return false;
  }
  try {
    const salt = Buffer.from(storedPin.salt, 'hex');
    const expected = Buffer.from(storedPin.hash, 'hex');
    if (salt.length === 0 || expected.length === 0) {
      return false;
    }
    const actual = hashPinWithSalt(pin, salt);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Manages global app settings, encrypted BYOK API keys, and optional 4-digit
 * Parent/Teacher PIN lock in Electron's `userData` directory.
 */
export class ConfigStore {
  private readonly userDataDir: string;
  private readonly defaultWorkspaceDir: string;
  private readonly cipher: SecretCipher;
  private readonly configFilePath: string;
  private readonly now: () => number;
  private readonly defaultLanguage: SupportedLocale;
  private writeQueue: Promise<void> = Promise.resolve();
  private failedPinAttempts = 0;
  private pinLockedUntil = 0;

  constructor(
    userDataDir: string,
    defaultWorkspaceDir: string,
    cipher: SecretCipher = new ElectronSafeStorageCipher(),
    now: () => number = Date.now,
    defaultLanguage: SupportedLocale = DEFAULT_LOCALE
  ) {
    this.userDataDir = userDataDir;
    this.defaultWorkspaceDir = defaultWorkspaceDir;
    this.cipher = cipher;
    this.configFilePath = join(userDataDir, CONFIG_FILE_NAME);
    this.now = now;
    this.defaultLanguage = isSupportedLocale(defaultLanguage) ? defaultLanguage : DEFAULT_LOCALE;
  }

  private assertNotPinLockedOut(): void {
    const remainingMs = this.pinLockedUntil - this.now();
    if (remainingMs > 0) {
      const waitSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
      throw new PinRequiredError(
        `Too many incorrect PIN attempts. Please wait ${waitSeconds}s and try again.`
      );
    }
  }

  private recordFailedPinAttempt(): void {
    this.failedPinAttempts += 1;
    if (this.failedPinAttempts >= MAX_PIN_ATTEMPTS) {
      this.pinLockedUntil = this.now() + PIN_LOCKOUT_MS;
      this.failedPinAttempts = 0;
    }
  }

  private resetPinLockout(): void {
    this.failedPinAttempts = 0;
    this.pinLockedUntil = 0;
  }

  /** Returns sanitized settings safe to send to the renderer (never raw keys or PIN hashes). */
  async getSettingsView(): Promise<AppSettingsView> {
    const config = await this.readConfig();
    return this.toSettingsView(config);
  }

  /** Updates the active age band (`6-9`, `10-13`, or `14+`). */
  async setAgeLevel(level: AgeLevel): Promise<AppSettingsView> {
    assertAgeLevel(level);
    return this.updateConfig((config) => {
      config.ageLevel = level;
    });
  }

  /** Updates the active display & AI language. */
  async setLanguage(language: SupportedLocale): Promise<AppSettingsView> {
    assertLanguage(language);
    return this.updateConfig((config) => {
      config.language = language;
    });
  }

  /** Returns the saved macOS security-scoped bookmark for the workspace folder, if any. */
  async getWorkspaceBookmark(): Promise<string | null> {
    const config = await this.readConfig();
    return config.workspaceBookmark ?? null;
  }

  /** Sets the active local workspace directory path and optional MAS security-scoped bookmark. */
  async setWorkspaceFolder(dir: string, securityScopedBookmark?: string): Promise<AppSettingsView> {
    const trimmed = dir.trim();
    if (!trimmed) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    const normalized = resolve(trimmed);
    const trimmedBookmark = securityScopedBookmark?.trim();
    return this.updateConfig((config) => {
      config.workspacePath = normalized;
      if (trimmedBookmark) {
        config.workspaceBookmark = trimmedBookmark;
      } else {
        delete config.workspaceBookmark;
      }
    });
  }

  /** Selects the active BYOK AI provider. */
  async setActiveProvider(kind: BYOKProviderKind): Promise<AppSettingsView> {
    assertProviderKind(kind);
    return this.updateConfig((config) => {
      config.activeProvider = kind;
    });
  }

  /** Overrides the model for a provider, or resets to default when blank. */
  async setModelOverride(kind: BYOKProviderKind, model: string): Promise<AppSettingsView> {
    assertProviderKind(kind);
    const trimmed = model.trim();
    return this.updateConfig((config) => {
      config.models[kind] = trimmed || DEFAULT_MODELS[kind];
    });
  }

  /** Encrypts and persists an API key for the given provider. */
  async setApiKey(kind: BYOKProviderKind, plainKey: string): Promise<AppSettingsView> {
    assertProviderKind(kind);
    const trimmed = plainKey.trim();
    if (!trimmed) {
      throw new Error('API key cannot be empty.');
    }
    if (!this.cipher.isAvailable()) {
      throw new Error('OS secure storage is unavailable; cannot save API key securely.');
    }
    const ciphertext = this.cipher.encrypt(trimmed);
    const last4 = trimmed.length >= MIN_KEY_LENGTH_FOR_LAST4 ? trimmed.slice(-4) : undefined;
    return this.updateConfig((config) => {
      config.encryptedKeys[kind] = last4 ? { ciphertext, last4 } : { ciphertext };
      if (!config.encryptedKeys[config.activeProvider]) {
        config.activeProvider = kind;
      }
    });
  }

  /** Removes any saved API key for the given provider. */
  async clearApiKey(kind: BYOKProviderKind): Promise<AppSettingsView> {
    assertProviderKind(kind);
    return this.updateConfig((config) => {
      delete config.encryptedKeys[kind];
      const hasRemainingKey = VALID_PROVIDERS.some((provider) =>
        Boolean(config.encryptedKeys[provider])
      );
      config.activeProvider = hasRemainingKey
        ? resolveActiveProvider(config.activeProvider, config.encryptedKeys)
        : VALID_PROVIDERS[0];
    });
  }

  /** Decrypts and returns the saved API key for main-process AI requests, or null if unset. */
  async getDecryptedApiKey(kind: BYOKProviderKind): Promise<string | null> {
    assertProviderKind(kind);
    const config = await this.readConfig();
    const entry = config.encryptedKeys[kind];
    if (!entry) {
      return null;
    }
    return this.cipher.decrypt(entry.ciphertext);
  }

  /** Enables or updates the 4-digit Parent/Teacher PIN using a salted scrypt hash. */
  async setPin(pin4Digits: string): Promise<AppSettingsView> {
    if (!PIN_REGEX.test(pin4Digits)) {
      throw new Error('PIN must be exactly 4 digits.');
    }
    const salt = randomBytes(PIN_SALT_BYTES);
    const hash = hashPinWithSalt(pin4Digits, salt);
    return this.updateConfig((config) => {
      config.pin = {
        salt: salt.toString('hex'),
        hash: hash.toString('hex')
      };
      this.resetPinLockout();
    });
  }

  /** Verifies a 4-digit PIN against the stored salted scrypt hash. */
  async verifyPin(pin: string): Promise<boolean> {
    this.assertNotPinLockedOut();
    if (!PIN_REGEX.test(pin)) {
      return false;
    }
    const config = await this.readConfig();
    if (!config.pin) {
      return false;
    }
    const matched = verifyStoredPin(pin, config.pin);
    if (matched) {
      this.resetPinLockout();
    } else {
      this.recordFailedPinAttempt();
    }
    return matched;
  }

  /** Disables the PIN lock after verifying `currentPin`; throws `PinRequiredError` on mismatch. */
  async disablePin(currentPin: string): Promise<AppSettingsView> {
    return this.updateConfig((config) => {
      if (!config.pin) {
        return false;
      }
      this.assertNotPinLockedOut();
      if (!verifyStoredPin(currentPin, config.pin)) {
        this.recordFailedPinAttempt();
        throw new PinRequiredError('Incorrect Parent/Teacher PIN.');
      }
      delete config.pin;
      this.resetPinLockout();
      return true;
    });
  }

  /**
   * Forgot-PIN recovery: clears the PIN hash/salt AND wipes all saved encrypted
   * API keys across every provider in a single atomic write.
   */
  async resetPinAndClearKeys(): Promise<void> {
    await this.updateConfig((config) => {
      delete config.pin;
      config.encryptedKeys = {};
      this.resetPinLockout();
    });
  }

  /** Returns whether a Parent/Teacher PIN is currently configured. */
  async isPinEnabled(): Promise<boolean> {
    const config = await this.readConfig();
    return Boolean(config.pin?.salt && config.pin?.hash);
  }

  private createDefaultConfig(): PersistedConfig {
    return {
      version: CONFIG_VERSION,
      workspacePath: this.defaultWorkspaceDir,
      ageLevel: '10-13',
      language: this.defaultLanguage,
      activeProvider: VALID_PROVIDERS[0],
      models: { ...DEFAULT_MODELS },
      encryptedKeys: {}
    };
  }

  private sanitizeConfig(raw: unknown): PersistedConfig {
    const defaults = this.createDefaultConfig();
    if (!isRecord(raw)) {
      return defaults;
    }

    const workspacePath =
      typeof raw.workspacePath === 'string' && raw.workspacePath.trim().length > 0
        ? raw.workspacePath
        : defaults.workspacePath;

    const ageLevel =
      typeof raw.ageLevel === 'string' && VALID_AGE_LEVELS.has(raw.ageLevel as AgeLevel)
        ? (raw.ageLevel as AgeLevel)
        : defaults.ageLevel;

    const language = isSupportedLocale(raw.language) ? raw.language : defaults.language;

    const activeProvider = isProviderKind(raw.activeProvider)
      ? raw.activeProvider
      : defaults.activeProvider;

    const models: Record<BYOKProviderKind, string> = { ...defaults.models };
    if (isRecord(raw.models)) {
      for (const provider of VALID_PROVIDERS) {
        const val = raw.models[provider];
        if (typeof val === 'string' && val.trim().length > 0) {
          models[provider] = val.trim();
        }
      }
    }

    const encryptedKeys: Partial<Record<BYOKProviderKind, StoredEncryptedKey>> = {};
    if (isRecord(raw.encryptedKeys)) {
      for (const provider of VALID_PROVIDERS) {
        const entry = raw.encryptedKeys[provider];
        if (isRecord(entry) && typeof entry.ciphertext === 'string' && entry.ciphertext.length > 0) {
          const validLast4 =
            typeof entry.last4 === 'string' && entry.last4.length === 4 ? entry.last4 : undefined;
          encryptedKeys[provider] = validLast4
            ? { ciphertext: entry.ciphertext, last4: validLast4 }
            : { ciphertext: entry.ciphertext };
        }
      }
    }

    let pin: StoredPin | undefined;
    if (
      isRecord(raw.pin) &&
      typeof raw.pin.salt === 'string' &&
      raw.pin.salt.length > 0 &&
      typeof raw.pin.hash === 'string' &&
      raw.pin.hash.length > 0
    ) {
      pin = { salt: raw.pin.salt, hash: raw.pin.hash };
    }

    const workspaceBookmark =
      typeof raw.workspaceBookmark === 'string' && raw.workspaceBookmark.trim().length > 0
        ? raw.workspaceBookmark.trim()
        : undefined;

    return {
      version: CONFIG_VERSION,
      workspacePath,
      ...(workspaceBookmark ? { workspaceBookmark } : {}),
      ageLevel,
      language,
      activeProvider,
      models,
      encryptedKeys,
      ...(pin ? { pin } : {})
    };
  }

  private async readConfig(): Promise<PersistedConfig> {
    try {
      const content = await readFile(this.configFilePath, 'utf8');
      const parsed: unknown = JSON.parse(content);
      return this.sanitizeConfig(parsed);
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        (typeof error === 'object' &&
          error !== null &&
          (error as NodeJS.ErrnoException).code === 'ENOENT')
      ) {
        return this.createDefaultConfig();
      }
      throw error;
    }
  }

  private async writeConfig(config: PersistedConfig): Promise<void> {
    await mkdir(this.userDataDir, { recursive: true });
    const tmpPath = join(
      this.userDataDir,
      `${CONFIG_FILE_NAME}.tmp.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`
    );
    try {
      await writeFile(tmpPath, JSON.stringify(config, null, 2), { encoding: 'utf8', mode: 0o600 });
      await rename(tmpPath, this.configFilePath);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }

  private async updateConfig(
    mutator: (config: PersistedConfig) => boolean | void
  ): Promise<AppSettingsView> {
    let resultView: AppSettingsView | undefined;
    const run = this.writeQueue.then(async () => {
      const config = await this.readConfig();
      const shouldWrite = mutator(config) !== false;
      if (shouldWrite) {
        await this.writeConfig(config);
      }
      resultView = this.toSettingsView(config);
    });
    // Keep queue alive even if a single mutation rejects.
    this.writeQueue = run.catch(() => undefined);
    await run;
    return resultView!;
  }

  private toSettingsView(config: PersistedConfig): AppSettingsView {
    const apiKeys = {} as Record<BYOKProviderKind, ApiKeyStatus>;
    for (const provider of VALID_PROVIDERS) {
      const entry = config.encryptedKeys[provider];
      if (!entry) {
        apiKeys[provider] = { configured: false };
      } else {
        apiKeys[provider] =
          entry.last4 && entry.last4.length === 4
            ? { configured: true, last4: entry.last4 }
            : { configured: true };
      }
    }

    return {
      workspacePath: config.workspacePath,
      workspaceName: basename(config.workspacePath) || config.workspacePath,
      ageLevel: config.ageLevel,
      language: config.language,
      activeProvider: config.activeProvider,
      models: { ...config.models },
      apiKeys,
      pinEnabled: Boolean(config.pin?.salt && config.pin?.hash),
      safeStorageAvailable: this.cipher.isAvailable()
    };
  }
}
