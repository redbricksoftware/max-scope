import {
  DEFAULT_LOCALE,
  DEFAULT_MODELS,
  PinRequiredError,
  isSupportedLocale,
  type AgeLevel,
  type ApiKeyStatus,
  type AppSettingsView,
  type BYOKProviderKind,
  type SupportedLocale
} from '@max-scope/core';
import {
  basenameUri,
  bytesToHex,
  joinUri,
  normalizeDirUri,
  type CryptoAdapter,
  type FileSystemAdapter,
  type SecureStoreAdapter
} from './adapters';

const CONFIG_FILE_NAME = 'config.json';
const CONFIG_VERSION = 1;
const PIN_REGEX = /^\d{4}$/;
const PIN_SALT_BYTES = 16;
const MIN_KEY_LENGTH_FOR_LAST4 = 8;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCKOUT_MS = 30_000;

const VALID_AGE_LEVELS = new Set<AgeLevel>(['6-9', '10-13', '14+']);
const VALID_PROVIDERS: readonly BYOKProviderKind[] = ['anthropic', 'gemini', 'openai'];

interface StoredApiKeyMeta {
  configured: true;
  last4?: string;
}

interface StoredPin {
  salt: string;
  hash: string;
}

interface PersistedMobileConfig {
  version: number;
  workspacePath: string;
  ageLevel: AgeLevel;
  language: SupportedLocale;
  activeProvider: BYOKProviderKind;
  models: Record<BYOKProviderKind, string>;
  apiKeys: Partial<Record<BYOKProviderKind, StoredApiKeyMeta>>;
  pin?: StoredPin;
}

export interface MobileSettingsPatch {
  ageLevel?: AgeLevel;
  language?: SupportedLocale;
  workspacePath?: string;
  activeProvider?: BYOKProviderKind;
  models?: Partial<Record<BYOKProviderKind, string>>;
}

