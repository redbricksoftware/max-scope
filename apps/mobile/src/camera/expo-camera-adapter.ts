import { UsbMicroscopeNative } from '../../modules/usb-microscope';
import {
  generateUuid,
  joinUri,
  normalizeDirUri,
  type FileSystemAdapter
} from '../storage/adapters';
import type {
  ActiveCameraSession,
  NativeCameraAdapter,
  PreferencesAdapter,
  UsbMicroscopeDevice
} from './source-manager';

const CAMERA_PREFS_FILE = 'camera-prefs.json';

/**
 * Bridges `expo-camera` permissions and the optional `UsbMicroscope` native
 * module into `CameraSourceManager`. Live preview rendering is handled by
 * `CameraView` inside `LiveScopeScreen`.
 */
export function createExpoCameraAdapter(
  loadCameraModule?: () => Promise<typeof import('expo-camera')>
): NativeCameraAdapter {
  let cameraModulePromise: Promise<typeof import('expo-camera')> | null = null;
  const loadCamera = () => {
    if (loadCameraModule) {
      return loadCameraModule();
    }
    if (!cameraModulePromise) {
      cameraModulePromise = import('expo-camera').catch((err) => {
        cameraModulePromise = null;
        throw err;
      });
    }
    return cameraModulePromise;
  };

  return {
    async listBuiltInCameras(): Promise<UsbMicroscopeDevice[]> {
      return [
        {
          id: 'builtin-back',
          name: 'Back Camera',
          source: 'builtin-back',
          hasPermission: true
        },
        {
          id: 'builtin-front',
          name: 'Front Camera',
          source: 'builtin-front',
          hasPermission: true
        }
      ];
    },

    isUsbUvcSupported(): Promise<boolean> {
      return UsbMicroscopeNative.isUsbUvcSupported();
    },

    listUsbDevices(): Promise<UsbMicroscopeDevice[]> {
      return UsbMicroscopeNative.listUsbDevices();
    },

    async requestCameraPermission(): Promise<boolean> {
      const { Camera } = await loadCamera();
      const result = await Camera.requestCameraPermissionsAsync();
      return Boolean(result.granted);
    },

    requestUsbPermission(deviceId: string): Promise<boolean> {
      return UsbMicroscopeNative.requestPermission(deviceId);
    },

    async startStream(device: UsbMicroscopeDevice): Promise<ActiveCameraSession> {
      return {
        sourceId: device.id,
        stop: () => undefined
      };
    },

    addUsbDeviceChangeListener(listener) {
      return UsbMicroscopeNative.addDeviceChangeListener(listener);
    }
  };
}

/**
 * File-backed key/value preference store persisted in `<rootDir>/camera-prefs.json`
 * so preferred camera selection survives app restarts without extra native deps.
 */
export function createFilePreferencesAdapter(
  fs: FileSystemAdapter,
  rootDir: string
): PreferencesAdapter {
  const normalizedRoot = normalizeDirUri(rootDir);
  const prefsUri = joinUri(normalizedRoot, CAMERA_PREFS_FILE);
  let queue: Promise<void> = Promise.resolve();

  const runExclusive = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  };

  const readAll = async (): Promise<Record<string, string>> => {
    const raw = await fs.readText(prefsUri);
    if (!raw) {
      return {};
    }
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string') {
            out[k] = v;
          }
        }
        return out;
      }
    } catch {
      return {};
    }
    return {};
  };

  const writeAll = async (data: Record<string, string>): Promise<void> => {
    await fs.ensureDir(normalizedRoot);
    const tempUri = `${prefsUri}.tmp-${Date.now()}-${generateUuid()}`;
    try {
      await fs.writeText(tempUri, JSON.stringify(data, null, 2));
      await fs.moveFile(tempUri, prefsUri);
    } catch (error) {
      await fs.deleteFile(tempUri).catch(() => undefined);
      throw error;
    }
  };

  return {
    getItem(key: string): Promise<string | null> {
      return runExclusive(async () => {
        const data = await readAll();
        return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
      });
    },
    setItem(key: string, value: string): Promise<void> {
      return runExclusive(async () => {
        const data = await readAll();
        data[key] = value;
        await writeAll(data);
      });
    },
    deleteItem(key: string): Promise<void> {
      return runExclusive(async () => {
        const data = await readAll();
        delete data[key];
        await writeAll(data);
      });
    }
  };
}
