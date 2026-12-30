import { t as translateKey, type SupportedLocale } from '@max-scope/core';
import type {
  CameraSourceKind,
  EventSubscriptionLike,
  UsbMicroscopeDevice
} from '../../modules/usb-microscope';

export type { CameraSourceKind, UsbMicroscopeDevice };

export type CameraSourceStatus =
  | 'idle'
  | 'initializing'
  | 'ready'
  | 'permission-denied'
  | 'no-camera'
  | 'error';

export interface PlatformInfo {
  platform: 'ios' | 'android' | 'web';
  isTablet: boolean;
  osVersion?: number;
}

export interface PreferencesAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem?(key: string): Promise<void>;
}

export interface ActiveCameraSession {
  sourceId: string;
  stop(): Promise<void> | void;
}

export interface NativeCameraAdapter {
  listBuiltInCameras(): Promise<UsbMicroscopeDevice[]>;
  isUsbUvcSupported(): Promise<boolean>;
  listUsbDevices(): Promise<UsbMicroscopeDevice[]>;
  requestCameraPermission(): Promise<boolean>;
  requestUsbPermission(deviceId: string): Promise<boolean>;
  startStream(device: UsbMicroscopeDevice): Promise<ActiveCameraSession>;
  addUsbDeviceChangeListener?(
    listener: (devices: UsbMicroscopeDevice[]) => void
  ): EventSubscriptionLike;
}

export interface CameraSourceState {
  sources: UsbMicroscopeDevice[];
  selectedSourceId: string | null;
  activeSource: UsbMicroscopeDevice | null;
  activeSession: ActiveCameraSession | null;
  status: CameraSourceStatus;
  usbSupported: boolean;
  guidanceMessage: string | null;
  errorMessage: string | null;
  hasCameraPermission: boolean | null;
}

export interface CameraSourceManagerOptions {
  adapter: NativeCameraAdapter;
  preferences: PreferencesAdapter;
  platform: PlatformInfo;
  locale?: SupportedLocale;
}

const PREF_KEYS = {
  sourceId: 'max-scope:preferred-camera-id',
  sourceLabel: 'max-scope:preferred-camera-label'
} as const;

const PHOTO_IMPORT_SOURCE_ID = 'photo-import';

function dedupeSources(list: UsbMicroscopeDevice[]): UsbMicroscopeDevice[] {
  const seen = new Set<string>();
  const out: UsbMicroscopeDevice[] = [];
  for (const item of list) {
    if (!item.id || seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    out.push({ ...item });
  }
  return out;
}

function formatErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return err.message;
  }
  return fallback;
}

/**
 * Unifies built-in cameras, photo library import, iPadOS 17+ `.external` UVC,
 * and Android `UsbManager` UVC discovery with persistence and clean stream teardown.
 */
export class CameraSourceManager {
  private readonly adapter: NativeCameraAdapter;
  private readonly preferences: PreferencesAdapter;
  private readonly platform: PlatformInfo;
  private readonly listeners = new Set<(state: CameraSourceState) => void>();

  private state: CameraSourceState;
  private activeSession: ActiveCameraSession | null = null;
  private preferredSourceId: string | null = null;
  private preferredSourceLabel: string | null = null;
  private preferencesLoaded = false;
  private refreshRequestId = 0;
  private streamRequestId = 0;
  private activatingSourceId: string | null = null;
  private usbSubscription: EventSubscriptionLike | null = null;
  private usbSupportChecked = false;
  private disposed = false;
  private locale: SupportedLocale;

  constructor(options: CameraSourceManagerOptions) {
    this.adapter = options.adapter;
    this.preferences = options.preferences;
    this.platform = options.platform;
    this.locale = options.locale ?? 'en';

    const initialGuidance = this.computePlatformGuidance(false);
    this.state = {
      sources: [this.createPhotoImportSource()],
      selectedSourceId: null,
      activeSource: null,
      activeSession: null,
      status: 'idle',
      usbSupported: false,
      guidanceMessage: initialGuidance,
      errorMessage: null,
      hasCameraPermission: null
    };

    if (typeof this.adapter.addUsbDeviceChangeListener === 'function') {
      this.usbSubscription = this.adapter.addUsbDeviceChangeListener(() => {
        if (this.disposed || !this.isPlatformUsbEligible()) {
          return;
        }
        void this.refreshSources().catch(() => undefined);
      });
    }
  }

