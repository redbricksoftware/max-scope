declare const require: ((moduleId: string) => unknown) | undefined;

export type CameraSourceKind =
  | 'builtin-back'
  | 'builtin-front'
  | 'usb-uvc'
  | 'photo-import';

export interface UsbMicroscopeDevice {
  id: string;
  name: string;
  source: CameraSourceKind;
  vendorId?: number;
  productId?: number;
  hasPermission?: boolean;
}

export interface EventSubscriptionLike {
  remove(): void;
}

export interface UsbMicroscopeNativeBridge {
  isUsbUvcSupported(): Promise<boolean>;
  listUsbDevices(): Promise<UsbMicroscopeDevice[]>;
  requestPermission(deviceId: string): Promise<boolean>;
  addDeviceChangeListener(
    listener: (devices: UsbMicroscopeDevice[]) => void
  ): EventSubscriptionLike;
}

export interface RawUsbMicroscopeModule {
  isUsbUvcSupported?: () => Promise<boolean> | boolean;
  listUsbDevices?: () => Promise<Array<Record<string, unknown>>>;
  requestPermission?: (deviceId: string) => Promise<boolean>;
  addListener?: (
    eventName: string,
    listener: (payload: { devices?: Array<Record<string, unknown>> }) => void
  ) => EventSubscriptionLike;
}

const DEVICES_CHANGED_EVENT = 'onDevicesChanged';
const NOOP_SUBSCRIPTION: EventSubscriptionLike = { remove: () => undefined };

function sanitizeDevice(raw: Record<string, unknown>): UsbMicroscopeDevice | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) {
    return null;
  }
  const name =
    typeof raw.name === 'string' && raw.name.trim().length > 0
      ? raw.name.trim()
      : 'USB Microscope';
  const device: UsbMicroscopeDevice = {
    id,
    name,
    source: 'usb-uvc'
  };
  if (typeof raw.vendorId === 'number' && Number.isFinite(raw.vendorId)) {
    device.vendorId = raw.vendorId;
  }
  if (typeof raw.productId === 'number' && Number.isFinite(raw.productId)) {
    device.productId = raw.productId;
  }
  if (typeof raw.hasPermission === 'boolean') {
    device.hasPermission = raw.hasPermission;
  }
  return device;
}

function sanitizeDevices(rawDevices: unknown): UsbMicroscopeDevice[] {
  if (!Array.isArray(rawDevices)) {
    return [];
  }
  const result: UsbMicroscopeDevice[] = [];
  for (const item of rawDevices) {
    if (item && typeof item === 'object') {
      const sanitized = sanitizeDevice(item as Record<string, unknown>);
      if (sanitized) {
        result.push(sanitized);
      }
    }
  }
  return result;
}

let cachedResolved = false;
let cachedNativeModule: RawUsbMicroscopeModule | null = null;

function resolveNativeModule(): RawUsbMicroscopeModule | null {
  if (cachedResolved) {
    return cachedNativeModule;
  }
  cachedResolved = true;
  try {
    if (typeof require !== 'function') {
      cachedNativeModule = null;
      return null;
    }
    const expoModulesCore = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    } | null;
    if (typeof expoModulesCore?.requireOptionalNativeModule !== 'function') {
      cachedNativeModule = null;
      return null;
    }
    const mod = expoModulesCore.requireOptionalNativeModule('UsbMicroscope');
    cachedNativeModule = mod && typeof mod === 'object' ? (mod as RawUsbMicroscopeModule) : null;
  } catch {
    cachedNativeModule = null;
  }
  return cachedNativeModule;
}

/**
 * Wraps a raw Expo native module (or null when unavailable) into the typed
 * `UsbMicroscopeNativeBridge` with payload sanitization and safe fallbacks.
 */
export function createUsbMicroscopeNative(
  rawModule?: RawUsbMicroscopeModule | null
): UsbMicroscopeNativeBridge {
  const getModule = () => (rawModule === undefined ? resolveNativeModule() : rawModule);

  return {
    async isUsbUvcSupported(): Promise<boolean> {
      const mod = getModule();
      if (!mod || typeof mod.isUsbUvcSupported !== 'function') {
        return false;
      }
      try {
        return Boolean(await mod.isUsbUvcSupported());
      } catch {
        return false;
      }
    },

    async listUsbDevices(): Promise<UsbMicroscopeDevice[]> {
      const mod = getModule();
      if (!mod || typeof mod.listUsbDevices !== 'function') {
        return [];
      }
      try {
        const raw = await mod.listUsbDevices();
        return sanitizeDevices(raw);
      } catch {
        return [];
      }
    },

    async requestPermission(deviceId: string): Promise<boolean> {
      const mod = getModule();
      if (!mod || typeof mod.requestPermission !== 'function' || !deviceId.trim()) {
        return false;
      }
      try {
        return Boolean(await mod.requestPermission(deviceId));
      } catch {
        return false;
      }
    },

    addDeviceChangeListener(
      listener: (devices: UsbMicroscopeDevice[]) => void
    ): EventSubscriptionLike {
      const mod = getModule();
      if (!mod || typeof mod.addListener !== 'function') {
        return NOOP_SUBSCRIPTION;
      }
      try {
        const sub = mod.addListener(DEVICES_CHANGED_EVENT, (payload) => {
          listener(sanitizeDevices(payload?.devices));
        });
        if (!sub || typeof sub.remove !== 'function') {
          return NOOP_SUBSCRIPTION;
        }
        return sub;
      } catch {
        return NOOP_SUBSCRIPTION;
      }
    }
  };
}

/**
 * Returns true when running inside a native build that linked `UsbMicroscope`.
 */
export function hasNativeUsbMicroscopeModule(): boolean {
  return resolveNativeModule() !== null;
}

/**
 * Default bridge instance that safely degrades to no-op fallbacks on web,
 * Expo Go, iPhone, and unit-test environments without native Expo bindings.
 */
export const UsbMicroscopeNative: UsbMicroscopeNativeBridge = createUsbMicroscopeNative();
