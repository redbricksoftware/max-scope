import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaxScopeAPI } from '@shared/ipc';
import type {
  ActiveQuestStepRef,
  AIAnalysis,
  AppSettingsView,
  Specimen
} from '@shared/types';
import { LiveScopeView } from '@renderer/components/LiveScopeView';
import type { UseCameraResult } from '@renderer/hooks/useCamera';

const mockUseCamera = vi.fn<() => UseCameraResult>();

vi.mock('@renderer/hooks/useCamera', () => ({
  useCamera: () => mockUseCamera()
}));

const mockCaptureVideoFrame = vi.fn();
const mockCaptureVideoThumbnail = vi.fn();
vi.mock('@renderer/lib/image-capture', async () => {
  const actual = await vi.importActual<typeof import('@renderer/lib/image-capture')>(
    '@renderer/lib/image-capture'
  );
  return {
    ...actual,
    captureVideoFrame: (...args: unknown[]) => mockCaptureVideoFrame(...args),
    captureVideoThumbnail: (...args: unknown[]) => mockCaptureVideoThumbnail(...args)
  };
});

function makeSettings(overrides: Partial<AppSettingsView> = {}): AppSettingsView {
  return {
    workspacePath: '/tmp/Max-Scope',
    workspaceName: 'Max-Scope',
    ageLevel: '10-13',
    language: 'en',
    activeProvider: 'anthropic',
    models: {
      anthropic: 'claude-opus-5-6',
      gemini: 'gemini-3.8-flash',
      openai: 'gpt-6.3-astra'
    },
    apiKeys: {
      anthropic: { configured: true, last4: '1234' },
      gemini: { configured: false },
      openai: { configured: false }
    },
    pinEnabled: false,
    safeStorageAvailable: true,
    ...overrides
  };
}

function makeSpecimen(overrides: Partial<Specimen> = {}): Specimen {
  return {
    id: 'spec-1',
    type: 'photo',
    fileName: 'spec-1.jpg',
    mimeType: 'image/jpeg',
    width: 1280,
    height: 720,
    createdAt: '2026-12-25T18:00:00.000Z',
    title: '',
    notes: '',
    chatHistory: [],
    questLinks: [],
    ...overrides
  };
}

function makeAnalysis(overrides: Partial<AIAnalysis> = {}): AIAnalysis {
  return {
    provider: 'anthropic',
    model: 'claude-opus-5-6',
    ageLevel: '10-13',
    title: 'Onion Cell Wall',
    identification: 'Allium epidermis',
    confidence: 'high',
    summary: 'Rectangular plant cells stacked like bricks.',
    coolFacts: ['Cell walls give plants rigidity.'],
    lookCloser: ['Spot the dark nucleus.'],
    revealed: true,
    analyzedAt: '2026-12-25T18:00:00.000Z',
    ...overrides
  };
}

class MockVideoTrack {
  private listeners = new Map<string, Set<() => void>>();
  addEventListener = vi.fn((event: string, fn: () => void) => {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  });
  removeEventListener = vi.fn((event: string, fn: () => void) => {
    this.listeners.get(event)?.delete(fn);
  });
  stop = vi.fn();
  emitEnded() {
    for (const fn of this.listeners.get('ended') ?? []) fn();
  }
}

class MockMediaStream {
  constructor(private readonly tracks: MockVideoTrack[]) {}
  getVideoTracks() {
    return this.tracks;
  }
  getTracks() {
    return this.tracks;
  }
}

class MockMediaRecorder {
  static isTypeSupported = vi.fn(() => true);
  static lastInstance: MockMediaRecorder | null = null;
  static nextChunks: BlobPart[] = [new Uint8Array([1, 2, 3, 4])];

  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? 'video/webm';
    MockMediaRecorder.lastInstance = this;
  }

  start = vi.fn(() => {
    this.state = 'recording';
  });

  stop = vi.fn(() => {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    if (MockMediaRecorder.nextChunks.length > 0) {
      const chunkBytes = MockMediaRecorder.nextChunks[0] as Uint8Array;
      const blob = new Blob(MockMediaRecorder.nextChunks, { type: this.mimeType });
      Object.defineProperty(blob, 'arrayBuffer', {
        value: async () =>
          chunkBytes.buffer.slice(chunkBytes.byteOffset, chunkBytes.byteOffset + chunkBytes.byteLength)
      });
      this.ondataavailable?.({ data: blob });
    }
    this.onstop?.();
  });
}

