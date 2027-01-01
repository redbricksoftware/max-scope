import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { ConfigStore, type SecretCipher } from '@main/config-store';
import {
  registerIpcHandlers,
  type DialogLike,
  type IpcMainLike,
  type ShellLike,
  type SystemPreferencesLike
} from '@main/ipc-handlers';
import { LocalStorageProvider } from '@main/local-storage';
import { PinRequiredError } from '@shared/errors';
import { IPC_CHANNELS } from '@shared/ipc';
import type { Specimen } from '@shared/types';

class FakeCipher implements SecretCipher {
  isAvailable(): boolean {
    return true;
  }
  encrypt(plain: string): string {
    return Buffer.from(`enc:${plain}`, 'utf8').toString('base64');
  }
  decrypt(blob: string): string {
    const decoded = Buffer.from(blob, 'base64').toString('utf8');
    if (!decoded.startsWith('enc:')) {
      throw new Error('bad ciphertext');
    }
    return decoded.slice(4);
  }
}

class FakeIpcMain implements IpcMainLike {
  readonly handlers = new Map<string, (...args: unknown[]) => unknown>();

  handle(channel: string, listener: (_event: unknown, ...args: unknown[]) => unknown): void {
    this.handlers.set(channel, (...args: unknown[]) => listener({}, ...args));
  }

  removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }

  async invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    const handler = this.handlers.get(channel);
    if (!handler) {
      throw new Error(`No handler registered for channel: ${channel}`);
    }
    return (await handler(...args)) as T;
  }
}

function makeOpenAIJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }]
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

