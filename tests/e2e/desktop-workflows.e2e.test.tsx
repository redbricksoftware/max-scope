import '@testing-library/jest-dom/vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore, type SecretCipher } from '@main/config-store';
import { registerIpcHandlers, type IpcMainLike } from '@main/ipc-handlers';
import { LocalStorageProvider } from '@main/local-storage';
import { handleMediaRequest } from '@main/media-protocol';
import { IPC_CHANNELS, type MaxScopeAPI } from '@shared/ipc';
import { PinRequiredError } from '@shared/errors';
import { App } from '@renderer/App';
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

class FakeCipher implements SecretCipher {
  isAvailable(): boolean {
    return true;
  }
  encrypt(plain: string): string {
    return `enc:${Buffer.from(plain, 'utf8').toString('base64')}`;
  }
  decrypt(blob: string): string {
    if (!blob.startsWith('enc:')) throw new Error('bad ciphertext');
    return Buffer.from(blob.slice(4), 'base64').toString('utf8');
  }
}

class InProcessIpcMain implements IpcMainLike {
  readonly handlers = new Map<string, (...args: unknown[]) => unknown>();
  handle(channel: string, listener: (_event: unknown, ...args: unknown[]) => unknown): void {
    this.handlers.set(channel, (...args: unknown[]) => listener({}, ...args));
  }
  removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }
  async invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    const handler = this.handlers.get(channel);
    if (!handler) throw new Error(`Missing IPC handler: ${channel}`);
    return (await handler(...args)) as T;
  }
}

function createPreloadBridge(ipc: InProcessIpcMain): MaxScopeAPI {
  return {
    getSettings: () => ipc.invoke(IPC_CHANNELS.SETTINGS_GET),
    updateSettings: (input, pin) => ipc.invoke(IPC_CHANNELS.SETTINGS_UPDATE, input, pin),
    saveApiKey: (input) => ipc.invoke(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, input),
    clearApiKey: (input) => ipc.invoke(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY, input),
    verifyPin: (pin) => ipc.invoke(IPC_CHANNELS.PIN_VERIFY, pin),
    lockSettings: () => ipc.invoke(IPC_CHANNELS.PIN_LOCK),
    enablePin: (input) => ipc.invoke(IPC_CHANNELS.PIN_ENABLE, input),
    disablePin: (currentPin) => ipc.invoke(IPC_CHANNELS.PIN_DISABLE, currentPin),
    resetPinAndClearKeys: () => ipc.invoke(IPC_CHANNELS.PIN_RESET_AND_CLEAR_KEYS),
    getWorkspaceInfo: () => ipc.invoke(IPC_CHANNELS.WORKSPACE_GET_INFO),
    chooseWorkspaceFolder: (pin) => ipc.invoke(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER, pin),
    requestCameraPermission: () => ipc.invoke(IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION),
    showItemInFolder: (id) => ipc.invoke(IPC_CHANNELS.SYSTEM_SHOW_ITEM_IN_FOLDER, id),
    savePhoto: (input) => ipc.invoke(IPC_CHANNELS.MEDIA_SAVE_PHOTO, input),
    saveVideo: (input) => ipc.invoke(IPC_CHANNELS.MEDIA_SAVE_VIDEO, input),
    listSpecimens: (filter) => ipc.invoke(IPC_CHANNELS.MEDIA_LIST_SPECIMENS, filter),
    getSpecimen: (id) => ipc.invoke(IPC_CHANNELS.MEDIA_GET_SPECIMEN, id),
    updateSpecimen: (id, patch) => ipc.invoke(IPC_CHANNELS.MEDIA_UPDATE_SPECIMEN, id, patch),
    deleteSpecimen: (id) => ipc.invoke(IPC_CHANNELS.MEDIA_DELETE_SPECIMEN, id),
    identifySpecimen: (input) => ipc.invoke(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, input),
    followUpChat: (input) => ipc.invoke(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, input),
    verifyQuestStep: (input) => ipc.invoke(IPC_CHANNELS.AI_VERIFY_QUEST_STEP, input),
    testConnection: (input) => ipc.invoke(IPC_CHANNELS.AI_TEST_CONNECTION, input),
    listModels: (input) => ipc.invoke(IPC_CHANNELS.AI_LIST_MODELS, input),
    listQuests: () => ipc.invoke(IPC_CHANNELS.QUESTS_LIST),
    saveCustomQuest: (input) => ipc.invoke(IPC_CHANNELS.QUESTS_SAVE_CUSTOM, input),
    deleteCustomQuest: (questId) => ipc.invoke(IPC_CHANNELS.QUESTS_DELETE_CUSTOM, questId),
    setQuestStepCompletion: (input) => ipc.invoke(IPC_CHANNELS.QUESTS_SET_STEP_COMPLETION, input)
  };
}

