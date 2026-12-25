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

/**
 * Manages USB microscope and webcam enumeration, hot-plugging, resolution presets,
 * macOS camera permission requests, and clean stream lifecycle management.
 */
export function useCamera(): UseCameraResult {
  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [resolutionPreset, setResolutionPreset] = useState<CameraResolutionPreset>('1280x720');
  const [activeResolution, setActiveResolution] = useState<CameraResolution | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<CameraStatus>('initializing');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  const [streamNonce, setStreamNonce] = useState<number>(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const activeStreamRef = useRef<MediaStream | null>(null);
  const streamRequestIdRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);

  const clearActiveStream = useCallback(() => {
    stopMediaStream(activeStreamRef.current);
    activeStreamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStream(null);
    setActiveResolution(null);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function' ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      clearActiveStream();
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
        if (!mountedRef.current) return;
        if (!allowed) {
          clearActiveStream();
          setPermissionGranted(false);
          setStatus('permission-denied');
          setErrorMessage(
            'Camera permission was denied. Enable camera access for Max-Scope in System Settings and click Refresh.'
          );
          return;
        }
      }

      const allDevices = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) return;

      const videoInputs = allDevices
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label?.trim() || `Camera ${index + 1}`
        }));

      setDevices(videoInputs);

      if (videoInputs.length === 0) {
        clearActiveStream();
        setSelectedDeviceId('');
        setPermissionGranted(true);
        setStatus('no-camera');
        setErrorMessage('No camera detected. Plug in your USB microscope or webcam and click Refresh.');
        return;
      }

      setPermissionGranted(true);
      setSelectedDeviceId((prev) => {
        if (prev && videoInputs.some((d) => d.deviceId === prev)) {
          return prev;
        }
        return videoInputs[0].deviceId;
      });
      setStreamNonce((n) => n + 1);
    } catch (err) {
      if (!mountedRef.current) return;
      clearActiveStream();
      const mapped = mapCameraError(err);
      setStatus(mapped.status);
      setErrorMessage(mapped.message);
    }
  }, [clearActiveStream]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshDevices();

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const handleDeviceChange = () => {
      void refreshDevices();
    };

    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);

    return () => {
      mountedRef.current = false;
      streamRequestIdRef.current += 1;
      mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
      stopMediaStream(activeStreamRef.current);
      activeStreamRef.current = null;
    };
  }, [refreshDevices]);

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
    setSelectedDeviceId,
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
