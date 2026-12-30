import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import {
  computeViewportCrop,
  computeScaledDimensions,
  captureVideoFrame,
  captureVideoThumbnail
} from '@renderer/lib/image-capture';
import { useCamera } from '@renderer/hooks/useCamera';

describe('computeViewportCrop', () => {
  it('returns the full frame when zoom is 1 or less', () => {
    expect(
      computeViewportCrop({
        videoWidth: 1920,
        videoHeight: 1080,
        zoom: 1,
        panX: 0.2,
        panY: -0.2,
        centerX: 0.8,
        centerY: 0.2
      })
    ).toEqual({ sx: 0, sy: 0, sw: 1920, sh: 1080 });

    expect(
      computeViewportCrop({
        videoWidth: 1920,
        videoHeight: 1080,
        zoom: 0.5,
        panX: 0,
        panY: 0,
        centerX: 0.5,
        centerY: 0.5
      })
    ).toEqual({ sx: 0, sy: 0, sw: 1920, sh: 1080 });
  });

  it('computes centered crop when zoom = 2, center = (0.5, 0.5), pan = (0, 0)', () => {
    expect(
      computeViewportCrop({
        videoWidth: 1920,
        videoHeight: 1080,
        zoom: 2,
        panX: 0,
        panY: 0,
        centerX: 0.5,
        centerY: 0.5
      })
    ).toEqual({ sx: 480, sy: 270, sw: 960, sh: 540 });
  });

  it('clamps crop strictly inside frame bounds for edge Set Center (0.95, 0.05) at 500% zoom with extreme pan', () => {
    const scenarios = [
      { panX: 0, panY: 0 },
      { panX: 10, panY: -10 },
      { panX: -10, panY: 10 },
      { panX: 9999, panY: -9999 }
    ];

    for (const { panX, panY } of scenarios) {
      const rect = computeViewportCrop({
        videoWidth: 1920,
        videoHeight: 1080,
        zoom: 5,
        panX,
        panY,
        centerX: 0.95,
        centerY: 0.05
      });

      expect(Number.isNaN(rect.sx)).toBe(false);
      expect(Number.isNaN(rect.sy)).toBe(false);
      expect(Number.isNaN(rect.sw)).toBe(false);
      expect(Number.isNaN(rect.sh)).toBe(false);
      expect(rect.sx).toBeGreaterThanOrEqual(0);
      expect(rect.sy).toBeGreaterThanOrEqual(0);
      expect(rect.sw).toBeGreaterThan(0);
      expect(rect.sh).toBeGreaterThan(0);
      expect(rect.sx + rect.sw).toBeLessThanOrEqual(1920);
      expect(rect.sy + rect.sh).toBeLessThanOrEqual(1080);
    }
  });

  it('guards against zero/invalid video dimensions and NaN inputs without returning NaN', () => {
    const zeroRect = computeViewportCrop({
      videoWidth: 0,
      videoHeight: 0,
      zoom: 3,
      panX: 0,
      panY: 0,
      centerX: 0.5,
      centerY: 0.5
    });
    expect(zeroRect).toEqual({ sx: 0, sy: 0, sw: 0, sh: 0 });

    const nanRect = computeViewportCrop({
      videoWidth: 1280,
      videoHeight: 720,
      zoom: Number.NaN,
      panX: Number.NaN,
      panY: Number.POSITIVE_INFINITY,
      centerX: Number.NaN,
      centerY: -5
    });
    expect(Object.values(nanRect).every(Number.isFinite)).toBe(true);
    expect(nanRect).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 });
  });
});

