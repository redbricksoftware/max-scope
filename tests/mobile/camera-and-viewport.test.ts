import { describe, expect, it, vi } from 'vitest';
import type { CameraViewportState } from '@max-scope/core';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  applyPanDelta,
  applyPinchZoom,
  clampViewport,
  computeNormalizedView,
  resetViewport,
  setNormalizedCenter
} from '../../apps/mobile/src/camera/viewport-math';
import {
  CameraSourceManager,
  type ActiveCameraSession,
  type NativeCameraAdapter,
  type PlatformInfo,
  type PreferencesAdapter,
  type UsbMicroscopeDevice
} from '../../apps/mobile/src/camera/source-manager';
import {
  UsbMicroscopeNative,
  createUsbMicroscopeNative,
  hasNativeUsbMicroscopeModule
} from '../../apps/mobile/modules/usb-microscope';

class InMemoryPreferences implements PreferencesAdapter {
  readonly values = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async deleteItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

interface MockSessionRecord {
  sourceId: string;
  stop: ReturnType<typeof vi.fn<() => Promise<void>>>;
  session: ActiveCameraSession;
}

function createFakeAdapter(options: {
  builtIn?: UsbMicroscopeDevice[];
  usbDevices?: UsbMicroscopeDevice[];
  usbSupported?: boolean;
  cameraPermission?: boolean;
  usbPermissionResult?: boolean | ((deviceId: string) => boolean);
  startStreamImpl?: (
    device: UsbMicroscopeDevice,
    record: MockSessionRecord
  ) => Promise<ActiveCameraSession>;
} = {}) {
  let builtIn = [...(options.builtIn ?? [])];
  let usbDevices = [...(options.usbDevices ?? [])];
  let usbSupported = options.usbSupported ?? true;
  let cameraPermission = options.cameraPermission ?? true;
  let usbChangeListener: ((devices: UsbMicroscopeDevice[]) => void) | null = null;
  const sessions: MockSessionRecord[] = [];

  const adapter: NativeCameraAdapter = {
    listBuiltInCameras: vi.fn(async () => [...builtIn]),
    isUsbUvcSupported: vi.fn(async () => usbSupported),
    listUsbDevices: vi.fn(async () => [...usbDevices]),
    requestCameraPermission: vi.fn(async () => cameraPermission),
    requestUsbPermission: vi.fn(async (deviceId: string) => {
      if (typeof options.usbPermissionResult === 'function') {
        return options.usbPermissionResult(deviceId);
      }
      return options.usbPermissionResult ?? true;
    }),
    startStream: vi.fn(async (device: UsbMicroscopeDevice) => {
      const stop = vi.fn(async () => undefined);
      const session: ActiveCameraSession = {
        sourceId: device.id,
        stop
      };
      const record: MockSessionRecord = { sourceId: device.id, stop, session };
      sessions.push(record);
      if (options.startStreamImpl) {
        return options.startStreamImpl(device, record);
      }
      return session;
    }),
    addUsbDeviceChangeListener: vi.fn((listener: (devices: UsbMicroscopeDevice[]) => void) => {
      usbChangeListener = listener;
      return {
        remove: vi.fn(() => {
          if (usbChangeListener === listener) {
            usbChangeListener = null;
          }
        })
      };
    })
  };

  return {
    adapter,
    sessions,
    setBuiltIn(next: UsbMicroscopeDevice[]) {
      builtIn = [...next];
    },
    setUsbDevices(next: UsbMicroscopeDevice[]) {
      usbDevices = [...next];
    },
    setUsbSupported(next: boolean) {
      usbSupported = next;
    },
    setCameraPermission(next: boolean) {
      cameraPermission = next;
    },
    emitUsbChange(next: UsbMicroscopeDevice[]) {
      usbDevices = [...next];
      usbChangeListener?.([...next]);
    },
    hasListener() {
      return usbChangeListener !== null;
    }
  };
}

const BUILT_IN_CAMERAS: UsbMicroscopeDevice[] = [
  { id: 'back-cam', name: 'Back Camera', source: 'builtin-back', hasPermission: true },
  { id: 'front-cam', name: 'Front Camera', source: 'builtin-front', hasPermission: true }
];

const USB_SCOPE: UsbMicroscopeDevice = {
  id: 'usb-001',
  name: 'Max-Scope USB Microscope',
  source: 'usb-uvc',
  vendorId: 0x1234,
  productId: 0x5678,
  hasPermission: true
};

describe('viewport-math', () => {
  it('resets to fresh default viewport values', () => {
    const first = resetViewport();
    expect(first).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
      centerX: 0.5,
      centerY: 0.5,
      crosshairVisible: true,
      setCenterMode: false
    });

    first.zoom = 4;
    first.centerX = 0.1;
    expect(resetViewport().zoom).toBe(1);
    expect(resetViewport().centerX).toBe(0.5);
  });