  getState(): CameraSourceState {
    return {
      ...this.state,
      sources: this.state.sources.map((s) => ({ ...s })),
      activeSource: this.state.activeSource ? { ...this.state.activeSource } : null
    };
  }

  setLocale(locale: SupportedLocale): void {
    if (this.locale === locale) {
      return;
    }
    this.locale = locale;
    const guidanceMessage = this.computePlatformGuidance(this.state.usbSupported);
    const photoImportName = translateKey(this.locale, 'live.sourcePhotoImportName');
    const sources = this.state.sources.map((s) =>
      s.id === PHOTO_IMPORT_SOURCE_ID ? { ...s, name: photoImportName } : s
    );
    const activeSource =
      this.state.activeSource?.id === PHOTO_IMPORT_SOURCE_ID
        ? { ...this.state.activeSource, name: photoImportName }
        : this.state.activeSource;
    this.updateState({ guidanceMessage, sources, activeSource });
  }

  getPlatformGuidance(): string | null {
    return this.computePlatformGuidance(this.state.usbSupported);
  }

  private createPhotoImportSource(): UsbMicroscopeDevice {
    return {
      id: PHOTO_IMPORT_SOURCE_ID,
      name: translateKey(this.locale, 'live.sourcePhotoImportName'),
      source: 'photo-import',
      hasPermission: true
    };
  }