function makeCameraResult(overrides: Partial<UseCameraResult> = {}): UseCameraResult {
  const videoEl = document.createElement('video');
  Object.defineProperty(videoEl, 'videoWidth', { value: 1920, configurable: true });
  Object.defineProperty(videoEl, 'videoHeight', { value: 1080, configurable: true });

  return {
    devices: [{ deviceId: 'cam-1', label: 'USB Microscope 1000x' }],
    selectedDeviceId: 'cam-1',
    setSelectedDeviceId: vi.fn(),
    resolutionPreset: '1280x720',
    setResolutionPreset: vi.fn(),
    activeResolution: { width: 1920, height: 1080 },
    stream: new MockMediaStream([new MockVideoTrack()]) as unknown as MediaStream,
    status: 'ready',
    errorMessage: null,
    refreshDevices: vi.fn(async () => undefined),
    videoRef: { current: videoEl },
    ...overrides
  };
}

function createMockApi(overrides: Partial<MaxScopeAPI> = {}): MaxScopeAPI {
  return {
    getSettings: vi.fn(async () => makeSettings()),
    updateSettings: vi.fn(async () => makeSettings()),
    saveApiKey: vi.fn(async () => makeSettings()),
    clearApiKey: vi.fn(async () => makeSettings()),
    verifyPin: vi.fn(async () => true),
    lockSettings: vi.fn(async () => undefined),
    enablePin: vi.fn(async () => makeSettings()),
    disablePin: vi.fn(async () => makeSettings()),
    resetPinAndClearKeys: vi.fn(async () => makeSettings()),
    getWorkspaceInfo: vi.fn(),
    chooseWorkspaceFolder: vi.fn(),
    requestCameraPermission: vi.fn(async () => true),
    showItemInFolder: vi.fn(async () => undefined),
    savePhoto: vi.fn(async () => makeSpecimen({ id: 'photo-new' })),
    saveVideo: vi.fn(async () =>
      makeSpecimen({ id: 'vid-new', type: 'video', fileName: 'vid-new.webm', mimeType: 'video/webm' })
    ),
    listSpecimens: vi.fn(async () => []),
    getSpecimen: vi.fn(async () => null),
    updateSpecimen: vi.fn(async (_id, patch) => makeSpecimen(patch)),
    deleteSpecimen: vi.fn(async () => undefined),
    identifySpecimen: vi.fn(async () =>
      makeSpecimen({ id: 'photo-new', title: 'Onion Cell Wall', aiAnalysis: makeAnalysis() })
    ),
    followUpChat: vi.fn(async () => makeSpecimen()),
    verifyQuestStep: vi.fn(async () => ({ matches: false, feedback: '', confidence: 'low' as const })),
    testConnection: vi.fn(async () => ({ ok: true })),
    listModels: vi.fn(async () => ({ models: [], source: 'fallback' as const })),
    listQuests: vi.fn(async () => []),
    saveCustomQuest: vi.fn(),
    deleteCustomQuest: vi.fn(async () => undefined),
    setQuestStepCompletion: vi.fn(),
    ...overrides
  };
}

let api: MaxScopeAPI;