  it('clamps zoom to [1, 8], center to [0, 1], and resets pan at zoom 1', () => {
    expect(MIN_ZOOM).toBe(1);
    expect(MAX_ZOOM).toBe(8);

    const low: CameraViewportState = {
      zoom: 0.25,
      panX: 0.4,
      panY: -0.3,
      centerX: -0.5,
      centerY: 1.8,
      crosshairVisible: true,
      setCenterMode: false
    };
    expect(clampViewport(low)).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
      centerX: 0,
      centerY: 1,
      crosshairVisible: true,
      setCenterMode: false
    });

    const high = clampViewport({
      ...resetViewport(),
      zoom: 20,
      panX: 5,
      panY: -5
    });
    expect(high.zoom).toBe(8);
    // At zoom 8 centered at 0.5, viewW = 1/8 = 0.125, max pan offset = (1 - 0.125) / 2 = 0.4375.
    expect(high.panX).toBeCloseTo(0.4375, 6);
    expect(high.panY).toBeCloseTo(-0.4375, 6);

    const nonFinite = clampViewport({
      zoom: Number.NaN,
      panX: Number.POSITIVE_INFINITY,
      panY: Number.NEGATIVE_INFINITY,
      centerX: Number.NaN,
      centerY: Number.POSITIVE_INFINITY,
      crosshairVisible: false,
      setCenterMode: true
    });
    expect(nonFinite).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
      centerX: 0.5,
      centerY: 0.5,
      crosshairVisible: false,
      setCenterMode: true
    });
  });

  it('applies pinch zoom cleanly within [1, 8] and keeps focal point anchored', () => {
    const zoomed = applyPinchZoom(resetViewport(), 2.5);
    expect(zoomed.zoom).toBeCloseTo(2.5, 6);

    const capped = applyPinchZoom(zoomed, 10);
    expect(capped.zoom).toBe(8);

    const backToOne = applyPinchZoom(
      { ...resetViewport(), zoom: 3, panX: 0.2, panY: -0.1 },
      0.1
    );
    expect(backToOne.zoom).toBe(1);
    expect(backToOne.panX).toBe(0);
    expect(backToOne.panY).toBe(0);

    // Invalid pinch factors leave clamped state unchanged.
    expect(applyPinchZoom(zoomed, 0)).toEqual(zoomed);
    expect(applyPinchZoom(zoomed, Number.NaN)).toEqual(zoomed);

    // Focal-point zoom keeps the image coordinate under (fx, fy) stable.
    const start = { ...resetViewport(), zoom: 2 };
    const beforeView = computeNormalizedView(start);
    const fx = 0.8;
    const fy = 0.25;
    const anchorX = beforeView.u0 + fx / beforeView.zoom;
    const anchorY = beforeView.v0 + fy / beforeView.zoom;

    const after = applyPinchZoom(start, 2, fx, fy);
    const afterView = computeNormalizedView(after);
    expect(afterView.u0 + fx / afterView.zoom).toBeCloseTo(anchorX, 6);
    expect(afterView.v0 + fy / afterView.zoom).toBeCloseTo(anchorY, 6);
  });

  it('applies pan deltas within scaled bounds using viewport dimensions', () => {
    const atOne = applyPanDelta(resetViewport(), 120, -60, 400, 300);
    expect(atOne.panX).toBe(0);
    expect(atOne.panY).toBe(0);

    const zoomed = { ...resetViewport(), zoom: 2 };
    // Dragging right (+100px on 400px stage at 2x) shifts panX by +0.125 and decreases u0 by 0.125.
    const panned = applyPanDelta(zoomed, 100, -60, 400, 300);
    expect(panned.panX).toBeCloseTo(0.125, 6);
    expect(panned.panY).toBeCloseTo(-0.1, 6);
    expect(computeNormalizedView(panned).u0).toBeCloseTo(0.125, 6);

    const clampedEdge = applyPanDelta(zoomed, 5000, -5000, 400, 300);
    expect(clampedEdge.panX).toBeCloseTo(0.25, 6);
    expect(clampedEdge.panY).toBeCloseTo(-0.25, 6);

    const zeroDim = applyPanDelta(zoomed, 100, 100, 0, 0);
    expect(zeroDim).toEqual(zoomed);
  });

  it('normalizes crosshair center and keeps crop within [0, 1] bounds', () => {
    const updated = setNormalizedCenter(
      { ...resetViewport(), zoom: 4, panX: 0.2, panY: -0.2, setCenterMode: true },
      0.05,
      1.4
    );
    expect(updated.centerX).toBeCloseTo(0.05, 6);
    expect(updated.centerY).toBe(1);
    expect(updated.setCenterMode).toBe(false);

    const view = computeNormalizedView(updated);
    expect(view.u0).toBeGreaterThanOrEqual(0);
    expect(view.u0 + view.viewW).toBeLessThanOrEqual(1 + 1e-9);
    expect(view.v0).toBeGreaterThanOrEqual(0);
    expect(view.v0 + view.viewH).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('CameraSourceManager', () => {
  it('reports usbSupported: false with friendly guidance on iPhone even if adapter claims true', async () => {
    const { adapter } = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true
    });
    const prefs = new InMemoryPreferences();
    const iphone: PlatformInfo = { platform: 'ios', isTablet: false, osVersion: 18 };

    const manager = new CameraSourceManager({ adapter, preferences: prefs, platform: iphone });
    const state = await manager.refreshSources();

    expect(state.usbSupported).toBe(false);
    expect(adapter.listUsbDevices).not.toHaveBeenCalled();
    expect(state.sources.some((s) => s.source === 'usb-uvc')).toBe(false);
    expect(state.sources.some((s) => s.source === 'builtin-back')).toBe(true);
    expect(state.sources.some((s) => s.source === 'photo-import')).toBe(true);

    const guidance = manager.getPlatformGuidance();
    expect(guidance).toBeTruthy();
    expect(guidance!.toLowerCase()).toContain('built-in camera');
    expect(guidance!.toLowerCase()).toContain('import a photo');
    expect(await manager.requestUsbPermission(USB_SCOPE.id)).toBe(false);
    expect(adapter.requestUsbPermission).not.toHaveBeenCalled();
    manager.dispose();
  });

  it('reports usbSupported: false on iPadOS < 17 with upgrade guidance', async () => {
    const { adapter } = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true
    });
    const manager = new CameraSourceManager({
      adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'ios', isTablet: true, osVersion: 16 }
    });

    const state = await manager.refreshSources();
    expect(state.usbSupported).toBe(false);
    expect(state.guidanceMessage?.toLowerCase()).toContain('ipados 17');
    expect(state.guidanceMessage?.toLowerCase()).toContain('built-in camera');
    expect(state.guidanceMessage?.toLowerCase()).toContain('photo import');
    manager.dispose();
  });

  it('discovers USB UVC devices on iPadOS 17+ and Android and persists preferred source', async () => {
    const prefs = new InMemoryPreferences();
    const ipad: PlatformInfo = { platform: 'ios', isTablet: true, osVersion: 17 };
    const first = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true
    });

    const manager1 = new CameraSourceManager({
      adapter: first.adapter,
      preferences: prefs,
      platform: ipad
    });
    await manager1.refreshSources();
    const switched = await manager1.selectSource(USB_SCOPE.id);

    expect(switched.usbSupported).toBe(true);
    expect(switched.selectedSourceId).toBe(USB_SCOPE.id);
    expect(switched.status).toBe('ready');
    // Built-in stream started on refreshSources must be stopped when switching to USB UVC.
    expect(first.sessions[0].sourceId).toBe('back-cam');
    expect(first.sessions[0].stop).toHaveBeenCalledTimes(1);
    expect(first.sessions[1].sourceId).toBe(USB_SCOPE.id);
    manager1.dispose();

    // Re-instantiate manager with same preferences and verify exact ID persistence.
    const second = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true
    });
    const manager2 = new CameraSourceManager({
      adapter: second.adapter,
      preferences: prefs,
      platform: ipad
    });
    const restored = await manager2.refreshSources();
    expect(restored.selectedSourceId).toBe(USB_SCOPE.id);
    manager2.dispose();

    // Re-instantiate with renamed USB device ID (e.g., different USB port) and verify label fallback.
    const repluggedScope: UsbMicroscopeDevice = { ...USB_SCOPE, id: 'usb-port-2' };
    const third = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [repluggedScope],
      usbSupported: true
    });
    const manager3 = new CameraSourceManager({
      adapter: third.adapter,
      preferences: prefs,
      platform: ipad
    });
    const fallbackRestored = await manager3.refreshSources();
    expect(fallbackRestored.selectedSourceId).toBe('usb-port-2');
    manager3.dispose();
  });

  it('preserves preferred source across temporary unplug fallback and restores on replug', async () => {
    const prefs = new InMemoryPreferences();
    const fake = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true
    });
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: prefs,
      platform: { platform: 'android', isTablet: false }
    });

    await manager.refreshSources();
    await manager.selectSource(USB_SCOPE.id);

    // Unplug USB microscope via hot-plug event: falls back without forgetting preferred microscope.
    fake.emitUsbChange([]);
    await vi.waitFor(() => {
      expect(manager.getState().selectedSourceId).toBe('back-cam');
    });
    expect(fake.sessions.find((s) => s.sourceId === USB_SCOPE.id)?.stop).toHaveBeenCalledTimes(1);

    // Plug microscope back in: restores preferred USB source automatically.
    fake.emitUsbChange([USB_SCOPE]);
    await vi.waitFor(() => {
      expect(manager.getState().selectedSourceId).toBe(USB_SCOPE.id);
    });
    manager.dispose();
  });

  it('handles Android USB permission flow and denied permission cleanly', async () => {
    const needsPermissionScope: UsbMicroscopeDevice = { ...USB_SCOPE, hasPermission: false };
    const fakeDenied = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [needsPermissionScope],
      usbSupported: true,
      usbPermissionResult: false
    });
    const manager = new CameraSourceManager({
      adapter: fakeDenied.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'android', isTablet: false }
    });

    await manager.refreshSources();
    const deniedState = await manager.selectSource(USB_SCOPE.id);
    expect(fakeDenied.adapter.requestUsbPermission).toHaveBeenCalledWith(USB_SCOPE.id);
    expect(deniedState.status).toBe('permission-denied');
    expect(deniedState.activeSession).toBeNull();
    expect(deniedState.errorMessage?.toLowerCase()).toContain('usb');
    expect(fakeDenied.sessions[0].stop).toHaveBeenCalledTimes(1);

    // Explicit grant updates device hasPermission flag and starts USB stream cleanly.
    vi.mocked(fakeDenied.adapter.requestUsbPermission).mockResolvedValueOnce(true);
    const granted = await manager.requestUsbPermission(USB_SCOPE.id);
    expect(granted).toBe(true);
    const updatedDevice = manager.getState().sources.find((s) => s.id === USB_SCOPE.id);
    expect(updatedDevice?.hasPermission).toBe(true);

    const readyState = await manager.selectSource(USB_SCOPE.id);
    expect(readyState.status).toBe('ready');
    expect(readyState.activeSource?.id).toBe(USB_SCOPE.id);
    // Android USB UVC does not require built-in CAMERA permission check.
    expect(fakeDenied.adapter.requestCameraPermission).toHaveBeenCalledTimes(1);
    manager.dispose();
  });

  it('handles denied built-in camera permission and photo-import fallback cleanly', async () => {
    const fake = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [],
      usbSupported: false,
      cameraPermission: false
    });
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'ios', isTablet: false, osVersion: 18 }
    });

    const state = await manager.refreshSources();
    expect(state.status).toBe('permission-denied');
    expect(state.hasCameraPermission).toBe(false);
    expect(state.activeSession).toBeNull();
    expect(state.errorMessage?.toLowerCase()).toContain('permission');

    const imported = await manager.selectSource('photo-import');
    expect(imported.status).toBe('ready');
    expect(imported.activeSource?.source).toBe('photo-import');
    expect(imported.activeSession).toBeNull();
    manager.dispose();
  });

  it('tears down stale streams when switching quickly or disposing', async () => {
    let resolveSlow!: (session: ActiveCameraSession) => void;
    const slowStop = vi.fn(async () => undefined);
    const fake = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: true,
      startStreamImpl: (device, record) => {
        if (device.id === 'front-cam') {
          return new Promise<ActiveCameraSession>((resolve) => {
            resolveSlow = resolve;
          });
        }
        return Promise.resolve(record.session);
      }
    });
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'android', isTablet: true }
    });

    await manager.refreshSources();
    const slowPromise = manager.selectSource('front-cam');
    await vi.waitFor(() => {
      expect(typeof resolveSlow).toBe('function');
    });
    // Immediately switch to USB before front-cam finishes starting.
    await manager.selectSource(USB_SCOPE.id);

    resolveSlow({ sourceId: 'front-cam', stop: slowStop });
    await slowPromise;

    expect(slowStop).toHaveBeenCalledTimes(1);
    expect(manager.getState().activeSource?.id).toBe(USB_SCOPE.id);

    const listener = vi.fn();
    const unsubscribe = manager.subscribe(listener);
    manager.dispose();
    expect(fake.hasListener()).toBe(false);
    expect(fake.sessions.find((s) => s.sourceId === USB_SCOPE.id)?.stop).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('reports friendly guidance when Android device lacks USB host support', async () => {
    const fake = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [USB_SCOPE],
      usbSupported: false
    });
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'android', isTablet: false }
    });
    const state = await manager.refreshSources();
    expect(state.usbSupported).toBe(false);
    expect(state.guidanceMessage?.toLowerCase()).toContain('built-in camera');
    expect(state.guidanceMessage?.toLowerCase()).toContain('photo import');
    manager.dispose();
  });

  it('does not loop USB permission prompts or preempt in-flight activation on onDevicesChanged', async () => {
    const needsPermissionScope: UsbMicroscopeDevice = { ...USB_SCOPE, hasPermission: false };
    let resolvePermission!: (granted: boolean) => void;
    const fake = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [needsPermissionScope],
      usbSupported: true
    });
    vi.mocked(fake.adapter.requestUsbPermission).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolvePermission = resolve;
        })
    );

    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'android', isTablet: false }
    });

    await manager.refreshSources();
    const pendingSelect = manager.selectSource(USB_SCOPE.id);
    await vi.waitFor(() => {
      expect(typeof resolvePermission).toBe('function');
    });

    // Device-change event during in-flight activation must NOT preempt or cancel it.
    fake.emitUsbChange([needsPermissionScope]);
    await new Promise((resolve) => setTimeout(resolve, 10));

    resolvePermission(false);
    const deniedState = await pendingSelect;
    expect(deniedState.status).toBe('permission-denied');
    expect(fake.adapter.requestUsbPermission).toHaveBeenCalledTimes(1);

    // Subsequent onDevicesChanged after denial must NOT re-trigger requestUsbPermission().
    fake.emitUsbChange([needsPermissionScope]);
    fake.emitUsbChange([needsPermissionScope]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(manager.getState().status).toBe('permission-denied');
    expect(fake.adapter.requestUsbPermission).toHaveBeenCalledTimes(1);
    manager.dispose();
  });

  it('routes iPadOS 17+ USB .external permission solely through requestCameraPermission', async () => {
    const needsPermissionScope: UsbMicroscopeDevice = { ...USB_SCOPE, hasPermission: false };
    const fakeDenied = createFakeAdapter({
      builtIn: BUILT_IN_CAMERAS,
      usbDevices: [needsPermissionScope],
      usbSupported: true,
      cameraPermission: true
    });
    const ipad: PlatformInfo = { platform: 'ios', isTablet: true, osVersion: 17 };
    const manager = new CameraSourceManager({
      adapter: fakeDenied.adapter,
      preferences: new InMemoryPreferences(),
      platform: ipad
    });

    await manager.refreshSources();
    // Deny camera permission specifically when switching to the iPadOS .external microscope.
    fakeDenied.setCameraPermission(false);
    vi.mocked(fakeDenied.adapter.requestCameraPermission).mockClear();

    const deniedState = await manager.selectSource(USB_SCOPE.id);
    expect(fakeDenied.adapter.requestUsbPermission).not.toHaveBeenCalled();
    expect(fakeDenied.adapter.requestCameraPermission).toHaveBeenCalledTimes(1);
    expect(deniedState.status).toBe('permission-denied');
    expect(deniedState.hasCameraPermission).toBe(false);
    expect(deniedState.errorMessage).toContain('Settings → Camera');

    // Granting camera permission updates hasCameraPermission and USB device hasPermission to true.
    fakeDenied.setCameraPermission(true);
    vi.mocked(fakeDenied.adapter.requestCameraPermission).mockClear();

    const readyState = await manager.selectSource(USB_SCOPE.id);
    expect(fakeDenied.adapter.requestUsbPermission).not.toHaveBeenCalled();
    expect(fakeDenied.adapter.requestCameraPermission).toHaveBeenCalledTimes(1);
    expect(readyState.status).toBe('ready');
    expect(readyState.hasCameraPermission).toBe(true);
    expect(readyState.activeSource?.hasPermission).toBe(true);
    expect(readyState.sources.find((s) => s.id === USB_SCOPE.id)?.hasPermission).toBe(true);
    manager.dispose();
  });
});

