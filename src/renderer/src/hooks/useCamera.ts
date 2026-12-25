import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export type CameraResolutionPreset = '1920x1080' | '1280x720' | '640x480';

export type CameraStatus =
  | 'initializing'
  | 'ready'
  | 'no-camera'
  | 'permission-denied'
  | 'in-use'
  | 'error';

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export interface CameraResolution {
  width: number;
  height: number;
}

export interface UseCameraResult {
  devices: CameraDevice[];
  selectedDeviceId: string;
  setSelectedDeviceId: (deviceId: string) => void;
  resolutionPreset: CameraResolutionPreset;
  setResolutionPreset: (preset: CameraResolutionPreset) => void;
  activeResolution: CameraResolution | null;
  stream: MediaStream | null;
  status: CameraStatus;
  errorMessage: string | null;
  refreshDevices: () => Promise<void>;
  videoRef: RefObject<HTMLVideoElement>;
}

const PRESET_DIMENSIONS: Record<CameraResolutionPreset, CameraResolution> = {
  '1920x1080': { width: 1920, height: 1080 },
  '1280x720': { width: 1280, height: 720 },
  '640x480': { width: 640, height: 480 }
};

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors during cleanup.
    }
  }
}

function mapCameraError(err: unknown): { status: CameraStatus; message: string } {
  const name = err instanceof Error ? err.name : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return {
      status: 'permission-denied',
      message:
        'Camera permission was denied. Please allow Max-Scope to use your camera in System Settings and click Refresh.'
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return {
      status: 'in-use',
      message:
        'Camera is currently busy or disconnected. Close other video apps using this camera and click Refresh.'
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      status: 'no-camera',
      message: 'No camera detected. Plug in your USB microscope or webcam and click Refresh.'
    };
  }

  if (name === 'OverconstrainedError') {
    return {
      status: 'error',
      message:
        'The selected camera does not support this resolution preset or was disconnected. Try another preset or click Refresh.'
    };
  }

  const detail = err instanceof Error && err.message ? err.message : 'Unable to start camera.';
  return {
    status: 'error',
    message: detail
  };
}

function getResolutionFromStream(stream: MediaStream): CameraResolution | null {
  const track = stream.getVideoTracks()[0];
  if (!track || typeof track.getSettings !== 'function') {
    return null;
  }
  const settings = track.getSettings();
  if (
    typeof settings.width === 'number' &&
    typeof settings.height === 'number' &&
    settings.width > 0 &&
    settings.height > 0
  ) {
    return { width: settings.width, height: settings.height };
  }
  return null;
}

const STORAGE_KEYS = {
  deviceId: 'max-scope:camera-device-id',
  deviceLabel: 'max-scope:camera-device-label',
  resolution: 'max-scope:camera-resolution'
} as const;