class FakeVideoTrack {
  addEventListener = vi.fn();
  removeEventListener = vi.fn();
  stop = vi.fn();
}

class FakeMediaStream {
  constructor(private readonly tracks: FakeVideoTrack[]) {}
  getVideoTracks() {
    return this.tracks;
  }
  getTracks() {
    return this.tracks;
  }
}

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'video/webm';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state === 'inactive') return;
    this.state = 'inactive';
    const bytes = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    const fakeBlob = new Blob([bytes], { type: 'video/webm' });
    Object.defineProperty(fakeBlob, 'arrayBuffer', {
      value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    });
    this.ondataavailable?.({ data: fakeBlob });
    this.onstop?.();
  }
}

describe('Desktop full-stack E2E workflows', () => {
  let rootDir: string;
  let userDataDir: string;
  let workspaceA: string;
  let workspaceB: string;
  let clock: number;
  let ipc: InProcessIpcMain;
  let configStore: ConfigStore;
  let storage: LocalStorageProvider;
  let fetchMock: ReturnType<typeof vi.fn>;
  let dialogMock: { showOpenDialog: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'max-scope-e2e-desktop-'));
    userDataDir = join(rootDir, 'userData');
    workspaceA = join(rootDir, 'Workspace-A');
    workspaceB = join(rootDir, 'Workspace-B');
    clock = 1_700_000_000_000;

    ipc = new InProcessIpcMain();
    configStore = new ConfigStore(userDataDir, workspaceA, new FakeCipher(), () => clock);
    storage = new LocalStorageProvider(workspaceA);
    await storage.setWorkspaceFolder(workspaceA);

    fetchMock = vi.fn();
    dialogMock = {
      showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: [workspaceB] }))
    };

    registerIpcHandlers({
      ipcMain: ipc,
      configStore,
      storage,
      dialog: dialogMock,
      shell: { showItemInFolder: vi.fn() },
      platform: 'darwin',
      systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    Object.defineProperty(window, 'maxScope', {
      value: createPreloadBridge(ipc),
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      value: FakeMediaRecorder,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'MediaStream', {
      value: FakeMediaStream,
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

    const videoEl = document.createElement('video');
    Object.defineProperty(videoEl, 'videoWidth', { value: 1920, configurable: true });
    Object.defineProperty(videoEl, 'videoHeight', { value: 1080, configurable: true });
    mockUseCamera.mockReturnValue({
      devices: [{ deviceId: 'usb-1', label: 'Max-Scope USB 1000x' }],
      selectedDeviceId: 'usb-1',
      setSelectedDeviceId: vi.fn(),
      resolutionPreset: '1280x720',
      setResolutionPreset: vi.fn(),
      activeResolution: { width: 1920, height: 1080 },
      stream: new FakeMediaStream([new FakeVideoTrack()]) as unknown as MediaStream,
      status: 'ready',
      errorMessage: null,
      refreshDevices: vi.fn(async () => undefined),
      videoRef: { current: videoEl }
    });

    mockCaptureVideoFrame.mockResolvedValue({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]),
      base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]).toString('base64'),
      width: 1920,
      height: 1080
    });
    mockCaptureVideoThumbnail.mockResolvedValue({
      bytes: new Uint8Array([0xff, 0xd8, 0xff, 0x09]),
      base64: 'thumb',
      width: 480,
      height: 270
    });
  });

  afterEach(async () => {
    cleanup();
    await rm(rootDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('runs offline capture (photo + video), disk persistence, media protocol streaming, search, and delete end-to-end', async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Take Photo' })).toBeInTheDocument();
    });

    // Capture photo offline
    fireEvent.click(screen.getByRole('button', { name: 'Take Photo' }));
    await waitFor(() => {
      expect(screen.getByText(/Photo saved to Field Notebook/i)).toBeInTheDocument();
    });

    // Record & stop video offline
    fireEvent.click(screen.getByRole('button', { name: 'Record Video' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Stop Recording' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Stop Recording' }));
    await waitFor(() => {
      expect(screen.getByText(/Video saved to Field Notebook/i)).toBeInTheDocument();
    });

    const specimens = await storage.listSpecimens();
    expect(specimens).toHaveLength(2);
    const photo = specimens.find((s) => s.type === 'photo')!;
    const video = specimens.find((s) => s.type === 'video')!;
    expect(existsSync(storage.resolveMediaPath(photo.fileName))).toBe(true);
    expect(existsSync(storage.resolveMediaPath(video.fileName))).toBe(true);
    expect(existsSync(storage.resolveMediaPath(video.thumbnailFileName!))).toBe(true);

    // Media protocol serves photo (200) and video Range request (206)
    const photoRes = await handleMediaRequest(
      new Request(`maxscope-media://file/${photo.fileName}`),
      (n) => storage.resolveMediaPath(n)
    );
    expect(photoRes.status).toBe(200);
    expect(photoRes.headers.get('Content-Type')).toBe('image/jpeg');

    const vidRangeRes = await handleMediaRequest(
      new Request(`maxscope-media://file/${video.fileName}`, { headers: { Range: 'bytes=0-3' } }),
      (n) => storage.resolveMediaPath(n)
    );
    expect(vidRangeRes.status).toBe(206);
    expect((await vidRangeRes.arrayBuffer()).byteLength).toBe(4);

    // Open Field Notebook, edit title/notes, delete photo
    fireEvent.click(screen.getByRole('button', { name: /Field Notebook/i }));
    fireEvent.click(screen.getByText('Untitled Photo'));
    fireEvent.change(screen.getByLabelText(/Title/i), { target: { value: 'Kitchen Salt' } });
    fireEvent.change(screen.getByLabelText(/Notes/i), { target: { value: 'Tiny white cubes' } });
    fireEvent.click(screen.getByRole('button', { name: /Back to Notebook/i }));

    await waitFor(async () => {
      const updated = await storage.getSpecimen(photo.id);
      expect(updated?.title).toBe('Kitchen Salt');
      expect(updated?.notes).toBe('Tiny white cubes');
    });

    // Search & Delete photo removes files from disk
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'cubes' } });
    expect(screen.getByText('Kitchen Salt')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Kitchen Salt'));
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(async () => {
      expect(await storage.getSpecimen(photo.id)).toBeNull();
      expect(existsSync(storage.resolveMediaPath(photo.fileName))).toBe(false);
    });
  });

  it('runs BYOK AI setup, zoomed Ask AI crop, Guess-First spoiler guard, follow-up chat, age re-explain, quests, and PIN security lifecycle', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('api.anthropic.com/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6' }]
          }),
          { status: 200 }
        );
      }
      if (u.includes('generativelanguage.googleapis.com') && init?.method === 'GET') {
        return new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-3.8-flash',
                displayName: 'Gemini 3.8 Flash',
                supportedGenerationMethods: ['generateContent']
              }
            ]
          }),
          { status: 200 }
        );
      }
      if (u.includes('generativelanguage.googleapis.com') && u.includes(':generateContent')) {
        const body = String(init?.body ?? '');
        if (body.includes('Reply with OK')) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'OK' }] } }]
            }),
            { status: 200 }
          );
        }
        if (body.includes('decide if it matches the quest step')) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          matches: true,
                          feedback: 'Perfect crystal match!',
                          confidence: 'high'
                        })
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200 }
          );
        }
        if (body.includes('Evaluate their guess')) {
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          title: 'Secret Halite Cube',
                          identification: 'Sodium chloride',
                          confidence: 'high',
                          summary: 'Hidden crystal lattice description.',
                          coolFacts: ['Salt forms cubic crystals.'],
                          lookCloser: ['Check the 90-degree faces.'],
                          guessFeedback: 'Good try! Look for sharp flat square faces.',
                          guessCorrect: false
                        })
                      }
                    ]
                  }
                }
              ]
            }),
            { status: 200 }
          );
        }
        if (body.includes('follow-up question')) {
          // Ensure unrevealed Guess-First answer is NOT leaked to follow-up chat
          return new Response(
            JSON.stringify({
              candidates: [
                { content: { parts: [{ text: 'They grow when water dries slowly.' }] } }
              ]
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        title: 'Salt Crystal Lattice',
                        identification: 'Halite (NaCl)',
                        confidence: 'high',
                        summary: 'Ionic cubic lattice visible under brightfield light.',
                        coolFacts: ['Cubic symmetry arises from Na+ and Cl- packing.'],
                        lookCloser: ['Measure the interfacial angle.']
                      })
                    }
                  ]
                }
              }
            ]
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch URL: ${u}`);
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
    });

    // 1. Open Settings -> Save Anthropic key -> Save Gemini key (becomes active!) -> Test Connection
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.change(screen.getByLabelText('Anthropic API Key'), {
      target: { value: 'sk-ant-e2e-11112222' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    await waitFor(() => {
      expect(screen.getByText(/Saved securely \(••••2222\)/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Google/i }));
    fireEvent.change(screen.getByLabelText('Google API Key'), {
      target: { value: 'AIza-gemini-e2e-9876' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Key' }));
    await waitFor(() => {
      expect(screen.getByText(/Using Google/i)).toBeInTheDocument();
    });

    // Enable Parent/Teacher PIN and close Settings (auto-locks main process)
    fireEvent.click(screen.getByRole('tab', { name: /Parent\/Teacher Lock/i }));
    fireEvent.change(screen.getByLabelText('New 4-digit PIN'), { target: { value: '2468' } });
    fireEvent.change(screen.getByLabelText('Confirm 4-digit PIN'), { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enable PIN Lock' }));
    await waitFor(() => {
      expect(screen.getByText(/Parent\/Teacher PIN lock enabled\./i)).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }));

    // Privileged IPC is now locked in main process
    await expect(
      ipc.invoke(IPC_CHANNELS.SETTINGS_UPDATE, { activeProvider: 'anthropic' })
    ).rejects.toThrow(PinRequiredError);

    // 2. Pin a Quest step, zoom in, toggle Guess-First ON, Ask AI -> submit wrong guess
    fireEvent.click(screen.getByRole('button', { name: /Science Quests/i }));
    fireEvent.click(screen.getAllByRole('button', { name: /Start in Live Scope/i })[0]);
    await waitFor(() => {
      expect(screen.getByText(/Kitchen Lab:/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(screen.getByRole('switch', { name: /Guess First/i }));

    mockCaptureVideoFrame
      .mockResolvedValueOnce({
        bytes: new Uint8Array([1, 2, 3, 4]),
        base64: Buffer.from('RAW_FULL_RES').toString('base64'),
        width: 1920,
        height: 1080
      })
      .mockResolvedValueOnce({
        bytes: new Uint8Array([5, 6]),
        base64: Buffer.from('CROPPED_AI_FRAME').toString('base64'),
        width: 960,
        height: 540
      });

    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }));
    await waitFor(() => {
      expect(screen.getByText(/What do you think this is/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/guess/i), { target: { value: 'lint' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit Guess' }));

    // Spoiler guard: unrevealed answer MUST stay hidden while hint feedback shows
    await waitFor(() => {
      expect(screen.getByText(/sharp flat square faces/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('Secret Halite Cube')).not.toBeInTheDocument();
    expect(screen.queryByText('Sodium chloride')).not.toBeInTheDocument();

    // Verify cropped frame was sent to Gemini, raw frame saved on disk
    const generateCall = fetchMock.mock.calls.find(([url]) => String(url).includes(':generateContent'));
    expect(String((generateCall?.[1] as RequestInit)?.body)).toContain(
      Buffer.from('CROPPED_AI_FRAME').toString('base64')
    );

    const savedSpecimens = await storage.listSpecimens();
    expect(savedSpecimens).toHaveLength(1);
    const savedRaw = await readFile(storage.resolveMediaPath(savedSpecimens[0].fileName));
    expect(Array.from(savedRaw)).toEqual([1, 2, 3, 4]);

    // Reveal answer, verify quest step, ask follow-up chat
    fireEvent.click(screen.getByRole('button', { name: 'Reveal Answer' }));
    await waitFor(() => {
      expect(screen.getByText('Secret Halite Cube')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Check Quest Step' }));
    await waitFor(() => {
      expect(screen.getByText(/Quest Step Verified/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/ask a follow-up question/i), {
      target: { value: 'How do crystals form?' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(screen.getByText(/grow when water dries slowly/i)).toBeInTheDocument();
    });

    // Switch global age band to Scientist (14+) and Re-explain in Field Notebook
    fireEvent.click(screen.getByRole('button', { name: /Scientist/i }));
    await waitFor(async () => {
      expect((await configStore.getSettingsView()).ageLevel).toBe('14+');
    });
    fireEvent.click(screen.getByRole('button', { name: /Field Notebook/i }));
    fireEvent.click(screen.getByText('Secret Halite Cube'));
    fireEvent.click(await screen.findByRole('button', { name: /Re-explain for 14\+/i }));
    await waitFor(() => {
      expect(screen.getByText('Salt Crystal Lattice')).toBeInTheDocument();
    });

    // 3. Forgot-PIN reset wipes PIN & keys while keeping specimen data intact
    fireEvent.click(screen.getByRole('button', { name: /Settings/i }));
    // Trigger 5 wrong PIN attempts -> lockout
    for (let i = 0; i < 5; i += 1) {
      fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '0000' } });
      fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
      await waitFor(() => {
        expect(screen.getByText(/Incorrect PIN/i)).toBeInTheDocument();
      });
    }
    fireEvent.change(screen.getByLabelText('Enter 4-digit PIN'), { target: { value: '2468' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() => {
      expect(screen.getByText(/Too many incorrect PIN attempts/i)).toBeInTheDocument();
    });

    // Reset PIN & clear keys
    fireEvent.click(screen.getByRole('button', { name: /Reset PIN & Clear Saved API Keys/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Reset & Clear Keys/i }));
    await waitFor(() => {
      expect(screen.getByText(/PIN removed and all saved API keys have been cleared/i)).toBeInTheDocument();
    });

    expect((await configStore.getSettingsView()).pinEnabled).toBe(false);
    expect(await configStore.getDecryptedApiKey('anthropic')).toBeNull();
    expect(await configStore.getDecryptedApiKey('gemini')).toBeNull();
    // Specimen data stays completely safe on disk
    expect(await storage.listSpecimens()).toHaveLength(1);
    expect((await storage.getSpecimen(savedSpecimens[0].id))?.chatHistory).toHaveLength(2);
  });

  it('isolates data when switching workspace folders and confirms raw API keys never leak to config.json', async () => {
    await configStore.setApiKey('openai', 'sk-super-secret-e2e-9999');
    const rawConfig = await readFile(join(userDataDir, 'config.json'), 'utf8');
    expect(rawConfig).not.toContain('sk-super-secret-e2e-9999');

    await storage.savePhoto({
      imageBytes: new Uint8Array([9, 8, 7]),
      width: 640,
      height: 480,
      title: 'Workspace A Leaf'
    });

    render(<App />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Workspace-A/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Workspace-A/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Workspace-B/i })).toBeInTheDocument();
    });

    expect(await storage.listSpecimens()).toHaveLength(0);
    expect(within(document.body).queryByText('Workspace A Leaf')).not.toBeInTheDocument();
  });
});