describe('usb-microscope native bridge', () => {
  it('falls back gracefully when native Expo module is absent', async () => {
    expect(hasNativeUsbMicroscopeModule()).toBe(false);
    expect(await UsbMicroscopeNative.isUsbUvcSupported()).toBe(false);
    expect(await UsbMicroscopeNative.listUsbDevices()).toEqual([]);
    expect(await UsbMicroscopeNative.requestPermission('usb-1')).toBe(false);
    const sub = UsbMicroscopeNative.addDeviceChangeListener(() => undefined);
    expect(() => sub.remove()).not.toThrow();
  });

  it('sanitizes native device payloads and forwards events/removal', async () => {
    const removeSpy = vi.fn();
    let emitDevices: ((payload: { devices?: Array<Record<string, unknown>> }) => void) | undefined;
    const bridge = createUsbMicroscopeNative({
      isUsbUvcSupported: async () => true,
      listUsbDevices: async () => [
        {
          id: '/dev/bus/usb/001/002',
          name: 'AmScope USB',
          vendorId: 1234,
          productId: 5678,
          hasPermission: true
        },
        { id: '', name: 'Invalid' }
      ],
      requestPermission: async (id) => id === '/dev/bus/usb/001/002',
      addListener: (_eventName, listener) => {
        emitDevices = listener;
        return { remove: removeSpy };
      }
    });

    expect(await bridge.isUsbUvcSupported()).toBe(true);
    expect(await bridge.listUsbDevices()).toEqual([
      {
        id: '/dev/bus/usb/001/002',
        name: 'AmScope USB',
        source: 'usb-uvc',
        vendorId: 1234,
        productId: 5678,
        hasPermission: true
      }
    ]);
    expect(await bridge.requestPermission('/dev/bus/usb/001/002')).toBe(true);
    expect(await bridge.requestPermission('other')).toBe(false);

    const onChange = vi.fn();
    const sub = bridge.addDeviceChangeListener(onChange);
    expect(emitDevices).toBeDefined();
    emitDevices!({
      devices: [{ id: 'usb-9', name: 'Scope 9', hasPermission: false }]
    });
    expect(onChange).toHaveBeenCalledWith([
      {
        id: 'usb-9',
        name: 'Scope 9',
        source: 'usb-uvc',
        hasPermission: false
      }
    ]);
    sub.remove();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it('returns a no-op subscription when native addListener returns nullish', () => {
    const bridge = createUsbMicroscopeNative({
      isUsbUvcSupported: async () => true,
      listUsbDevices: async () => [],
      requestPermission: async () => true,
      addListener: () => undefined as unknown as { remove: () => void }
    });

    const sub = bridge.addDeviceChangeListener(() => undefined);
    expect(() => sub.remove()).not.toThrow();
  });

  it('clears activeSession on dispose and shows Android camera settings wording on denial', async () => {
    const fake = createFakeAdapter({
      builtIn: [
        { id: 'builtin-back', name: 'Back Camera', source: 'builtin-back', hasPermission: true }
      ],
      usbSupported: false,
      cameraPermission: false
    });
    const prefs = new InMemoryPreferences();
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: prefs,
      platform: {
        platform: 'android',
        isTablet: false,
        osVersion: 34
      }
    });

    const denied = await manager.refreshSources();
    expect(denied.status).toBe('permission-denied');
    expect(denied.errorMessage).toContain('App Info → Permissions → Camera');

    fake.setCameraPermission(true);
    const active = await manager.selectSource('builtin-back');
    expect(active.activeSession).not.toBeNull();

    manager.dispose();
    expect(manager.getState().activeSession).toBeNull();
  });

  it('writes preferences atomically via temp file + moveFile', async () => {
    const { createFilePreferencesAdapter } = await import(
      '../../apps/mobile/src/camera/expo-camera-adapter'
    );
    const files = new Map<string, string>();
    const ops: string[] = [];
    const fs = {
      async readText(uri: string) {
        return files.get(uri) ?? null;
      },
      async writeText(uri: string, content: string) {
        ops.push(`write:${uri}`);
        files.set(uri, content);
      },
      async writeBytes() {
        throw new Error('unused');
      },
      async readBytes() {
        return null;
      },
      async deleteFile(uri: string) {
        files.delete(uri);
      },
      async moveFile(fromUri: string, toUri: string) {
        ops.push(`move:${fromUri}->${toUri}`);
        const value = files.get(fromUri);
        if (value === undefined) {
          throw new Error(`missing:${fromUri}`);
        }
        files.set(toUri, value);
        files.delete(fromUri);
      },
      async ensureDir() {
        return undefined;
      },
      async exists(uri: string) {
        return files.has(uri);
      }
    };

    const prefs = createFilePreferencesAdapter(fs, 'file:///app/data');
    await prefs.setItem('camera.preferredSourceId', 'builtin-back');

    expect(await prefs.getItem('camera.preferredSourceId')).toBe('builtin-back');
    expect(ops[0]).toMatch(/^write:file:\/\/\/app\/data\/camera-prefs\.json\.tmp-/);
    expect(ops[1]).toMatch(
      /^move:file:\/\/\/app\/data\/camera-prefs\.json\.tmp-.*->file:\/\/\/app\/data\/camera-prefs\.json$/
    );
  });

  it('handles unknown source selection, startStream errors, web guidance, and no live cameras', async () => {
    const fake = createFakeAdapter({
      builtIn: [],
      usbSupported: false
    });
    const manager = new CameraSourceManager({
      adapter: fake.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'web', isTablet: false }
    });

    const noCam = await manager.refreshSources();
    expect(noCam.status).toBe('no-camera');
    expect(noCam.guidanceMessage).toContain('Direct USB UVC');

    const unknown = await manager.selectSource('does-not-exist');
    expect(unknown.status).toBe('error');
    expect(unknown.errorMessage).toContain('no longer available');
    manager.dispose();

    const failingAdapter = createFakeAdapter({
      builtIn: [
        { id: 'builtin-back', name: 'Back Camera', source: 'builtin-back', hasPermission: true }
      ],
      usbSupported: false
    });
    failingAdapter.adapter.startStream = async () => {
      throw new Error('Hardware busy');
    };
    const failingManager = new CameraSourceManager({
      adapter: failingAdapter.adapter,
      preferences: new InMemoryPreferences(),
      platform: { platform: 'android', isTablet: false, osVersion: 34 }
    });
    const failed = await failingManager.refreshSources();
    expect(failed.status).toBe('error');
    expect(failed.errorMessage).toBe('Hardware busy');
    failingManager.dispose();
  });
});