describe('computeScaledDimensions', () => {
  it('scales down proportionally to maxEdge', () => {
    expect(computeScaledDimensions(1920, 1080, 1280)).toEqual({ width: 1280, height: 720 });
    expect(computeScaledDimensions(1080, 1920, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it('never upscales images smaller than maxEdge', () => {
    expect(computeScaledDimensions(800, 600, 1280)).toEqual({ width: 800, height: 600 });
  });

  it('handles invalid/zero dimensions safely', () => {
    expect(computeScaledDimensions(0, 0, 1280)).toEqual({ width: 0, height: 0 });
    expect(computeScaledDimensions(Number.NaN, 100, 1280)).toEqual({ width: 0, height: 0 });
  });
});

describe('captureVideoFrame & captureVideoThumbnail', () => {
  const originalCreateElement = document.createElement.bind(document);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockCanvasCapture(jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02])) {
    const drawImage = vi.fn();
    const toBlob = vi.fn((cb: (blob: Blob | null) => void) => {
      const fakeBlob = {
        arrayBuffer: async () => jpegBytes.buffer.slice(0)
      } as unknown as Blob;
      cb(fakeBlob);
    });

    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage })),
      toBlob
    } as unknown as HTMLCanvasElement;

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') {
        return fakeCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    return { fakeCanvas, drawImage, toBlob };
  }

  it('captures full-resolution frame at default quality 0.92', async () => {
    const { fakeCanvas, drawImage, toBlob } = mockCanvasCapture();
    const fakeVideo = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;

    const result = await captureVideoFrame(fakeVideo);

    expect(fakeCanvas.width).toBe(1920);
    expect(fakeCanvas.height).toBe(1080);
    expect(drawImage).toHaveBeenCalledWith(fakeVideo, 0, 0, 1920, 1080, 0, 0, 1920, 1080);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.92);
    expect(result.width).toBe(1920);
    expect(result.height).toBe(1080);
    expect(result.bytes).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]));
    expect(result.base64).toBe(btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02)));
  });

  it('crops and downscales AI copy cleanly with quality 0.85', async () => {
    const { fakeCanvas, drawImage, toBlob } = mockCanvasCapture();
    const fakeVideo = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;

    const result = await captureVideoFrame(fakeVideo, {
      crop: { sx: 480, sy: 270, sw: 960, sh: 540 },
      maxEdge: 640,
      quality: 0.85
    });

    expect(fakeCanvas.width).toBe(640);
    expect(fakeCanvas.height).toBe(360);
    expect(drawImage).toHaveBeenCalledWith(fakeVideo, 480, 270, 960, 540, 0, 0, 640, 360);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.85);
    expect(result.width).toBe(640);
    expect(result.height).toBe(360);
  });

  it('captures a 480px max-edge thumbnail via captureVideoThumbnail', async () => {
    const { fakeCanvas } = mockCanvasCapture();
    const fakeVideo = { videoWidth: 1920, videoHeight: 1080 } as HTMLVideoElement;

    const thumb = await captureVideoThumbnail(fakeVideo);

    expect(fakeCanvas.width).toBe(480);
    expect(fakeCanvas.height).toBe(270);
    expect(thumb.width).toBe(480);
    expect(thumb.height).toBe(270);
  });

  it('throws a descriptive error when video has zero dimensions', async () => {
    const fakeVideo = { videoWidth: 0, videoHeight: 0 } as HTMLVideoElement;
    await expect(captureVideoFrame(fakeVideo)).rejects.toThrow(/not ready/i);
  });

  it('falls back to toDataURL if toBlob returns null', async () => {
    const sampleBytes = new Uint8Array([1, 2, 3, 4]);
    const sampleBase64 = btoa(String.fromCharCode(...sampleBytes));
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({ drawImage: vi.fn() })),
      toBlob: vi.fn((cb: (blob: Blob | null) => void) => cb(null)),
      toDataURL: vi.fn(() => `data:image/jpeg;base64,${sampleBase64}`)
    } as unknown as HTMLCanvasElement;

    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') return fakeCanvas;
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const fakeVideo = { videoWidth: 640, videoHeight: 480 } as HTMLVideoElement;
    const result = await captureVideoFrame(fakeVideo);
    expect(result.base64).toBe(sampleBase64);
    expect(result.bytes).toEqual(sampleBytes);
  });
});