beforeEach(() => {
  api = createMockApi();
  Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'MediaRecorder', {
    value: MockMediaRecorder,
    configurable: true,
    writable: true
  });
  Object.defineProperty(globalThis, 'MediaStream', {
    value: MockMediaStream,
    configurable: true,
    writable: true
  });
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Object.defineProperty(Blob.prototype, 'arrayBuffer', {
      configurable: true,
      value: function arrayBufferPolyfill() {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error);
          reader.readAsArrayBuffer(this);
        });
      }
    });
  }
  MockMediaRecorder.lastInstance = null;
  MockMediaRecorder.nextChunks = [new Uint8Array([1, 2, 3, 4])];
  mockCaptureVideoFrame.mockResolvedValue({
    bytes: new Uint8Array([0xff, 0xd8, 0xff]),
    base64: 'rawBase64',
    width: 1920,
    height: 1080
  });
  mockCaptureVideoThumbnail.mockResolvedValue({
    bytes: new Uint8Array([0xff, 0xd8]),
    base64: 'thumbBase64',
    width: 480,
    height: 270
  });
  mockUseCamera.mockReturnValue(makeCameraResult());
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('LiveScopeView', () => {
  it('renders every non-ready camera status overlay and supports Refresh', async () => {
    const refreshDevices = vi.fn(async () => undefined);
    const statuses: Array<[UseCameraResult['status'], RegExp]> = [
      ['initializing', /Connecting Microscope/i],
      ['no-camera', /No Camera Detected/i],
      ['permission-denied', /Camera Permission Needed/i],
      ['in-use', /Camera Is In Use/i],
      ['error', /Camera Error/i]
    ];

    for (const [status, heading] of statuses) {
      mockUseCamera.mockReturnValue(
        makeCameraResult({
          status,
          stream: null,
          devices: [],
          selectedDeviceId: '',
          refreshDevices,
          errorMessage: status === 'error' ? 'USB reset failed' : null
        })
      );

      const { unmount } = render(
        <LiveScopeView
          settings={makeSettings()}
          specimens={[]}
          activeQuestStep={null}
          onClearActiveQuestStep={vi.fn()}
          onOpenSettings={vi.fn()}
          onSpecimenCreated={vi.fn()}
          onSpecimenUpdated={vi.fn()}
          onQuestVerified={vi.fn()}
          onOpenSpecimenInNotebook={vi.fn()}
        />
      );

      expect(screen.getByText(heading)).toBeInTheDocument();
      const refreshBtns = screen.queryAllByRole('button', { name: /refresh cameras|try again/i });
      const overlayRefresh = refreshBtns.find((btn) => btn.textContent?.trim().length);
      if (overlayRefresh) {
        fireEvent.click(overlayRefresh);
        expect(refreshDevices).toHaveBeenCalled();
      }
      unmount();
    }
  });

  it('handles zoom buttons, keyboard shortcuts (ignored in inputs), wheel zoom, crosshair toggle, set center + Escape cancel + Reset center', () => {
    render(
      <LiveScopeView
        settings={makeSettings()}
        specimens={[]}
        activeQuestStep={null}
        onClearActiveQuestStep={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenCreated={vi.fn()}
        onSpecimenUpdated={vi.fn()}
        onQuestVerified={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );

    expect(screen.getByText('100%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('125%')).toBeInTheDocument();

    // Keyboard shortcut '+' zooms in, '-' zooms out, '0' fits
    fireEvent.keyDown(window, { key: '+' });
    expect(screen.getByText('150%')).toBeInTheDocument();

    // Ignored when focused inside a form control
    const select = screen.getByLabelText('Camera');
    fireEvent.keyDown(select, { key: '+' });
    expect(screen.getByText('150%')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '-' });
    expect(screen.getByText('125%')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: '0' });
    expect(screen.getByText('100%')).toBeInTheDocument();

    // Toggle crosshair off and back on
    const crosshairBtn = screen.getByRole('button', { name: 'Toggle crosshair' });
    expect(crosshairBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(crosshairBtn);
    expect(crosshairBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(crosshairBtn);

    // Set Center mode + Escape cancels it
    const setCenterBtn = screen.getByRole('button', { name: 'Set center' });
    fireEvent.click(setCenterBtn);
    expect(screen.getByText(/Click anywhere on the specimen/i)).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText(/Click anywhere on the specimen/i)).not.toBeInTheDocument();

    // Re-enter Set Center mode and click stage to update optical center, then Reset
    fireEvent.click(setCenterBtn);
    const stage = screen.getByText(/Click anywhere on the specimen/i).parentElement!.querySelector(
      '.cursor-crosshair'
    )!;
    Object.defineProperty(stage, 'getBoundingClientRect', {
      value: () => ({ left: 0, top: 0, width: 400, height: 300 })
    });
    const centerDown = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 80,
      clientY: 60
    });
    fireEvent(stage, centerDown);
    expect(screen.getByRole('button', { name: 'Reset center' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset center' }));
    expect(screen.queryByRole('button', { name: 'Reset center' })).not.toBeInTheDocument();

    // Wheel zoom + drag to pan
    const container = screen.getByLabelText('Viewport controls').nextElementSibling!;
    fireEvent.wheel(container, { deltaY: -100 });
    fireEvent.wheel(container, { deltaY: -100 });
    expect(screen.getByText('150%')).toBeInTheDocument();

    fireEvent.pointerDown(stage, { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(stage, { pointerId: 1, clientX: 140, clientY: 120 });
    fireEvent.pointerUp(stage, { pointerId: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Fit view' }));
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('captures photos with active quest link, handles capture errors, and clears quest banner', async () => {
    const onSpecimenCreated = vi.fn();
    const onClearActiveQuestStep = vi.fn();
    const questStep: ActiveQuestStepRef = {
      questId: 'kitchen-lab',
      questTitle: 'Kitchen Lab',
      stepId: 'salt',
      stepPrompt: 'Find salt cubes'
    };

    render(
      <LiveScopeView
        settings={makeSettings()}
        specimens={[]}
        activeQuestStep={questStep}
        onClearActiveQuestStep={onClearActiveQuestStep}
        onOpenSettings={vi.fn()}
        onSpecimenCreated={onSpecimenCreated}
        onSpecimenUpdated={vi.fn()}
        onQuestVerified={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
      />
    );

    expect(screen.getByText(/Kitchen Lab:/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Take Photo' }));
    await waitFor(() => {
      expect(api.savePhoto).toHaveBeenCalledWith(
        expect.objectContaining({
          width: 1920,
          height: 1080,
          questLink: { questId: 'kitchen-lab', stepId: 'salt' }
        })
      );
      expect(onSpecimenCreated).toHaveBeenCalled();
      expect(screen.getByText(/Photo saved to Field Notebook/i)).toBeInTheDocument();
    });

    // Clear quest banner
    fireEvent.click(screen.getByRole('button', { name: 'Clear active quest' }));
    expect(onClearActiveQuestStep).toHaveBeenCalledTimes(1);

    // Surface capture error cleanly
    mockCaptureVideoFrame.mockRejectedValueOnce(new Error('Canvas busy'));
    fireEvent.click(screen.getByRole('button', { name: 'Take Photo' }));
    await waitFor(() => {
      expect(screen.getByText('Canvas busy')).toBeInTheDocument();
    });
  });

  it('records video with thumbnail, stops cleanly on track ended (unplug), and reports empty blob', async () => {
    const track = new MockVideoTrack();
    mockUseCamera.mockReturnValue(
      makeCameraResult({ stream: new MockMediaStream([track]) as unknown as MediaStream })
    );
    const onSpecimenCreated = vi.fn();
    const onRecordingChange = vi.fn();

    render(
      <LiveScopeView
        settings={makeSettings()}
        specimens={[]}
        activeQuestStep={null}
        onClearActiveQuestStep={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenCreated={onSpecimenCreated}
        onSpecimenUpdated={vi.fn()}
        onQuestVerified={vi.fn()}
        onOpenSpecimenInNotebook={vi.fn()}
        onRecordingChange={onRecordingChange}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Record Video' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Stop Recording' })).toBeInTheDocument();
      expect(onRecordingChange).toHaveBeenCalledWith(true);
    });

    // Simulate camera unplug while recording
    act(() => {
      track.emitEnded();
    });
    await waitFor(() => {
      expect(api.saveVideo).toHaveBeenCalledTimes(1);
      expect(onSpecimenCreated).toHaveBeenCalled();
      expect(screen.getByText(/Video saved to Field Notebook/i)).toBeInTheDocument();
    });

    // Empty recording blob reports friendly error
    MockMediaRecorder.nextChunks = [];
    fireEvent.click(screen.getByRole('button', { name: 'Record Video' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Stop Recording' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Stop Recording' }));
    await waitFor(() => {
      expect(screen.getByText(/Recording was empty/i)).toBeInTheDocument();
    });
  });

  it('runs Ask AI with zoomed viewport crop, handles Guess-First and offline modes, and renders Recent Media safely', async () => {
    const identified = makeSpecimen({
      id: 'photo-new',
      title: 'Onion Cell Wall',
      aiAnalysis: makeAnalysis()
    });
    api = createMockApi({
      savePhoto: vi.fn(async () => makeSpecimen({ id: 'photo-new' })),
      identifySpecimen: vi.fn(async () => identified)
    });
    Object.defineProperty(window, 'maxScope', { value: api, configurable: true, writable: true });

    const onSpecimenUpdated = vi.fn();
    const onOpenSpecimenInNotebook = vi.fn();
    const existingMystery = makeSpecimen({
      id: 'mystery-2',
      title: '',
      aiAnalysis: makeAnalysis({ title: 'Secret Sugar', revealed: false })
    });
    const existingRevealed = makeSpecimen({
      id: 'revealed-2',
      title: '',
      aiAnalysis: makeAnalysis({ title: 'Fern Spore', revealed: true })
    });
    const existingVideo = makeSpecimen({
      id: 'video-2',
      type: 'video',
      fileName: 'clip.webm',
      durationMs: 9000
    });

    mockCaptureVideoFrame
      .mockResolvedValueOnce({
        bytes: new Uint8Array([1, 2, 3]),
        base64: 'fullRawBase64',
        width: 1920,
        height: 1080
      })
      .mockResolvedValueOnce({
        bytes: new Uint8Array([4, 5]),
        base64: 'croppedAiBase64',
        width: 960,
        height: 540
      });

    const { rerender } = render(
      <LiveScopeView
        settings={makeSettings()}
        specimens={[existingMystery, existingRevealed, existingVideo]}
        activeQuestStep={null}
        onClearActiveQuestStep={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenCreated={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
        onQuestVerified={vi.fn()}
        onOpenSpecimenInNotebook={onOpenSpecimenInNotebook}
      />
    );

    // Zoom in so Ask AI crops the AI frame while saving raw full-res frame
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));

    await waitFor(() => {
      expect(mockCaptureVideoFrame).toHaveBeenCalledTimes(2);
      expect(mockCaptureVideoFrame.mock.calls[1][1]).toEqual(
        expect.objectContaining({
          crop: expect.objectContaining({ sw: expect.any(Number), sh: expect.any(Number) }),
          maxEdge: 1280
        })
      );
      expect(api.identifySpecimen).toHaveBeenCalledWith(
        expect.objectContaining({
          specimenId: 'photo-new',
          imageBase64: 'croppedAiBase64',
          revealImmediately: true
        })
      );
      expect(onSpecimenUpdated).toHaveBeenCalledWith(identified);
    });

    // Guess-First toggle pauses auto-identify
    fireEvent.click(screen.getByRole('switch', { name: /Guess First/i }));
    rerender(
      <LiveScopeView
        settings={makeSettings({
          apiKeys: {
            anthropic: { configured: false },
            gemini: { configured: false },
            openai: { configured: false }
          }
        })}
        specimens={[existingMystery, existingRevealed, existingVideo]}
        activeQuestStep={null}
        onClearActiveQuestStep={vi.fn()}
        onOpenSettings={vi.fn()}
        onSpecimenCreated={vi.fn()}
        onSpecimenUpdated={onSpecimenUpdated}
        onQuestVerified={vi.fn()}
        onOpenSpecimenInNotebook={onOpenSpecimenInNotebook}
      />
    );

    // Recent Media tab enforces spoiler guard and shows revealed AI title
    fireEvent.click(screen.getByRole('button', { name: /Recent Media/i }));
    expect(screen.getByText('Mystery Specimen')).toBeInTheDocument();
    expect(screen.queryByText('Secret Sugar')).not.toBeInTheDocument();
    expect(screen.getByText('Fern Spore')).toBeInTheDocument();
    expect(screen.getByText('00:09')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Videos/i }));
    expect(screen.queryByText('Fern Spore')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Photos/i }));
    fireEvent.click(screen.getByText('Fern Spore'));
    expect(onOpenSpecimenInNotebook).toHaveBeenCalledWith('revealed-2');
  });
});