const VALID_PRESETS = new Set<CameraResolutionPreset>(['1920x1080', '1280x720', '640x480']);

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const storage = window.localStorage;
      if (typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
        return storage;
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

function readStoredValue(key: string): string | null {
  try {
    return getSafeStorage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    getSafeStorage()?.setItem(key, value);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readStoredResolution(): CameraResolutionPreset {
  const saved = readStoredValue(STORAGE_KEYS.resolution);
  if (saved && VALID_PRESETS.has(saved as CameraResolutionPreset)) {
    return saved as CameraResolutionPreset;
  }
  return '1280x720';
}

/**
 * Manages USB microscope and webcam enumeration, hot-plugging, resolution presets,
 * macOS camera permission requests, and clean stream lifecycle management.
 */
export function useCamera(): UseCameraResult {
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(
    () => readStoredValue(STORAGE_KEYS.deviceId) ?? ''
  );
  const [resolutionPreset, setResolutionPresetState] =
    useState<CameraResolutionPreset>(readStoredResolution);
  const [activeResolution, setActiveResolution] = useState<CameraResolution | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>('initializing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  const [streamNonce, setStreamNonce] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const streamRequestIdRef = useRef<number>(0);
  const refreshRequestIdRef = useRef<number>(0);
  const devicesRef = useRef<CameraDevice[]>([]);
  const selectedDeviceIdRef = useRef<string>(readStoredValue(STORAGE_KEYS.deviceId) ?? '');
  const preferredDeviceLabelRef = useRef<string>(readStoredValue(STORAGE_KEYS.deviceLabel) ?? '');
  const mountedRef = useRef<boolean>(true);

  const selectDevice = useCallback((deviceId: string) => {
    selectedDeviceIdRef.current = deviceId;
    setSelectedDeviceId(deviceId);
    writeStoredValue(STORAGE_KEYS.deviceId, deviceId);
    const match = devicesRef.current.find((d) => d.deviceId === deviceId);
    if (match?.label) {
      preferredDeviceLabelRef.current = match.label;
      writeStoredValue(STORAGE_KEYS.deviceLabel, match.label);
    }
  }, []);

  const setResolutionPreset = useCallback((preset: CameraResolutionPreset) => {
    setResolutionPresetState(preset);
    writeStoredValue(STORAGE_KEYS.resolution, preset);
  }, []);

  const clearActiveStream = useCallback(() => {
    stopMediaStream(activeStreamRef.current);
    activeStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
    setActiveResolution(null);
  }, []);

  const invalidateAndClearStream = useCallback(() => {
    streamRequestIdRef.current += 1;
    clearActiveStream();
  }, [clearActiveStream]);

  const refreshDevicesInternal = useCallback(
    async (opts: { forceRestart?: boolean } = {}) => {
      const refreshId = ++refreshRequestIdRef.current;
      const isStale = () => !mountedRef.current || refreshId !== refreshRequestIdRef.current;

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.enumerateDevices !== 'function' ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        invalidateAndClearStream();
        selectedDeviceIdRef.current = '';
        setDevices([]);
        setSelectedDeviceId('');
        setPermissionGranted(false);
        setStatus('no-camera');
        setErrorMessage('Camera APIs are unavailable in this environment.');
        return;
      }

      try {
        if (typeof window !== 'undefined' && window.maxScope?.requestCameraPermission) {
          const allowed = await window.maxScope.requestCameraPermission();
          if (isStale()) return;
          if (!allowed) {
            invalidateAndClearStream();
            setPermissionGranted(false);
            setStatus('permission-denied');
            setErrorMessage(
              'Camera permission was denied. Enable camera access for Max-Scope in System Settings and click Refresh.'
            );
            return;
          }
        }

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        if (isStale()) return;

        const rawVideoInputs = allDevices.filter((device) => device.kind === 'videoinput');
        const videoInputs = rawVideoInputs.map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label?.trim() || `Camera ${index + 1}`
        }));

        devicesRef.current = videoInputs;
        setDevices(videoInputs);

        if (videoInputs.length === 0) {
          invalidateAndClearStream();
          selectedDeviceIdRef.current = '';
          setSelectedDeviceId('');
          setPermissionGranted(true);
          setStatus('no-camera');
          setErrorMessage('No camera detected. Plug in your USB microscope or webcam and click Refresh.');
          return;
        }

        const currentSelected = selectedDeviceIdRef.current;
        const preferredLabel = preferredDeviceLabelRef.current;
        const idMatch = currentSelected
          ? videoInputs.find((d) => d.deviceId === currentSelected)
          : undefined;
        const labelMatch =
          !idMatch && preferredLabel
            ? rawVideoInputs.find((d) => d.label?.trim() === preferredLabel)
            : undefined;
        const nextDeviceId = idMatch
          ? idMatch.deviceId
          : labelMatch
            ? labelMatch.deviceId
            : videoInputs[0].deviceId;
        const deviceChanged = nextDeviceId !== currentSelected;

        // Keep saved label fresh when we matched the user's preferred device,
        // without overwriting it when temporarily falling back to another camera.
        if (idMatch || labelMatch) {
          const matchedRaw = rawVideoInputs.find((d) => d.deviceId === nextDeviceId);
          const rawLabel = matchedRaw?.label?.trim();
          if (rawLabel) {
            preferredDeviceLabelRef.current = rawLabel;
            writeStoredValue(STORAGE_KEYS.deviceLabel, rawLabel);
          }
          if (labelMatch) {
            writeStoredValue(STORAGE_KEYS.deviceId, nextDeviceId);
          }
        }

        selectedDeviceIdRef.current = nextDeviceId;
        setPermissionGranted(true);
        setSelectedDeviceId(nextDeviceId);

        if (opts.forceRestart || (!deviceChanged && activeStreamRef.current === null)) {
          setStreamNonce((n) => n + 1);
        }
      } catch (err) {
        if (isStale()) return;
        invalidateAndClearStream();
        const mapped = mapCameraError(err);
        setStatus(mapped.status);
        setErrorMessage(mapped.message);
      }
    },
    [invalidateAndClearStream]
  );

  const refreshDevices = useCallback(async () => {
    await refreshDevicesInternal({ forceRestart: true });
  }, [refreshDevicesInternal]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshDevicesInternal({ forceRestart: false });

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const handleDeviceChange = () => {
      void refreshDevicesInternal({ forceRestart: false });
    };

    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      mountedRef.current = false;
      refreshRequestIdRef.current += 1;
      streamRequestIdRef.current += 1;
      mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopMediaStream(activeStreamRef.current);
      activeStreamRef.current = null;
    };
  }, [refreshDevicesInternal]);

  const hasDevices = devices.length > 0;

  useEffect(() => {
    if (!permissionGranted || !hasDevices) {
      return;
    }

    const requestId = ++streamRequestIdRef.current;
    let cancelled = false;

    const startStream = async () => {
      clearActiveStream();
      setStatus('initializing');
      setErrorMessage(null);

      const dims = PRESET_DIMENSIONS[resolutionPreset];
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: dims.width },
        height: { ideal: dims.height }
      };
      if (selectedDeviceId) {
        videoConstraints.deviceId = { exact: selectedDeviceId };
      }

      try {
        const nextStream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false
        });

        if (cancelled || !mountedRef.current || requestId !== streamRequestIdRef.current) {
          stopMediaStream(nextStream);
          return;
        }

        activeStreamRef.current = nextStream;
        setStream(nextStream);
        setActiveResolution(getResolutionFromStream(nextStream));
        setStatus('ready');
        setErrorMessage(null);

        // Refresh device labels if any were blank prior to stream permission.
        if (devices.some((d) => !d.label || d.label.startsWith('Camera '))) {
          try {
            const updated = await navigator.mediaDevices.enumerateDevices();
            if (mountedRef.current && requestId === streamRequestIdRef.current) {
              const videoInputs = updated
                .filter((d) => d.kind === 'videoinput')
                .map((d, index) => ({
                  deviceId: d.deviceId,
                  label: d.label?.trim() || `Camera ${index + 1}`
                }));
              if (videoInputs.length > 0) {
                setDevices(videoInputs);
              }
            }
          } catch {
            // Non-fatal: keep existing device labels.
          }
        }
      } catch (err) {
        if (cancelled || !mountedRef.current || requestId !== streamRequestIdRef.current) {
          return;
        }
        const mapped = mapCameraError(err);
        setStatus(mapped.status);
        setErrorMessage(mapped.message);
      }
    };

    void startStream();

    return () => {
      cancelled = true;
    };
    // `devices` intentionally omitted so label-only refreshes do not restart the active stream.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permissionGranted, hasDevices, selectedDeviceId, resolutionPreset, streamNonce, clearActiveStream]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;

    videoEl.srcObject = stream;
    if (!stream) return;

    const syncVideoResolution = () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        setActiveResolution({ width: videoEl.videoWidth, height: videoEl.videoHeight });
      }
    };

    videoEl.addEventListener('loadedmetadata', syncVideoResolution);
    videoEl.addEventListener('resize', syncVideoResolution);
    if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      syncVideoResolution();
    }

    return () => {
      videoEl.removeEventListener('loadedmetadata', syncVideoResolution);
      videoEl.removeEventListener('resize', syncVideoResolution);
    };
  }, [stream, status]);

  return {
    devices,
    selectedDeviceId,
    setSelectedDeviceId: selectDevice,
    resolutionPreset,
    setResolutionPreset,
    activeResolution,
    stream,
    status,
    errorMessage,
    refreshDevices,
    videoRef
  };
}