describe('useCamera', () => {
  type DeviceChangeListener = () => void;
  let deviceChangeListeners: DeviceChangeListener[];
  let mockDevices: MediaDeviceInfo[];
  let getUserMediaMock: ReturnType<typeof vi.fn>;
  let enumerateDevicesMock: ReturnType<typeof vi.fn>;
  let requestCameraPermissionMock: Mock<() => Promise<boolean>>;

  function createMockStream(width = 1280, height = 720) {
    const stop = vi.fn();
    const track = {
      stop,
      getSettings: () => ({ width, height })
    } as unknown as MediaStreamTrack;
    const stream = {
      getTracks: () => [track],
      getVideoTracks: () => [track]
    } as unknown as MediaStream;
    return { stream, stop };
  }

  beforeEach(() => {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      }
    };
    Object.defineProperty(window, 'localStorage', {
      value: memoryStorage,
      writable: true,
      configurable: true
    });
    deviceChangeListeners = [];
    mockDevices = [
      { deviceId: 'mic-1', kind: 'audioinput', label: 'Mic' } as MediaDeviceInfo,
      { deviceId: 'cam-1', kind: 'videoinput', label: 'USB Microscope' } as MediaDeviceInfo,
      { deviceId: 'cam-2', kind: 'videoinput', label: 'FaceTime HD' } as MediaDeviceInfo
    ];

    const defaultMock = createMockStream(1280, 720);
    getUserMediaMock = vi.fn().mockResolvedValue(defaultMock.stream);
    enumerateDevicesMock = vi.fn().mockImplementation(async () => mockDevices);
    requestCameraPermissionMock = vi.fn().mockResolvedValue(true);

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: enumerateDevicesMock,
        getUserMedia: getUserMediaMock,
        addEventListener: vi.fn((event: string, listener: DeviceChangeListener) => {
          if (event === 'devicechange') deviceChangeListeners.push(listener);
        }),
        removeEventListener: vi.fn((event: string, listener: DeviceChangeListener) => {
          if (event === 'devicechange') {
            deviceChangeListeners = deviceChangeListeners.filter((l) => l !== listener);
          }
        })
      }
    });

    (window as unknown as { maxScope?: { requestCameraPermission: () => Promise<boolean> } }).maxScope =
      {
        requestCameraPermission: requestCameraPermissionMock
      };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { maxScope?: unknown }).maxScope;
  });

  it('requests permission, enumerates videoinput devices, starts stream, and stops tracks on unmount', async () => {
    const first = createMockStream(1280, 720);
    getUserMediaMock.mockResolvedValueOnce(first.stream);

    const { result, unmount } = renderHook(() => useCamera());

    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });

    expect(requestCameraPermissionMock).toHaveBeenCalledTimes(1);
    expect(result.current.devices).toEqual([
      { deviceId: 'cam-1', label: 'USB Microscope' },
      { deviceId: 'cam-2', label: 'FaceTime HD' }
    ]);
    expect(result.current.selectedDeviceId).toBe('cam-1');
    expect(result.current.activeResolution).toEqual({ width: 1280, height: 720 });
    expect(getUserMediaMock).toHaveBeenCalledWith({
      video: {
        deviceId: { exact: 'cam-1' },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    unmount();
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(deviceChangeListeners).toHaveLength(0);
  });

  it('stops previous tracks when switching resolution preset or camera', async () => {
    const first = createMockStream(1280, 720);
    const second = createMockStream(1920, 1080);
    getUserMediaMock.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);

    const { result } = renderHook(() => useCamera());

    await waitFor(() => expect(result.current.status).toBe('ready'));

    await act(async () => {
      result.current.setResolutionPreset('1920x1080');
    });

    await waitFor(() => {
      expect(result.current.activeResolution).toEqual({ width: 1920, height: 1080 });
    });

    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(getUserMediaMock).toHaveBeenLastCalledWith({
      video: {
        deviceId: { exact: 'cam-1' },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      },
      audio: false
    });
  });

  it('refreshes devices on devicechange event and handles no-camera', async () => {
    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    mockDevices = [];
    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });

    await waitFor(() => {
      expect(result.current.status).toBe('no-camera');
    });
    expect(result.current.devices).toEqual([]);
    expect(result.current.errorMessage).toMatch(/no camera/i);
  });

  it('maps NotAllowedError and NotReadableError to permission-denied and in-use statuses', async () => {
    const deniedErr = new Error('Permission denied');
    deniedErr.name = 'NotAllowedError';
    getUserMediaMock.mockRejectedValueOnce(deniedErr);

    const { result, rerender } = renderHook(() => useCamera());
    await waitFor(() => expect(result.current.status).toBe('permission-denied'));
    expect(result.current.errorMessage).toBeTruthy();

    const inUseErr = new Error('Device in use');
    inUseErr.name = 'NotReadableError';
    getUserMediaMock.mockRejectedValueOnce(inUseErr);

    await act(async () => {
      result.current.setSelectedDeviceId('cam-2');
    });
    rerender();

    await waitFor(() => expect(result.current.status).toBe('in-use'));
    expect(result.current.errorMessage).toBeTruthy();
  });

  it('reports permission-denied if macOS requestCameraPermission returns false', async () => {
    requestCameraPermissionMock.mockResolvedValueOnce(false);

    const { result } = renderHook(() => useCamera());

    await waitFor(() => expect(result.current.status).toBe('permission-denied'));
    expect(getUserMediaMock).not.toHaveBeenCalled();
  });

  it('does not stop active tracks or restart getUserMedia on devicechange when selected camera remains present', async () => {
    const initial = createMockStream(1280, 720);
    getUserMediaMock.mockResolvedValueOnce(initial.stream);

    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(getUserMediaMock).toHaveBeenCalledTimes(1);

    // An unrelated device (or secondary camera) is added while cam-1 stays connected.
    mockDevices = [
      ...mockDevices,
      { deviceId: 'cam-3', kind: 'videoinput', label: 'Document Camera' } as MediaDeviceInfo
    ];

    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });

    await waitFor(() => expect(result.current.devices).toHaveLength(3));
    expect(initial.stop).not.toHaveBeenCalled();
    expect(getUserMediaMock).toHaveBeenCalledTimes(1);
    expect(result.current.stream).toBe(initial.stream);
    expect(result.current.status).toBe('ready');
  });

  it('restarts stream cleanly when manual refreshDevices() is called', async () => {
    const first = createMockStream(1280, 720);
    const second = createMockStream(1280, 720);
    getUserMediaMock.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream);

    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    await act(async () => {
      await result.current.refreshDevices();
    });

    await waitFor(() => expect(result.current.stream).toBe(second.stream));
    expect(first.stop).toHaveBeenCalledTimes(1);
    expect(getUserMediaMock).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('ready');
  });

  it('invalidates in-flight startStream when refreshDevices transitions to no-camera', async () => {
    let resolveSlowStream!: (stream: MediaStream) => void;
    const slowMock = createMockStream(1280, 720);
    getUserMediaMock.mockImplementationOnce(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveSlowStream = resolve;
        })
    );

    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(getUserMediaMock).toHaveBeenCalledTimes(1));

    // Camera is unplugged while getUserMedia is still pending.
    mockDevices = [];
    await act(async () => {
      deviceChangeListeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(result.current.status).toBe('no-camera'));

    // Stale getUserMedia resolves after no-camera transition: must be stopped immediately.
    await act(async () => {
      resolveSlowStream(slowMock.stream);
    });

    expect(slowMock.stop).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('no-camera');
    expect(result.current.stream).toBeNull();
  });

  it('invalidates in-flight startStream when refreshDevices hits permission-denied or error', async () => {
    let resolveSlowStream!: (stream: MediaStream) => void;
    const slowMock = createMockStream(1280, 720);
    getUserMediaMock.mockImplementationOnce(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveSlowStream = resolve;
        })
    );

    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(getUserMediaMock).toHaveBeenCalledTimes(1));

    // Permission is revoked while getUserMedia is still pending (devices stays non-empty).
    requestCameraPermissionMock.mockResolvedValueOnce(false);
    await act(async () => {
      await result.current.refreshDevices();
    });
    await waitFor(() => expect(result.current.status).toBe('permission-denied'));

    // Stale getUserMedia resolves after permission-denied: must be stopped and must not overwrite status.
    await act(async () => {
      resolveSlowStream(slowMock.stream);
    });

    expect(slowMock.stop).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('permission-denied');
    expect(result.current.stream).toBeNull();
  });

  it('discards stale refreshDevices completions when a newer refresh supersedes it', async () => {
    let resolveFirstEnum!: (devices: MediaDeviceInfo[]) => void;
    const firstStream = createMockStream(1280, 720);
    getUserMediaMock.mockResolvedValueOnce(firstStream.stream);

    enumerateDevicesMock
      .mockImplementationOnce(
        () =>
          new Promise<MediaDeviceInfo[]>((resolve) => {
            resolveFirstEnum = resolve;
          })
      )
      .mockResolvedValueOnce([
        { deviceId: 'cam-new', kind: 'videoinput', label: 'New USB Scope' } as MediaDeviceInfo
      ]);

    const { result } = renderHook(() => useCamera());
    await waitFor(() => expect(enumerateDevicesMock).toHaveBeenCalledTimes(1));

    // Trigger a second refresh while the first enumerateDevices is still pending.
    await act(async () => {
      await result.current.refreshDevices();
    });
    await waitFor(() => expect(result.current.selectedDeviceId).toBe('cam-new'));

    // Now the stale first enumerateDevices resolves with old device list; must be ignored.
    await act(async () => {
      resolveFirstEnum([
        { deviceId: 'cam-old', kind: 'videoinput', label: 'Old Scope' } as MediaDeviceInfo
      ]);
    });

    expect(result.current.selectedDeviceId).toBe('cam-new');
    expect(result.current.devices).toEqual([{ deviceId: 'cam-new', label: 'New USB Scope' }]);
  });

  it('persists selected camera and resolution across unmount/remount (tab switches)', async () => {
    const stream = createMockStream(1920, 1080);
    getUserMediaMock.mockResolvedValue(stream.stream);

    const first = renderHook(() => useCamera());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));

    act(() => {
      first.result.current.setSelectedDeviceId('cam-2');
      first.result.current.setResolutionPreset('1920x1080');
    });
    await waitFor(() => expect(first.result.current.selectedDeviceId).toBe('cam-2'));
    first.unmount();

    const second = renderHook(() => useCamera());
    await waitFor(() => expect(second.result.current.status).toBe('ready'));

    expect(second.result.current.selectedDeviceId).toBe('cam-2');
    expect(second.result.current.resolutionPreset).toBe('1920x1080');
  });

  it('restores preferred camera by label when deviceId rotates and preserves preference across unplug', async () => {
    const stream = createMockStream(1280, 720);
    getUserMediaMock.mockResolvedValue(stream.stream);

    mockDevices = [
      { deviceId: 'builtin-1', kind: 'videoinput', label: 'FaceTime HD' } as MediaDeviceInfo,
      { deviceId: 'scope-old', kind: 'videoinput', label: 'USB Microscope' } as MediaDeviceInfo
    ];

    const first = renderHook(() => useCamera());
    await waitFor(() => expect(first.result.current.status).toBe('ready'));
    act(() => {
      first.result.current.setSelectedDeviceId('scope-old');
    });
    first.unmount();

    // Temporarily unplugged: falls back to FaceTime HD without overwriting preference
    mockDevices = [
      { deviceId: 'builtin-1', kind: 'videoinput', label: 'FaceTime HD' } as MediaDeviceInfo
    ];
    const unplugged = renderHook(() => useCamera());
    await waitFor(() => expect(unplugged.result.current.status).toBe('ready'));
    expect(unplugged.result.current.selectedDeviceId).toBe('builtin-1');
    unplugged.unmount();

    // Re-plugged with a rotated deviceId: matches by label and restores USB Microscope
    mockDevices = [
      { deviceId: 'builtin-1', kind: 'videoinput', label: 'FaceTime HD' } as MediaDeviceInfo,
      { deviceId: 'scope-rotated', kind: 'videoinput', label: 'USB Microscope' } as MediaDeviceInfo
    ];
    const replugged = renderHook(() => useCamera());
    await waitFor(() => expect(replugged.result.current.status).toBe('ready'));
    expect(replugged.result.current.selectedDeviceId).toBe('scope-rotated');
  });

  it('maps getUserMedia errors, denied IPC permission, and missing mediaDevices accurately', async () => {
    mockDevices = [
      { deviceId: 'cam-1', kind: 'videoinput', label: 'USB Scope' } as MediaDeviceInfo
    ];

    const errorCases: Array<[string, string]> = [
      ['NotAllowedError', 'permission-denied'],
      ['NotReadableError', 'in-use'],
      ['NotFoundError', 'no-camera'],
      ['OverconstrainedError', 'error'],
      ['UnknownCameraError', 'error']
    ];

    for (const [errName, expectedStatus] of errorCases) {
      const err = new Error(`boom-${errName}`);
      err.name = errName;
      getUserMediaMock.mockRejectedValueOnce(err);

      const hook = renderHook(() => useCamera());
      await waitFor(() => expect(hook.result.current.status).toBe(expectedStatus));
      expect(hook.result.current.errorMessage).toBeTruthy();
      hook.unmount();
    }

    // IPC camera permission denial sets permission-denied without calling getUserMedia
    Object.defineProperty(window, 'maxScope', {
      value: { requestCameraPermission: vi.fn().mockResolvedValue(false) },
      configurable: true,
      writable: true
    });
    const deniedHook = renderHook(() => useCamera());
    await waitFor(() => expect(deniedHook.result.current.status).toBe('permission-denied'));
    deniedHook.unmount();

    // Missing navigator.mediaDevices reports no-camera
    Object.defineProperty(navigator, 'mediaDevices', {
      value: undefined,
      configurable: true
    });
    const noApiHook = renderHook(() => useCamera());
    await waitFor(() => expect(noApiHook.result.current.status).toBe('no-camera'));
    expect(noApiHook.result.current.errorMessage).toMatch(/unavailable/i);
    noApiHook.unmount();
  });
});