function secureStoreKeyForProvider(kind: BYOKProviderKind): string {
  return `maxscope.apiKey.${kind}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProviderKind(value: unknown): value is BYOKProviderKind {
  return typeof value === 'string' && (VALID_PROVIDERS as readonly string[]).includes(value);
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

function resolveActiveProvider(
  activeProvider: BYOKProviderKind,
  apiKeys: Partial<Record<BYOKProviderKind, StoredApiKeyMeta>>
): BYOKProviderKind {
  if (apiKeys[activeProvider]) {
    return activeProvider;
  }
  const firstConfigured = VALID_PROVIDERS.find((provider) => Boolean(apiKeys[provider]));
  return firstConfigured ?? activeProvider;
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Mobile settings, SecureStore BYOK key manager, and salted 4-digit
 * Parent/Teacher PIN lock with promise-chain mutex serialization.
 */
export class MobileConfigStore {
  private readonly fs: FileSystemAdapter;
  private readonly secureStore: SecureStoreAdapter;
  private readonly crypto: CryptoAdapter;
  private readonly rootDir: string;
  private readonly configFileUri: string;
  private readonly now: () => number;
  private readonly defaultLanguage: SupportedLocale;
  private writeQueue: Promise<void> = Promise.resolve();
  private pinUnlocked = false;
  private failedPinAttempts = 0;
  private pinLockedUntil = 0;

  constructor(
    fs: FileSystemAdapter,
    secureStore: SecureStoreAdapter,
    crypto: CryptoAdapter,
    rootDir: string,
    now: () => number = Date.now,
    defaultLanguage: SupportedLocale = DEFAULT_LOCALE
  ) {
    if (!rootDir.trim()) {
      throw new Error('Config root directory cannot be empty.');
    }
    this.fs = fs;
    this.secureStore = secureStore;
    this.crypto = crypto;
    this.rootDir = normalizeDirUri(rootDir);
    this.configFileUri = joinUri(this.rootDir, CONFIG_FILE_NAME);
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

  /** Returns sanitized settings (never raw API keys or PIN hashes). */
  async getSettingsView(): Promise<AppSettingsView> {
    return this.runExclusive(async () => {
      const config = await this.readConfig();
      return this.toSettingsView(config);
    });
  }

  /** Updates the active display & AI language. */
  async setLanguage(language: SupportedLocale): Promise<AppSettingsView> {
    assertLanguage(language);
    return this.updateConfig((config) => {
      config.language = language;
    });
  }

  /** Updates non-secret settings; blank model strings reset that provider to its default. */
  async updateSettings(patch: MobileSettingsPatch): Promise<AppSettingsView> {
    if (patch.ageLevel !== undefined) {
      assertAgeLevel(patch.ageLevel);
    }
    if (patch.language !== undefined) {
      assertLanguage(patch.language);
    }
    if (patch.activeProvider !== undefined) {
      assertProviderKind(patch.activeProvider);
    }
    if (patch.workspacePath !== undefined && !patch.workspacePath.trim()) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    if (patch.models !== undefined) {
      for (const key of Object.keys(patch.models)) {
        assertProviderKind(key as BYOKProviderKind);
      }
    }

    return this.updateConfig((config) => {
      if (patch.ageLevel !== undefined) {
        config.ageLevel = patch.ageLevel;
      }
      if (patch.language !== undefined) {
        config.language = patch.language;
      }
      if (patch.workspacePath !== undefined) {
        config.workspacePath = normalizeDirUri(patch.workspacePath);
      }
      if (patch.activeProvider !== undefined) {
        config.activeProvider = patch.activeProvider;
      }
      if (patch.models !== undefined) {
        for (const provider of VALID_PROVIDERS) {
          const modelValue = patch.models[provider];
          if (modelValue !== undefined) {
            const trimmed = modelValue.trim();
            config.models[provider] = trimmed || DEFAULT_MODELS[provider];
          }
        }
      }
    });
  }

  /** Saves an API key exclusively in SecureStore and records only metadata in config.json. */
  async saveApiKey(kind: BYOKProviderKind, plainKey: string): Promise<AppSettingsView> {
    assertProviderKind(kind);
    const trimmed = plainKey.trim();
    if (!trimmed) {
      throw new Error('API key cannot be empty.');
    }
    const last4 = trimmed.length >= MIN_KEY_LENGTH_FOR_LAST4 ? trimmed.slice(-4) : undefined;
    const storeKey = secureStoreKeyForProvider(kind);

    return this.runExclusive(async () => {
      const config = await this.readConfig();
      const previousKey = await this.secureStore.getItem(storeKey);
      await this.secureStore.setItem(storeKey, trimmed);

      config.apiKeys[kind] = last4 ? { configured: true, last4 } : { configured: true };
      if (!config.apiKeys[config.activeProvider]) {
        config.activeProvider = kind;
      }

      try {
        await this.writeConfig(config);
      } catch (error) {
        if (previousKey === null) {
          await this.secureStore.deleteItem(storeKey).catch(() => undefined);
        } else {
          await this.secureStore.setItem(storeKey, previousKey).catch(() => undefined);
        }
        throw error;
      }
      return this.toSettingsView(config);
    });
  }

  /** Deletes the provider key from SecureStore and falls back to another configured key if active. */
  async clearApiKey(kind: BYOKProviderKind): Promise<AppSettingsView> {
    assertProviderKind(kind);
    const storeKey = secureStoreKeyForProvider(kind);

    return this.runExclusive(async () => {
      const config = await this.readConfig();
      const previousKey = await this.secureStore.getItem(storeKey);
      await this.secureStore.deleteItem(storeKey);
      delete config.apiKeys[kind];

      const hasRemainingKey = VALID_PROVIDERS.some((provider) => Boolean(config.apiKeys[provider]));
      config.activeProvider = hasRemainingKey
        ? resolveActiveProvider(config.activeProvider, config.apiKeys)
        : VALID_PROVIDERS[0];

      try {
        await this.writeConfig(config);
      } catch (error) {
        if (previousKey !== null) {
          await this.secureStore.setItem(storeKey, previousKey).catch(() => undefined);
        }
        throw error;
      }
      return this.toSettingsView(config);
    });
  }

  /** Returns the decrypted API key from SecureStore for AI requests, or null if unset. */
  async getDecryptedApiKey(kind: BYOKProviderKind): Promise<string | null> {
    assertProviderKind(kind);
    return this.runExclusive(async () => {
      const value = await this.secureStore.getItem(secureStoreKeyForProvider(kind));
      return value && value.length > 0 ? value : null;
    });
  }

  /** Sets or replaces the 4-digit Parent/Teacher PIN using a random salt and SHA-256 hash. */
  async setPin(pin4Digits: string): Promise<AppSettingsView> {
    if (!PIN_REGEX.test(pin4Digits)) {
      throw new Error('PIN must be exactly 4 digits.');
    }

    return this.runExclusive(async () => {
      const config = await this.readConfig();
      const saltHex = bytesToHex(await this.crypto.randomBytes(PIN_SALT_BYTES));
      const hashHex = await this.hashPin(pin4Digits, saltHex);
      config.pin = { salt: saltHex, hash: hashHex };
      await this.writeConfig(config);
      this.pinUnlocked = false;
      this.resetPinLockout();
      return this.toSettingsView(config);
    });
  }

  /** Verifies a 4-digit PIN and unlocks the session on match. */
  async verifyPin(pin: string): Promise<boolean> {
    this.assertNotPinLockedOut();
    if (!PIN_REGEX.test(pin)) {
      return false;
    }
    return this.runExclusive(async () => {
      this.assertNotPinLockedOut();
      const config = await this.readConfig();
      if (!config.pin) {
        return false;
      }
      const matched = await this.verifyStoredPin(pin, config.pin);
      if (matched) {
        this.pinUnlocked = true;
        this.resetPinLockout();
      } else {
        this.recordFailedPinAttempt();
      }
      return matched;
    });
  }

  /** Disables the PIN lock after verifying `currentPin`; throws `PinRequiredError` on mismatch. */
  async disablePin(currentPin: string): Promise<AppSettingsView> {
    return this.runExclusive(async () => {
      const config = await this.readConfig();
      if (!config.pin) {
        return this.toSettingsView(config);
      }
      this.assertNotPinLockedOut();
      const matched = await this.verifyStoredPin(currentPin, config.pin);
      if (!matched) {
        this.recordFailedPinAttempt();
        throw new PinRequiredError('Incorrect Parent/Teacher PIN.');
      }
      delete config.pin;
      await this.writeConfig(config);
      this.pinUnlocked = false;
      this.resetPinLockout();
      return this.toSettingsView(config);
    });
  }

  /**
   * Forgot-PIN recovery: clears the PIN hash/salt AND wipes every saved API key
   * from SecureStore and config.json inside a single serialized operation.
   */
  async resetPinAndClearKeys(): Promise<void> {
    return this.runExclusive(async () => {
      const results = await Promise.allSettled(
        VALID_PROVIDERS.map((provider) =>
          this.secureStore.deleteItem(secureStoreKeyForProvider(provider))
        )
      );
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult => result.status === 'rejected'
      );
      if (firstFailure) {
        throw new Error(`Failed to clear one or more stored API keys: ${String(firstFailure.reason)}`);
      }

      const config = await this.readConfig();
      delete config.pin;
      config.apiKeys = {};
      config.activeProvider = VALID_PROVIDERS[0];
      await this.writeConfig(config);
      this.pinUnlocked = false;
      this.resetPinLockout();
    });
  }

  /** Returns whether the current session has unlocked the PIN lock (fail-closed). */
  isPinUnlocked(): boolean {
    return this.pinUnlocked;
  }

  /** Re-locks the Parent/Teacher PIN session. */
  lockPin(): void {
    this.pinUnlocked = false;
  }

  private async hashPin(pin: string, saltHex: string): Promise<string> {
    return (await this.crypto.sha256Hex(`${saltHex}:${pin}`)).toLowerCase();
  }

  private async verifyStoredPin(pin: string, storedPin?: StoredPin): Promise<boolean> {
    if (!PIN_REGEX.test(pin) || !storedPin) {
      return false;
    }
    const actualHash = await this.hashPin(pin, storedPin.salt);
    return constantTimeHexEqual(actualHash, storedPin.hash.toLowerCase());
  }

  private createDefaultConfig(): PersistedMobileConfig {
    return {
      version: CONFIG_VERSION,
      workspacePath: this.rootDir,
      ageLevel: '10-13',
      language: this.defaultLanguage,
      activeProvider: VALID_PROVIDERS[0],
      models: { ...DEFAULT_MODELS },
      apiKeys: {}
    };
  }

  private sanitizeConfig(raw: unknown): PersistedMobileConfig {
    const defaults = this.createDefaultConfig();
    if (!isRecord(raw)) {
      return defaults;
    }

    const workspacePath =
      typeof raw.workspacePath === 'string' && raw.workspacePath.trim().length > 0
        ? normalizeDirUri(raw.workspacePath)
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

    const apiKeys: Partial<Record<BYOKProviderKind, StoredApiKeyMeta>> = {};
    if (isRecord(raw.apiKeys)) {
      for (const provider of VALID_PROVIDERS) {
        const entry = raw.apiKeys[provider];
        if (isRecord(entry) && entry.configured === true) {
          const validLast4 =
            typeof entry.last4 === 'string' && entry.last4.length === 4 ? entry.last4 : undefined;
          apiKeys[provider] = validLast4
            ? { configured: true, last4: validLast4 }
            : { configured: true };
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

    return {
      version: CONFIG_VERSION,
      workspacePath,
      ageLevel,
      language,
      activeProvider,
      models,
      apiKeys,
      ...(pin ? { pin } : {})
    };
  }

  private async readConfig(): Promise<PersistedMobileConfig> {
    const content = await this.fs.readText(this.configFileUri);
    if (content === null) {
      return this.createDefaultConfig();
    }
    try {
      const parsed: unknown = JSON.parse(content);
      return this.sanitizeConfig(parsed);
    } catch (error) {
      if (error instanceof SyntaxError) {
        return this.createDefaultConfig();
      }
      throw error;
    }
  }

  private async writeConfig(config: PersistedMobileConfig): Promise<void> {
    await this.fs.ensureDir(this.rootDir);
    const suffix = bytesToHex(await this.crypto.randomBytes(4));
    const tmpUri = joinUri(this.rootDir, `${CONFIG_FILE_NAME}.tmp.${Date.now()}.${suffix}`);
    try {
      await this.fs.writeText(tmpUri, JSON.stringify(config, null, 2));
      await this.fs.moveFile(tmpUri, this.configFileUri);
    } catch (error) {
      await this.fs.deleteFile(tmpUri).catch(() => undefined);
      throw error;
    }
  }

  private async updateConfig(
    mutator: (config: PersistedMobileConfig) => boolean | void
  ): Promise<AppSettingsView> {
    return this.runExclusive(async () => {
      const config = await this.readConfig();
      const shouldWrite = mutator(config) !== false;
      if (shouldWrite) {
        await this.writeConfig(config);
      }
      return this.toSettingsView(config);
    });
  }

  private async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(task);
    // Keep queue alive even when an individual operation rejects.
    this.writeQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private toSettingsView(config: PersistedMobileConfig): AppSettingsView {
    const apiKeys = {} as Record<BYOKProviderKind, ApiKeyStatus>;
    for (const provider of VALID_PROVIDERS) {
      const entry = config.apiKeys[provider];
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
      workspaceName: basenameUri(config.workspacePath) || config.workspacePath,
      ageLevel: config.ageLevel,
      language: config.language,
      activeProvider: config.activeProvider,
      models: { ...config.models },
      apiKeys,
      pinEnabled: Boolean(config.pin?.salt && config.pin?.hash),
      safeStorageAvailable: true
    };
  }
}
