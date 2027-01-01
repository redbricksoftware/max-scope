/**
 * Injectable storage, secret-store, and crypto adapters so mobile persistence
 * remains pure and unit-testable in Node/Vitest without loading native Expo modules.
 */

export interface FileSystemAdapter {
  readText(uri: string): Promise<string | null>;
  writeText(uri: string, content: string): Promise<void>;
  writeBytes(uri: string, bytes: Uint8Array): Promise<void>;
  readBytes(uri: string): Promise<Uint8Array | null>;
  deleteFile(uri: string): Promise<void>;
  moveFile(fromUri: string, toUri: string): Promise<void>;
  ensureDir(dirUri: string): Promise<void>;
  exists(uri: string): Promise<boolean>;
}

export interface SecureStoreAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

export interface CryptoAdapter {
  randomBytes(length: number): Promise<Uint8Array>;
  sha256Hex(input: string): Promise<string>;
  randomUuid(): string;
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;

    out += BASE64_CHARS[b0 >> 2];
    out += BASE64_CHARS[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += i + 1 < bytes.length ? BASE64_CHARS[((b1 & 0x0f) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[b2 & 0x3f] : '=';
  }
  return out;
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '').replace(/=+$/, '');
  if (clean.length % 4 === 1) {
    throw new Error('Invalid base64 input.');
  }
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let offset = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = i + 2 < clean.length ? BASE64_CHARS.indexOf(clean[i + 2]) : -1;
    const c3 = i + 3 < clean.length ? BASE64_CHARS.indexOf(clean[i + 3]) : -1;

    if (
      c0 < 0 ||
      c1 < 0 ||
      (i + 2 < clean.length && c2 < 0) ||
      (i + 3 < clean.length && c3 < 0)
    ) {
      throw new Error('Invalid base64 input.');
    }

    out[offset++] = (c0 << 2) | (c1 >> 4);
    if (c2 >= 0) {
      out[offset++] = ((c1 & 0x0f) << 4) | (c2 >> 2);
    }
    if (c3 >= 0) {
      out[offset++] = ((c2 & 0x03) << 6) | c3;
    }
  }

  return out.subarray(0, offset);
}

export function normalizeDirUri(dirUri: string): string {
  const trimmed = dirUri.trim();
  if (!trimmed) {
    throw new Error('Directory URI cannot be empty.');
  }
  // Preserve bare roots like "/" or "file:///".
  if (/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/\/|\/)$/.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/\/+$/, '');
}

export function joinUri(baseDir: string, ...segments: string[]): string {
  let result = normalizeDirUri(baseDir);
  for (const segment of segments) {
    const cleaned = segment.replace(/^\/+|\/+$/g, '');
    if (!cleaned) {
      continue;
    }
    result = result.endsWith('/') ? `${result}${cleaned}` : `${result}/${cleaned}`;
  }
  return result;
}