  subscribe(listener: (state: CameraSourceState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async refreshSources(): Promise<CameraSourceState> {
    if (this.disposed) {
      return this.getState();
    }

    const requestId = ++this.refreshRequestId;
    const isStale = () => this.disposed || requestId !== this.refreshRequestId;

    await this.loadPreferencesOnce();
    if (isStale()) {
      return this.getState();
    }

    const builtIn = await this.adapter.listBuiltInCameras();
    if (isStale()) {
      return this.getState();
    }

    let usbSupported = false;
    let usbDevices: UsbMicroscopeDevice[] = [];
    if (this.isPlatformUsbEligible()) {
      usbSupported = await this.adapter.isUsbUvcSupported();
      if (isStale()) {
        return this.getState();
      }
      this.usbSupportChecked = true;
      if (usbSupported) {
        usbDevices = await this.adapter.listUsbDevices();
        if (isStale()) {
          return this.getState();
        }
      }
    } else {
      this.usbSupportChecked = true;
    }

    const guidanceMessage = this.computePlatformGuidance(usbSupported);
    const hasPhotoImport = builtIn.some((s) => s.source === 'photo-import');
    const sources = dedupeSources([
      ...builtIn,
      ...usbDevices,
      ...(hasPhotoImport ? [] : [this.createPhotoImportSource()])
    ]);

    const target = this.pickPreferredOrDefaultSource(sources);
    this.updateState({
      sources,
      usbSupported,
      guidanceMessage
    });

    if (!target) {
      await this.stopActiveSession();
      if (isStale()) {
        return this.getState();
      }
      this.updateState({
        selectedSourceId: null,
        activeSource: null,
        activeSession: null,
        status: 'no-camera',
        errorMessage: translateKey(this.locale, 'live.sourceNoneAvailable')
      });
      return this.getState();
    }

    // Preserve active, in-flight, or permission-denied state for the same target so
    // device-change refreshes never preempt activation or loop permission prompts.
    const isSameTarget = this.state.activeSource?.id === target.id;
    const isSameTargetInFlight = this.activatingSourceId === target.id;
    const isSameTargetReady =
      isSameTarget &&
      this.state.status === 'ready' &&
      (target.source === 'photo-import' || this.activeSession?.sourceId === target.id);
    const isSameTargetHeld =
      isSameTarget &&
      (this.state.status === 'initializing' || this.state.status === 'permission-denied');
    if (isSameTargetReady || isSameTargetHeld || isSameTargetInFlight) {
      this.updateState({
        activeSource: { ...target },
        selectedSourceId: target.id
      });
      return this.getState();
    }

    // If only photo-import exists (no live cameras detected), stay in no-camera until user taps import.
    const hasLiveCamera = sources.some((s) => s.source !== 'photo-import');
    if (!hasLiveCamera && this.preferredSourceId !== target.id) {
      await this.stopActiveSession();
      if (isStale()) {
        return this.getState();
      }
      this.updateState({
        selectedSourceId: null,
        activeSource: null,
        activeSession: null,
        status: 'no-camera',
        errorMessage: translateKey(this.locale, 'live.sourceNoneDetected')
      });
      return this.getState();
    }

    // Activate chosen source without overwriting preferred source on temporary fallback.
    return this.activateSource(target, { persistPreference: false });
  }

  async selectSource(sourceId: string): Promise<CameraSourceState> {
    if (this.disposed) {
      return this.getState();
    }

    const target = this.state.sources.find((s) => s.id === sourceId);
    if (!target) {
      this.updateState({
        status: 'error',
        errorMessage: translateKey(this.locale, 'live.sourceUnavailable')
      });
      return this.getState();
    }

    if (
      this.state.status === 'ready' &&
      this.state.activeSource?.id === target.id &&
      (target.source === 'photo-import' || this.activeSession?.sourceId === target.id)
    ) {
      await this.persistPreference(target);
      return this.getState();
    }

    return this.activateSource(target, { persistPreference: true });
  }

  async requestUsbPermission(deviceId: string): Promise<boolean> {
    if (this.disposed || !this.isPlatformUsbEligible() || !this.state.usbSupported) {
      return false;
    }

    const granted = await this.adapter.requestUsbPermission(deviceId);
    if (this.disposed) {
      return false;
    }

    const updatedSources = this.state.sources.map((device) =>
      device.id === deviceId && device.source === 'usb-uvc'
        ? { ...device, hasPermission: granted }
        : device
    );
    const updatedActive =
      this.state.activeSource?.id === deviceId && this.state.activeSource.source === 'usb-uvc'
        ? { ...this.state.activeSource, hasPermission: granted }
        : this.state.activeSource;

    this.updateState({
      sources: updatedSources,
      activeSource: updatedActive
    });

    return granted;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.refreshRequestId += 1;
    this.streamRequestId += 1;
    this.usbSubscription?.remove();
    this.usbSubscription = null;
    this.state = { ...this.state, activeSession: null };
    void this.stopActiveSession().catch(() => undefined);
    this.listeners.clear();
  }

  private async activateSource(
    target: UsbMicroscopeDevice,
    options: { persistPreference: boolean }
  ): Promise<CameraSourceState> {
    const requestId = ++this.streamRequestId;
    const isStale = () => this.disposed || requestId !== this.streamRequestId;
    this.activatingSourceId = target.id;
    let activeTarget = target;

    try {
      await this.stopActiveSession();
      if (isStale()) {
        return this.getState();
      }

      if (options.persistPreference) {
        await this.persistPreference(activeTarget);
        if (isStale()) {
          return this.getState();
        }
      }

      if (activeTarget.source === 'photo-import') {
        this.updateState({
          selectedSourceId: activeTarget.id,
          activeSource: { ...activeTarget },
          activeSession: null,
          status: 'ready',
          errorMessage: null
        });
        return this.getState();
      }

      this.updateState({
        selectedSourceId: activeTarget.id,
        activeSource: { ...activeTarget },
        activeSession: null,
        status: 'initializing',
        errorMessage: null
      });

      if (
        activeTarget.source === 'usb-uvc' &&
        this.platform.platform === 'android' &&
        activeTarget.hasPermission === false
      ) {
        const granted = await this.requestUsbPermission(activeTarget.id);
        if (isStale()) {
          return this.getState();
        }
        if (!granted) {
          this.updateState({
            activeSession: null,
            status: 'permission-denied',
            errorMessage: translateKey(this.locale, 'live.usbPermDenied')
          });
          return this.getState();
        }
        activeTarget = { ...activeTarget, hasPermission: true };
      }

      const needsCameraPermission =
        activeTarget.source === 'builtin-back' ||
        activeTarget.source === 'builtin-front' ||
        (activeTarget.source === 'usb-uvc' && this.platform.platform === 'ios');

      if (needsCameraPermission) {
        const allowed = await this.adapter.requestCameraPermission();
        if (isStale()) {
          return this.getState();
        }
        if (!allowed) {
          this.updateState({
            hasCameraPermission: false,
            activeSession: null,
            status: 'permission-denied',
            errorMessage:
              this.platform.platform === 'android'
                ? translateKey(this.locale, 'live.camPermDeniedAndroid')
                : translateKey(this.locale, 'live.camPermDeniedIos')
          });
          return this.getState();
        }
        if (activeTarget.source === 'usb-uvc' && activeTarget.hasPermission === false) {
          activeTarget = { ...activeTarget, hasPermission: true };
          this.updateState({
            hasCameraPermission: true,
            sources: this.state.sources.map((device) =>
              device.id === activeTarget.id ? { ...device, hasPermission: true } : device
            ),
            activeSource: { ...activeTarget }
          });
        } else {
          this.updateState({ hasCameraPermission: true });
        }
      }

      try {
        const session = await this.adapter.startStream(activeTarget);
        if (isStale()) {
          await this.safeStop(session);
          return this.getState();
        }

        this.activeSession = session;
        this.updateState({
          selectedSourceId: activeTarget.id,
          activeSource: { ...activeTarget },
          activeSession: session,
          status: 'ready',
          errorMessage: null
        });
        return this.getState();
      } catch (err) {
        if (isStale()) {
          return this.getState();
        }
        this.updateState({
          activeSession: null,
          status: 'error',
          errorMessage: formatErrorMessage(
            err,
            translateKey(this.locale, 'live.streamStartError')
          )
        });
        return this.getState();
      }
    } finally {
      if (requestId === this.streamRequestId) {
        this.activatingSourceId = null;
      }
    }
  }

  private pickPreferredOrDefaultSource(
    sources: UsbMicroscopeDevice[]
  ): UsbMicroscopeDevice | null {
    if (sources.length === 0) {
      return null;
    }

    if (this.preferredSourceId) {
      const idMatch = sources.find((s) => s.id === this.preferredSourceId);
      if (idMatch) {
        if (idMatch.name !== this.preferredSourceLabel) {
          this.preferredSourceLabel = idMatch.name;
          void this.preferences.setItem(PREF_KEYS.sourceLabel, idMatch.name).catch(() => undefined);
        }
        return idMatch;
      }
    }

    if (this.preferredSourceLabel) {
      const labelMatch = sources.find((s) => s.name.trim() === this.preferredSourceLabel?.trim());
      if (labelMatch) {
        // Refresh stored ID when a USB device re-enumerates under a new ID.
        this.preferredSourceId = labelMatch.id;
        void this.preferences.setItem(PREF_KEYS.sourceId, labelMatch.id).catch(() => undefined);
        return labelMatch;
      }
    }

    const firstLive = sources.find((s) => s.source !== 'photo-import');
    return firstLive ?? sources[0];
  }

  private async loadPreferencesOnce(): Promise<void> {
    if (this.preferencesLoaded) {
      return;
    }
    this.preferencesLoaded = true;
    const [savedId, savedLabel] = await Promise.all([
      this.preferences.getItem(PREF_KEYS.sourceId),
      this.preferences.getItem(PREF_KEYS.sourceLabel)
    ]);
    this.preferredSourceId = savedId?.trim() || null;
    this.preferredSourceLabel = savedLabel?.trim() || null;
  }

  private async persistPreference(source: UsbMicroscopeDevice): Promise<void> {
    this.preferredSourceId = source.id;
    this.preferredSourceLabel = source.name;
    await Promise.all([
      this.preferences.setItem(PREF_KEYS.sourceId, source.id),
      this.preferences.setItem(PREF_KEYS.sourceLabel, source.name)
    ]);
  }

  private isPlatformUsbEligible(): boolean {
    if (this.platform.platform === 'ios') {
      if (!this.platform.isTablet) {
        return false;
      }
      if (this.platform.osVersion !== undefined && this.platform.osVersion < 17) {
        return false;
      }
      return true;
    }
    return this.platform.platform === 'android';
  }

  private computePlatformGuidance(usbSupported: boolean): string | null {
    if (this.platform.platform === 'ios') {
      if (!this.platform.isTablet) {
        return translateKey(this.locale, 'live.usbIphoneGuidance');
      }
      if (this.platform.osVersion !== undefined && this.platform.osVersion < 17) {
        return translateKey(this.locale, 'live.usbIpadLegacyGuidance');
      }
      return this.usbSupportChecked && !usbSupported
        ? translateKey(this.locale, 'live.usbIpadLegacyGuidance')
        : null;
    }
    if (this.platform.platform === 'android') {
      return this.usbSupportChecked && !usbSupported
        ? translateKey(this.locale, 'live.usbAndroidNoHostGuidance')
        : null;
    }
    return translateKey(this.locale, 'live.usbWebGuidance');
  }

  private async stopActiveSession(): Promise<void> {
    const previous = this.activeSession;
    this.activeSession = null;
    if (previous) {
      await this.safeStop(previous);
    }
  }

  private async safeStop(session: ActiveCameraSession): Promise<void> {
    try {
      await session.stop();
    } catch {
      // Ignore already-stopped session errors during cleanup.
    }
  }

  private updateState(patch: Partial<CameraSourceState>): void {
    this.state = {
      ...this.state,
      ...patch
    };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