describe('registerIpcHandlers', () => {
  let rootDir: string;
  let userDataDir: string;
  let workspaceDir: string;
  let alternateDir: string;
  let ipcMain: FakeIpcMain;
  let configStore: ConfigStore;
  let storage: LocalStorageProvider;
  let dialog: { showOpenDialog: Mock<DialogLike['showOpenDialog']> };
  let shell: { showItemInFolder: Mock<ShellLike['showItemInFolder']> };
  let systemPreferences: { askForMediaAccess: Mock<SystemPreferencesLike['askForMediaAccess']> };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), 'max-scope-ipc-test-'));
    userDataDir = join(rootDir, 'userData');
    workspaceDir = join(rootDir, 'workspace');
    alternateDir = join(rootDir, 'workspace-alt');

    ipcMain = new FakeIpcMain();
    configStore = new ConfigStore(userDataDir, workspaceDir, new FakeCipher());
    storage = new LocalStorageProvider(workspaceDir);
    await storage.setWorkspaceFolder(workspaceDir);

    dialog = {
      showOpenDialog: vi.fn().mockResolvedValue({ canceled: false, filePaths: [alternateDir] })
    };
    shell = {
      showItemInFolder: vi.fn()
    };
    systemPreferences = {
      askForMediaAccess: vi.fn().mockResolvedValue(true)
    };
    fetchMock = vi.fn();
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  function setup(platform: NodeJS.Platform = 'darwin') {
    return registerIpcHandlers({
      ipcMain,
      configStore,
      storage,
      dialog,
      shell,
      systemPreferences,
      platform,
      fetchImpl: fetchMock as unknown as typeof fetch
    });
  }

  it('registers all IPC channels', () => {
    setup();
    for (const channel of Object.values(IPC_CHANNELS)) {
      expect(ipcMain.handlers.has(channel), `Missing handler for ${channel}`).toBe(true);
    }
  });

  it('enforces PinRequiredError on privileged handlers while locked and allows them after unlock', async () => {
    await configStore.setPin('1234');
    const controller = setup();

    // Locked by default when PIN is enabled
    expect(controller.isSettingsUnlocked()).toBe(false);

    await expect(
      ipcMain.invoke(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, {
        provider: 'openai',
        apiKey: 'sk-test-1234567890'
      })
    ).rejects.toThrow(PinRequiredError);

    await expect(
      ipcMain.invoke(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY, { provider: 'openai' })
    ).rejects.toThrow(PinRequiredError);

    await expect(
      ipcMain.invoke(IPC_CHANNELS.SETTINGS_UPDATE, { activeProvider: 'anthropic' })
    ).rejects.toThrow(PinRequiredError);

    await expect(
      ipcMain.invoke(IPC_CHANNELS.SETTINGS_UPDATE, { models: { openai: 'gpt-4o' } })
    ).rejects.toThrow(PinRequiredError);

    await expect(ipcMain.invoke(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER)).rejects.toThrow(
      PinRequiredError
    );

    await expect(
      ipcMain.invoke(IPC_CHANNELS.PIN_ENABLE, { newPin: '5678' })
    ).rejects.toThrow(PinRequiredError);

    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_TEST_CONNECTION, { provider: 'openai' })
    ).rejects.toThrow(PinRequiredError);

    // Age level switcher remains unlocked for smooth classroom use
    const ageUpdated = await ipcMain.invoke<{ ageLevel: string }>(IPC_CHANNELS.SETTINGS_UPDATE, {
      ageLevel: '6-9'
    });
    expect(ageUpdated.ageLevel).toBe('6-9');

    // Wrong PIN fails
    expect(await ipcMain.invoke<boolean>(IPC_CHANNELS.PIN_VERIFY, '0000')).toBe(false);
    expect(controller.isSettingsUnlocked()).toBe(false);

    // Valid PIN unlocks settings session
    expect(await ipcMain.invoke<boolean>(IPC_CHANNELS.PIN_VERIFY, '1234')).toBe(true);
    expect(controller.isSettingsUnlocked()).toBe(true);

    const afterSave = await ipcMain.invoke<{ apiKeys: { openai: { configured: boolean; last4?: string } } }>(
      IPC_CHANNELS.SETTINGS_SAVE_API_KEY,
      { provider: 'openai', apiKey: 'sk-secret-key-9876' }
    );
    expect(afterSave.apiKeys.openai).toEqual({ configured: true, last4: '9876' });

    const afterProvider = await ipcMain.invoke<{ activeProvider: string; models: { openai: string } }>(
      IPC_CHANNELS.SETTINGS_UPDATE,
      { activeProvider: 'anthropic', models: { openai: 'gpt-4o' } }
    );
    expect(afterProvider.activeProvider).toBe('anthropic');
    expect(afterProvider.models.openai).toBe('gpt-4o');

    const chosen = await ipcMain.invoke<{ folderPath: string }>(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER);
    expect(chosen?.folderPath).toBe(alternateDir);

    const afterClear = await ipcMain.invoke<{ apiKeys: { openai: { configured: boolean } } }>(
      IPC_CHANNELS.SETTINGS_CLEAR_API_KEY,
      { provider: 'openai' }
    );
    expect(afterClear.apiKeys.openai).toEqual({ configured: false });

    // Re-locking via PIN_LOCK IPC channel blocks privileged handlers again
    await ipcMain.invoke(IPC_CHANNELS.PIN_LOCK);
    expect(controller.isSettingsUnlocked()).toBe(false);
    await expect(
      ipcMain.invoke(IPC_CHANNELS.SETTINGS_UPDATE, { activeProvider: 'gemini' })
    ).rejects.toThrow(PinRequiredError);
  });

  it('skips questLinks update cleanly if specimen is deleted while AI_VERIFY_QUEST_STEP is in flight', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-verify-race');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480
    });

    fetchMock.mockImplementationOnce(async () => {
      // Simulate user deleting the specimen while the AI request is in flight.
      await storage.deleteSpecimen(saved.id);
      return makeOpenAIJsonResponse({
        matches: true,
        feedback: 'Looks great!',
        confidence: 'high'
      });
    });

    const result = await ipcMain.invoke<{ matches: boolean; feedback: string; quest?: unknown }>(
      IPC_CHANNELS.AI_VERIFY_QUEST_STEP,
      {
        specimenId: saved.id,
        imageBase64: Buffer.from('img').toString('base64'),
        mimeType: 'image/jpeg',
        questId: 'kitchen-lab',
        stepId: 'kitchen-crystals'
      }
    );

    expect(result.matches).toBe(true);
    expect(result.quest).toBeUndefined();
    expect(await storage.getSpecimen(saved.id)).toBeNull();
  });

  it('resetPinAndClearKeys clears PIN and all stored keys and resets unlock state', async () => {
    await configStore.setApiKey('openai', 'sk-openai-11112222');
    await configStore.setPin('4321');
    const controller = setup();
    await controller.unlockSettings('4321');
    expect(controller.isSettingsUnlocked()).toBe(true);

    const settings = await ipcMain.invoke<{
      pinEnabled: boolean;
      apiKeys: { openai: { configured: boolean } };
    }>(IPC_CHANNELS.PIN_RESET_AND_CLEAR_KEYS);

    expect(settings.pinEnabled).toBe(false);
    expect(settings.apiKeys.openai.configured).toBe(false);
    expect(controller.isSettingsUnlocked()).toBe(false);
    expect(await configStore.getDecryptedApiKey('openai')).toBeNull();
  });

  it('handles identifySpecimen using disk image fallback and auto-titles only when revealed and untitled', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-5555');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]),
      width: 1280,
      height: 720
    });

    fetchMock.mockResolvedValueOnce(
      makeOpenAIJsonResponse({
        title: 'Table Salt Crystals',
        identification: 'Sodium chloride cubes',
        confidence: 'high',
        summary: 'Tiny shiny cube crystals.',
        coolFacts: ['Salt forms cubic shapes.'],
        lookCloser: ['Check the sharp 90-degree corners.']
      })
    );

    const updated = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
      specimenId: saved.id,
      imageBase64: '',
      mimeType: 'image/jpeg'
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestInit = fetchMock.mock.calls[0][1] as RequestInit;
    const bodyText = String(requestInit.body);
    // Loaded bytes from disk and encoded as base64 in the request
    expect(bodyText).toContain(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]).toString('base64'));
    expect(updated.aiAnalysis?.revealed).toBe(true);
    expect(updated.title).toBe('Table Salt Crystals');
  });

  it('keeps Guess-First specimen unrevealed and untitled when guess is incorrect, and reveals when correct', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-6666');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3, 4]),
      width: 640,
      height: 480
    });

    fetchMock.mockResolvedValueOnce(
      makeOpenAIJsonResponse({
        title: 'Onion Skin Cells',
        identification: 'Plant cells',
        confidence: 'high',
        summary: 'Boxy plant cells.',
        coolFacts: ['Walls give structure.'],
        lookCloser: ['Spot the cell walls.'],
        guessFeedback: 'Good try! Look for repeating brick-like shapes.',
        guessCorrect: false
      })
    );

    const wrongGuess = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
      specimenId: saved.id,
      imageBase64: Buffer.from('cropped').toString('base64'),
      mimeType: 'image/jpeg',
      userGuess: 'fabric'
    });

    expect(wrongGuess.aiAnalysis?.revealed).toBe(false);
    expect(wrongGuess.aiAnalysis?.guessCorrect).toBe(false);
    expect(wrongGuess.title).toBe('');

    fetchMock.mockResolvedValueOnce(
      makeOpenAIJsonResponse({
        title: 'Onion Skin Cells',
        identification: 'Plant cells',
        confidence: 'high',
        summary: 'Boxy plant cells.',
        coolFacts: ['Walls give structure.'],
        lookCloser: ['Spot the cell walls.'],
        guessFeedback: 'Awesome detective work!',
        guessCorrect: true
      })
    );

    const rightGuess = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
      specimenId: saved.id,
      imageBase64: Buffer.from('cropped').toString('base64'),
      mimeType: 'image/jpeg',
      userGuess: 'onion cells'
    });

    expect(rightGuess.aiAnalysis?.revealed).toBe(true);
    expect(rightGuess.aiAnalysis?.guessCorrect).toBe(true);
    expect(rightGuess.title).toBe('Onion Skin Cells');
  });

  it('does not overwrite an existing user title on AI identification', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-7777');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480,
      title: 'My Cool Kitchen Find'
    });

    fetchMock.mockResolvedValueOnce(
      makeOpenAIJsonResponse({
        title: 'Sugar Crystals',
        identification: 'Sucrose',
        confidence: 'medium',
        summary: 'Sweet crystals.',
        coolFacts: [],
        lookCloser: []
      })
    );

    const updated = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
      specimenId: saved.id,
      imageBase64: Buffer.from('abc').toString('base64'),
      mimeType: 'image/jpeg'
    });

    expect(updated.title).toBe('My Cool Kitchen Find');
    expect(updated.aiAnalysis?.title).toBe('Sugar Crystals');
  });

  it('requests macOS camera access via systemPreferences and returns true on other platforms', async () => {
    setup('darwin');
    expect(await ipcMain.invoke<boolean>(IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION)).toBe(true);
    expect(systemPreferences.askForMediaAccess).toHaveBeenCalledWith('camera');

    systemPreferences.askForMediaAccess.mockClear();
    setup('win32');
    expect(await ipcMain.invoke<boolean>(IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION)).toBe(true);
    expect(systemPreferences.askForMediaAccess).not.toHaveBeenCalled();
  });

  it('shows specimen media file in OS folder via shell.showItemInFolder', async () => {
    setup();
    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480
    });

    await ipcMain.invoke(IPC_CHANNELS.SYSTEM_SHOW_ITEM_IN_FOLDER, saved.id);
    expect(shell.showItemInFolder).toHaveBeenCalledWith(storage.resolveMediaPath(saved.fileName));
  });

  it('does not leak unrevealed Guess-First AI analysis in followUpChat', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-8888');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480,
      notes: 'Looks shiny and bumpy.'
    });

    await storage.updateSpecimen(saved.id, {
      aiAnalysis: {
        provider: 'openai',
        model: 'gpt-4o-mini',
        ageLevel: '10-13',
        title: 'Secret Monarch Wing Scale',
        identification: 'Lepidoptera wing scale',
        confidence: 'high',
        summary: 'Overlapping orange butterfly scales.',
        coolFacts: [],
        lookCloser: [],
        revealed: false,
        analyzedAt: new Date().toISOString()
      }
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Look at the color pattern closely!' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const updatedUnrevealed = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
      specimenId: saved.id,
      question: 'Is it alive?'
    });

    const unrevealedBody = String((fetchMock.mock.calls[0][1] as RequestInit).body);
    expect(unrevealedBody).not.toContain('Secret Monarch Wing Scale');
    expect(unrevealedBody).not.toContain('Lepidoptera wing scale');
    expect(unrevealedBody).not.toContain('Overlapping orange butterfly scales.');
    expect(unrevealedBody).toContain('Mystery Specimen');
    expect(unrevealedBody).toContain('Looks shiny and bumpy.');
    expect(updatedUnrevealed.chatHistory).toHaveLength(2);

    // Once revealed, follow-up chat receives the AI title and summary.
    await storage.updateSpecimen(saved.id, {
      aiAnalysis: {
        ...updatedUnrevealed.aiAnalysis!,
        revealed: true
      }
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Yes, those tiny scales overlap like roof tiles!' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
      specimenId: saved.id,
      question: 'How do the scales sit together?'
    });

    const revealedBody = String((fetchMock.mock.calls[1][1] as RequestInit).body);
    expect(revealedBody).toContain('Secret Monarch Wing Scale');
    expect(revealedBody).toContain('Overlapping orange butterfly scales.');
  });

  it('updates language without PIN and forwards locale to AI identify, follow-up, and quest verification', async () => {
    await configStore.setApiKey('openai', 'sk-openai-key-1234');
    await configStore.setActiveProvider('openai');
    await configStore.setPin('1234');
    setup();

    // Updating language is NOT PIN-gated.
    const updatedSettings = await ipcMain.invoke<{ language: string }>(
      IPC_CHANNELS.SETTINGS_UPDATE,
      { language: 'es' }
    );
    expect(updatedSettings.language).toBe('es');

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  title: 'Cristal de sal',
                  identification: 'Cloruro de sodio',
                  confidence: 'high',
                  summary: 'Pequeños cubos brillantes.',
                  coolFacts: ['Forma cubos.'],
                  lookCloser: ['Mira las aristas.']
                })
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const identified = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
      specimenId: saved.id,
      imageBase64: 'AQID',
      mimeType: 'image/jpeg'
    });
    expect(identified.aiAnalysis?.language).toBe('es');
    expect(String((fetchMock.mock.calls[0][1] as RequestInit).body)).toContain('Spanish');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Porque forma cristales cúbicos.' } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await ipcMain.invoke(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
      specimenId: saved.id,
      question: '¿Por qué brilla?'
    });
    expect(String((fetchMock.mock.calls[1][1] as RequestInit).body)).toContain('Spanish');

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  matches: true,
                  feedback: '¡Muy bien!',
                  confidence: 'high'
                })
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await ipcMain.invoke(IPC_CHANNELS.AI_VERIFY_QUEST_STEP, {
      specimenId: saved.id,
      imageBase64: 'AQID',
      mimeType: 'image/jpeg',
      questId: 'kitchen-lab',
      stepId: 'kitchen-crystals'
    });
    const verifyBody = String((fetchMock.mock.calls[2][1] as RequestInit).body);
    expect(verifyBody).toContain('Spanish');
    expect(verifyBody).toContain('Laboratorio de Cocina');
    expect(verifyBody).toContain('sample_objective');
  });

  it('handles AI_LIST_MODELS with PIN gate, fallback when unconfigured, live results, and error fallback', async () => {
    setup();

    // No key configured -> fallback catalog without calling fetch
    const fallbackResult = await ipcMain.invoke<{
      models: Array<{ id: string; label: string }>;
      source: string;
    }>(IPC_CHANNELS.AI_LIST_MODELS, { provider: 'anthropic' });
    expect(fallbackResult.source).toBe('fallback');
    expect(fallbackResult.models.length).toBeGreaterThan(0);
    expect(fetchMock).not.toHaveBeenCalled();

    // PIN gate enforced when PIN enabled and locked
    await configStore.setPin('1234');
    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_LIST_MODELS, { provider: 'anthropic' })
    ).rejects.toThrow(PinRequiredError);

    // Live query using explicit apiKey draft after unlock
    await ipcMain.invoke(IPC_CHANNELS.PIN_VERIFY, '1234');
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [{ id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4 Live' }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const liveResult = await ipcMain.invoke<{
      models: Array<{ id: string; label: string }>;
      source: string;
    }>(IPC_CHANNELS.AI_LIST_MODELS, {
      provider: 'anthropic',
      apiKey: 'sk-ant-live-key'
    });
    expect(liveResult).toEqual({
      models: [{ id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4 Live' }],
      source: 'live'
    });

    // Upstream error falls back gracefully with scrubbed message
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'bad key sk-ant-live-key' } }), {
        status: 401
      })
    );
    const errResult = await ipcMain.invoke<{
      models: Array<{ id: string; label: string }>;
      source: string;
      error?: string;
    }>(IPC_CHANNELS.AI_LIST_MODELS, {
      provider: 'anthropic',
      apiKey: 'sk-ant-live-key'
    });
    expect(errResult.source).toBe('fallback');
    expect(errResult.models.length).toBeGreaterThan(0);
    expect(errResult.error).toBeDefined();
    expect(errResult.error).not.toContain('sk-ant-live-key');
  });

  it('validates malformed IPC payloads, empty follow-up questions, and handles canceled folder dialog', async () => {
    setup();

    await expect(ipcMain.invoke(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, null)).rejects.toThrow(
      'Invalid payload'
    );
    await expect(ipcMain.invoke(IPC_CHANNELS.MEDIA_GET_SPECIMEN, '   ')).rejects.toThrow(
      'Specimen ID is required'
    );
    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
        specimenId: 'spec-1',
        question: '   '
      })
    ).rejects.toThrow('cannot be empty');

    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
        specimenId: 'missing-id',
        imageBase64: 'YWJj',
        mimeType: 'image/jpeg'
      })
    ).rejects.toThrow('Specimen not found');

    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    expect(await ipcMain.invoke(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER)).toBeNull();
  });

  it('handles specimen deletion during in-flight identifySpecimen and followUpChat', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-race');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480
    });

    fetchMock.mockImplementationOnce(async () => {
      await storage.deleteSpecimen(saved.id);
      return makeOpenAIJsonResponse({
        title: 'Deleted',
        identification: 'Gone',
        confidence: 'high',
        summary: 'Too late.',
        coolFacts: [],
        lookCloser: []
      });
    });

    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, {
        specimenId: saved.id,
        imageBase64: 'YWJj',
        mimeType: 'image/jpeg'
      })
    ).rejects.toThrow(/deleted before analysis finished/i);

    const saved2 = await storage.savePhoto({
      imageBytes: new Uint8Array([4, 5, 6]),
      width: 640,
      height: 480
    });

    fetchMock.mockImplementationOnce(async () => {
      await storage.deleteSpecimen(saved2.id);
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Reply' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    await expect(
      ipcMain.invoke(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
        specimenId: saved2.id,
        question: 'Still there?'
      })
    ).rejects.toThrow(/deleted before reply finished/i);
  });

  it('preserves concurrent followUpChat messages and handles AI_TEST_CONNECTION errors cleanly', async () => {
    await configStore.setActiveProvider('openai');
    await configStore.setApiKey('openai', 'sk-test-openai-concurrent');
    setup();

    const saved = await storage.savePhoto({
      imageBytes: new Uint8Array([1, 2, 3]),
      width: 640,
      height: 480
    });

    fetchMock.mockImplementationOnce(async () => {
      await storage.updateSpecimen(saved.id, {
        chatHistory: [
          { id: 'pre-1', role: 'user', content: 'Earlier Q', createdAt: new Date().toISOString() }
        ]
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Fresh reply' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const updated = await ipcMain.invoke<Specimen>(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, {
      specimenId: saved.id,
      question: 'New Q'
    });
    expect(updated.chatHistory.map((m) => m.content)).toEqual(['Earlier Q', 'New Q', 'Fresh reply']);

    // Test connection failure with missing key returns { ok: false, error }
    await configStore.clearApiKey('openai');
    const connFail = await ipcMain.invoke<{ ok: boolean; error?: string }>(
      IPC_CHANNELS.AI_TEST_CONNECTION,
      { provider: 'openai' }
    );
    expect(connFail.ok).toBe(false);
    expect(connFail.error).toBeDefined();

    // Empty live model list falls back gracefully
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [] }), { status: 200 })
    );
    const emptyLive = await ipcMain.invoke<{ source: string; models: unknown[] }>(
      IPC_CHANNELS.AI_LIST_MODELS,
      { provider: 'anthropic', apiKey: 'sk-ant-empty-list' }
    );
    expect(emptyLive.source).toBe('fallback');
    expect(emptyLive.models.length).toBeGreaterThan(0);
  });

  it('requests, persists, and notifies security-scoped bookmarks when choosing workspace in MAS mode', async () => {
    const onWorkspaceBookmark = vi.fn();
    registerIpcHandlers({
      ipcMain,
      configStore,
      storage,
      dialog,
      shell,
      systemPreferences,
      platform: 'darwin',
      isMas: true,
      onWorkspaceBookmark,
      fetchImpl: fetchMock as unknown as typeof fetch
    });

    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [alternateDir],
      bookmarks: ['mas-bookmark-token']
    });

    const chosen = await ipcMain.invoke<{ folderPath: string }>(
      IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER
    );
    expect(chosen?.folderPath).toBe(alternateDir);
    expect(dialog.showOpenDialog).toHaveBeenCalledWith(
      expect.objectContaining({ securityScopedBookmarks: true })
    );
    expect(await configStore.getWorkspaceBookmark()).toBe('mas-bookmark-token');
    expect(onWorkspaceBookmark).toHaveBeenCalledWith('mas-bookmark-token');

    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [alternateDir],
      bookmarks: ['   ']
    });
    await ipcMain.invoke(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER);
    expect(await configStore.getWorkspaceBookmark()).toBeNull();
    expect(onWorkspaceBookmark).toHaveBeenLastCalledWith(undefined);
  });
});