export function basenameUri(uri: string): string {
  const trimmed = uri.trim().replace(/\/+$/, '');
  const idx = trimmed.lastIndexOf('/');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

/**
 * Generates an RFC 4122 v4 UUID using Web Crypto when available, falling back
 * to a pure JS generator for constrained runtimes.
 */
export function generateUuid(): string {
  const cryptoObj = (
    globalThis as {
      crypto?: { randomUUID?: () => string; getRandomValues?: (arr: Uint8Array) => Uint8Array };
    }
  ).crypto;
  if (typeof cryptoObj?.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof cryptoObj?.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Creates a FileSystemAdapter backed by `expo-file-system`, loaded lazily on first use.
 */
export function createExpoFileSystemAdapter(
  loadModule?: () => Promise<typeof import('expo-file-system/legacy')>
): FileSystemAdapter {
  let modulePromise: Promise<typeof import('expo-file-system/legacy')> | null = null;
  const load = () => {
    if (loadModule) {
      return loadModule();
    }
    if (!modulePromise) {
      modulePromise = import('expo-file-system/legacy').catch((err) => {
        modulePromise = null;
        throw err;
      });
    }
    return modulePromise;
  };

  return {
    async readText(uri: string): Promise<string | null> {
      const FileSystem = await load();
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {
        return null;
      }
      return FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
    },
    async writeText(uri: string, content: string): Promise<void> {
      const FileSystem = await load();
      await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
    },
    async writeBytes(uri: string, bytes: Uint8Array): Promise<void> {
      const FileSystem = await load();
      await FileSystem.writeAsStringAsync(uri, bytesToBase64(bytes), {
        encoding: FileSystem.EncodingType.Base64
      });
    },
    async readBytes(uri: string): Promise<Uint8Array | null> {
      const FileSystem = await load();
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {
        return null;
      }
      const b64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64
      });
      return base64ToBytes(b64);
    },
    async deleteFile(uri: string): Promise<void> {
      const FileSystem = await load();
      await FileSystem.deleteAsync(uri, { idempotent: true });
    },
    async moveFile(fromUri: string, toUri: string): Promise<void> {
      if (fromUri === toUri) {
        return;
      }
      const FileSystem = await load();
      const targetInfo = await FileSystem.getInfoAsync(toUri);
      if (!targetInfo.exists) {
        await FileSystem.moveAsync({ from: fromUri, to: toUri });
        return;
      }

      // Android File.renameTo() fails when the destination exists; stage the
      // existing file aside so there is no delete-before-move crash window.
      const backupUri = `${toUri}.bak-${Date.now()}-${generateUuid()}`;
      await FileSystem.moveAsync({ from: toUri, to: backupUri });
      try {
        await FileSystem.moveAsync({ from: fromUri, to: toUri });
      } catch (error) {
        await FileSystem.moveAsync({ from: backupUri, to: toUri }).catch(() => undefined);
        throw error;
      }
      await FileSystem.deleteAsync(backupUri, { idempotent: true }).catch(() => undefined);
    },
    async ensureDir(dirUri: string): Promise<void> {
      const FileSystem = await load();
      await FileSystem.makeDirectoryAsync(dirUri, { intermediates: true });
    },
    async exists(uri: string): Promise<boolean> {
      const FileSystem = await load();
      const info = await FileSystem.getInfoAsync(uri);
      return info.exists;
    }
  };
}

/**
 * Creates a SecureStoreAdapter backed by `expo-secure-store`, loaded lazily on first use.
 */
export function createExpoSecureStoreAdapter(
  loadModule?: () => Promise<typeof import('expo-secure-store')>
): SecureStoreAdapter {
  let modulePromise: Promise<typeof import('expo-secure-store')> | null = null;
  const load = () => {
    if (loadModule) {
      return loadModule();
    }
    if (!modulePromise) {
      modulePromise = import('expo-secure-store').catch((err) => {
        modulePromise = null;
        throw err;
      });
    }
    return modulePromise;
  };

  return {
    async getItem(key: string): Promise<string | null> {
      const SecureStore = await load();
      return SecureStore.getItemAsync(key);
    },
    async setItem(key: string, value: string): Promise<void> {
      const SecureStore = await load();
      await SecureStore.setItemAsync(key, value);
    },
    async deleteItem(key: string): Promise<void> {
      const SecureStore = await load();
      await SecureStore.deleteItemAsync(key);
    }
  };
}

/**
 * Creates a CryptoAdapter backed by `expo-crypto`, loaded lazily on first use.
 */
export function createExpoCryptoAdapter(
  loadModule?: () => Promise<typeof import('expo-crypto')>
): CryptoAdapter {
  let modulePromise: Promise<typeof import('expo-crypto')> | null = null;
  const load = () => {
    if (loadModule) {
      return loadModule();
    }
    if (!modulePromise) {
      modulePromise = import('expo-crypto').catch((err) => {
        modulePromise = null;
        throw err;
      });
    }
    return modulePromise;
  };

  return {
    async randomBytes(length: number): Promise<Uint8Array> {
      const Crypto = await load();
      return Crypto.getRandomBytesAsync(length);
    },
    async sha256Hex(input: string): Promise<string> {
      const Crypto = await load();
      return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, input);
    },
    randomUuid(): string {
      return generateUuid();
    }
  };
}
