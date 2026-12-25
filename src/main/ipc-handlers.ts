import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PinRequiredError } from '@shared/errors';
import { curateProviderModels } from '@shared/model-catalog';
import {
  IPC_CHANNELS,
  type ClearApiKeyInput,
  type FollowUpChatIpcInput,
  type IdentifySpecimenIpcInput,
  type ListModelsIpcInput,
  type ListModelsIpcResult,
  type PinEnableInput,
  type SaveApiKeyInput,
  type SettingsUpdateInput,
  type TestConnectionIpcInput,
  type VerifyQuestStepIpcInput,
  type VerifyQuestStepIpcResult
} from '@shared/ipc';
import type {
  CustomQuestInput,
  QuestCompletionInput,
  SavePhotoInput,
  SaveVideoInput,
  SpecimenFilter,
  SpecimenPatch
} from '@shared/providers/storage';
import {
  FALLBACK_MODELS,
  type AIAnalysis,
  type BYOKProviderKind,
  type ChatMessage,
  type Specimen,
  type WorkspaceInfo
} from '@shared/types';
import { createAIProvider } from './ai/factory';
import type { ConfigStore } from './config-store';
import type { LocalStorageProvider } from './local-storage';

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ): void;
  removeHandler?(channel: string): void;
}

export interface DialogLike {
  showOpenDialog(options: {
    title?: string;
    properties?: Array<'openDirectory' | 'createDirectory'>;
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface ShellLike {
  showItemInFolder(fullPath: string): void;
}

export interface SystemPreferencesLike {
  askForMediaAccess(mediaType: 'camera' | 'microphone' | 'screen'): Promise<boolean>;
}

export interface IpcHandlerDeps {
  ipcMain: IpcMainLike;
  configStore: ConfigStore;
  storage: LocalStorageProvider;
  dialog: DialogLike;
  shell: ShellLike;
  systemPreferences?: SystemPreferencesLike;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
}

export interface IpcController {
  unlockSettings(pin: string): Promise<boolean>;
  lockSettings(): void;
  isSettingsUnlocked(): boolean;
}

async function resolveImagePayload(
  storage: LocalStorageProvider,
  specimen: Specimen,
  providedBase64: string | undefined,
  providedMimeType: string | undefined
): Promise<{ imageBase64: string; mimeType: string }> {
  const trimmed = providedBase64?.trim() ?? '';
  if (trimmed.length > 0) {
    return {
      imageBase64: trimmed,
      mimeType: providedMimeType?.trim() || specimen.mimeType
    };
  }

  const filePath = storage.resolveMediaPath(specimen.fileName);
  const bytes = await readFile(filePath);
  return {
    imageBase64: bytes.toString('base64'),
    mimeType: specimen.mimeType
  };
}

/**
 * Registers all Max-Scope IPC handlers and enforces Parent/Teacher PIN gating
 * for privileged settings, API key, and workspace actions.
 */
export function registerIpcHandlers(deps: IpcHandlerDeps): IpcController {
  const {
    ipcMain,
    configStore,
    storage,
    dialog,
    shell,
    systemPreferences,
    platform = process.platform,
    fetchImpl = fetch
  } = deps;

  let settingsUnlocked = false;

  const register = (channel: string, handler: (...args: unknown[]) => unknown): void => {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (_event, ...args) => handler(...args));
  };

  const requirePin = async (pin?: string): Promise<void> => {
    const pinEnabled = await configStore.isPinEnabled();
    if (!pinEnabled) {
      return;
    }

    if (typeof pin === 'string' && pin.length > 0) {
      const valid = await configStore.verifyPin(pin);
      if (!valid) {
        throw new PinRequiredError('Incorrect Parent/Teacher PIN.');
      }
      return;
    }

    if (!settingsUnlocked) {
      throw new PinRequiredError();
    }
  };

  const unlockSettings = async (pin: string): Promise<boolean> => {
    const valid = await configStore.verifyPin(pin);
    if (valid) {
      settingsUnlocked = true;
    }
    return valid;
  };

  const lockSettings = (): void => {
    settingsUnlocked = false;
  };

  // Settings & AI Keys
  register(IPC_CHANNELS.SETTINGS_GET, () => configStore.getSettingsView());

  register(IPC_CHANNELS.SETTINGS_UPDATE, async (input: unknown, pin?: unknown) => {
    const payload = (input ?? {}) as SettingsUpdateInput;
    const modifiesProtectedSettings =
      payload.activeProvider !== undefined || payload.models !== undefined;

    if (modifiesProtectedSettings) {
      await requirePin(typeof pin === 'string' ? pin : undefined);
    }

    if (payload.ageLevel !== undefined) {
      await configStore.setAgeLevel(payload.ageLevel);
    }
    if (payload.activeProvider !== undefined) {
      await configStore.setActiveProvider(payload.activeProvider);
    }
    if (payload.models) {
      for (const [provider, model] of Object.entries(payload.models) as Array<
        [BYOKProviderKind, string | undefined]
      >) {
        if (model !== undefined) {
          await configStore.setModelOverride(provider, model);
        }
      }
    }

    return configStore.getSettingsView();
  });

  register(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, async (input: unknown) => {
    const payload = input as SaveApiKeyInput;
    await requirePin(payload.pin);
    return configStore.setApiKey(payload.provider, payload.apiKey);
  });

  register(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY, async (input: unknown) => {
    const payload = input as ClearApiKeyInput;
    await requirePin(payload.pin);
    return configStore.clearApiKey(payload.provider);
  });

  // Parent / Teacher PIN
  register(IPC_CHANNELS.PIN_VERIFY, (pin: unknown) =>
    unlockSettings(typeof pin === 'string' ? pin : '')
  );

  register(IPC_CHANNELS.PIN_LOCK, () => {
    lockSettings();
  });

  register(IPC_CHANNELS.PIN_ENABLE, async (input: unknown) => {
    const payload = input as PinEnableInput;
    if (await configStore.isPinEnabled()) {
      await requirePin(payload.currentPin);
    }
    const updated = await configStore.setPin(payload.newPin);
    settingsUnlocked = true;
    return updated;
  });

  register(IPC_CHANNELS.PIN_DISABLE, async (currentPin: unknown) => {
    const updated = await configStore.disablePin(typeof currentPin === 'string' ? currentPin : '');
    settingsUnlocked = false;
    return updated;
  });

  register(IPC_CHANNELS.PIN_RESET_AND_CLEAR_KEYS, async () => {
    await configStore.resetPinAndClearKeys();
    settingsUnlocked = false;
    return configStore.getSettingsView();
  });

  // Workspace & OS
  register(IPC_CHANNELS.WORKSPACE_GET_INFO, () => storage.getWorkspaceInfo());

  register(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER, async (pin?: unknown): Promise<WorkspaceInfo | null> => {
    await requirePin(typeof pin === 'string' ? pin : undefined);
    const result = await dialog.showOpenDialog({
      title: 'Choose Max-Scope Workspace Folder',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }

    const nextInfo = await storage.setWorkspaceFolder(result.filePaths[0]);
    await configStore.setWorkspaceFolder(nextInfo.folderPath);
    return nextInfo;
  });

  register(IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION, async () => {
    if (platform === 'darwin' && systemPreferences) {
      return systemPreferences.askForMediaAccess('camera');
    }
    return true;
  });

  register(IPC_CHANNELS.SYSTEM_SHOW_ITEM_IN_FOLDER, async (specimenId: unknown) => {
    const id = String(specimenId);
    const specimen = await storage.getSpecimen(id);
    if (!specimen) {
      throw new Error(`Specimen not found: ${id}`);
    }
    shell.showItemInFolder(storage.resolveMediaPath(specimen.fileName));
  });

  // Media / Specimens CRUD
  register(IPC_CHANNELS.MEDIA_SAVE_PHOTO, (input: unknown) =>
    storage.savePhoto(input as SavePhotoInput)
  );
  register(IPC_CHANNELS.MEDIA_SAVE_VIDEO, (input: unknown) =>
    storage.saveVideo(input as SaveVideoInput)
  );
  register(IPC_CHANNELS.MEDIA_LIST_SPECIMENS, (filter?: unknown) =>
    storage.listSpecimens(filter as SpecimenFilter | undefined)
  );
  register(IPC_CHANNELS.MEDIA_GET_SPECIMEN, (id: unknown) =>
    storage.getSpecimen(String(id))
  );
  register(IPC_CHANNELS.MEDIA_UPDATE_SPECIMEN, (id: unknown, patch: unknown) =>
    storage.updateSpecimen(String(id), patch as SpecimenPatch)
  );
  register(IPC_CHANNELS.MEDIA_DELETE_SPECIMEN, (id: unknown) =>
    storage.deleteSpecimen(String(id))
  );

  // AI Discovery
  register(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, async (input: unknown): Promise<Specimen> => {
    const payload = input as IdentifySpecimenIpcInput;
    const specimen = await storage.getSpecimen(payload.specimenId);
    if (!specimen) {
      throw new Error(`Specimen not found: ${payload.specimenId}`);
    }

    const settings = await configStore.getSettingsView();
    const providerKind = settings.activeProvider;
    const model = settings.models[providerKind];
    const apiKey = await configStore.getDecryptedApiKey(providerKind);
    const provider = createAIProvider(providerKind, apiKey, model, fetchImpl);

    const { imageBase64, mimeType } = await resolveImagePayload(
      storage,
      specimen,
      payload.imageBase64,
      payload.mimeType
    );

    const ageLevel = payload.ageLevel ?? settings.ageLevel;
    const userGuess = payload.userGuess?.trim() || undefined;
    const result = await provider.identifySpecimen({
      imageBase64,
      mimeType,
      ageLevel,
      ...(userGuess ? { userGuess } : {})
    });

    const revealed =
      payload.revealImmediately === true || !userGuess || Boolean(result.guessCorrect);

    const aiAnalysis: AIAnalysis = {
      provider: providerKind,
      model,
      ageLevel,
      title: result.title,
      identification: result.identification,
      confidence: result.confidence,
      summary: result.summary,
      coolFacts: result.coolFacts,
      lookCloser: result.lookCloser,
      ...(userGuess ? { userGuess } : {}),
      ...(result.guessFeedback !== undefined ? { guessFeedback: result.guessFeedback } : {}),
      ...(result.guessCorrect !== undefined ? { guessCorrect: result.guessCorrect } : {}),
      revealed,
      analyzedAt: new Date().toISOString()
    };

    const shouldAutoTitle =
      revealed && !specimen.title.trim() && result.title.trim().length > 0;

    return storage.updateSpecimen(specimen.id, {
      aiAnalysis,
      ...(shouldAutoTitle ? { title: result.title.trim() } : {})
    });
  });

  register(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, async (input: unknown): Promise<Specimen> => {
    const payload = input as FollowUpChatIpcInput;
    const specimen = await storage.getSpecimen(payload.specimenId);
    if (!specimen) {
      throw new Error(`Specimen not found: ${payload.specimenId}`);
    }

    const settings = await configStore.getSettingsView();
    const providerKind = settings.activeProvider;
    const apiKey = await configStore.getDecryptedApiKey(providerKind);
    const provider = createAIProvider(providerKind, apiKey, settings.models[providerKind], fetchImpl);

    const ageLevel = payload.ageLevel ?? settings.ageLevel;
    const isRevealed = specimen.aiAnalysis?.revealed === true;
    const specimenTitle = isRevealed
      ? specimen.title.trim() || specimen.aiAnalysis!.title
      : specimen.title.trim() || 'Mystery Specimen';
    const analysisSummary = isRevealed
      ? specimen.aiAnalysis!.summary
      : specimen.notes.trim() || 'Observed under the microscope.';

    const question = payload.question.trim();
    const response = await provider.followUpChat({
      specimenTitle,
      analysisSummary,
      history: specimen.chatHistory,
      question,
      ageLevel,
      ...(payload.imageBase64?.trim()
        ? {
            imageBase64: payload.imageBase64.trim(),
            mimeType: payload.mimeType?.trim() || specimen.mimeType
          }
        : {})
    });

    const now = new Date().toISOString();
    const userMessage: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: question,
      createdAt: now
    };
    const assistantMessage: ChatMessage = {
      id: randomUUID(),
      role: 'assistant',
      content: response.reply,
      createdAt: new Date().toISOString()
    };

    return storage.updateSpecimen(specimen.id, {
      chatHistory: [...specimen.chatHistory, userMessage, assistantMessage]
    });
  });

  register(
    IPC_CHANNELS.AI_VERIFY_QUEST_STEP,
    async (input: unknown): Promise<VerifyQuestStepIpcResult> => {
      const payload = input as VerifyQuestStepIpcInput;
      const specimen = await storage.getSpecimen(payload.specimenId);
      if (!specimen) {
        throw new Error(`Specimen not found: ${payload.specimenId}`);
      }

      const quests = await storage.listQuests();
      const quest = quests.find((item) => item.id === payload.questId);
      if (!quest) {
        throw new Error(`Quest not found: ${payload.questId}`);
      }
      const step = quest.steps.find((item) => item.id === payload.stepId);
      if (!step) {
        throw new Error(`Quest step not found: ${payload.stepId}`);
      }

      const settings = await configStore.getSettingsView();
      const providerKind = settings.activeProvider;
      const apiKey = await configStore.getDecryptedApiKey(providerKind);
      const provider = createAIProvider(
        providerKind,
        apiKey,
        settings.models[providerKind],
        fetchImpl
      );

      const { imageBase64, mimeType } = await resolveImagePayload(
        storage,
        specimen,
        payload.imageBase64,
        payload.mimeType
      );

      const result = await provider.verifyQuestStep({
        imageBase64,
        mimeType,
        questTitle: quest.title,
        stepPrompt: step.prompt,
        ageLevel: payload.ageLevel ?? settings.ageLevel
      });

      if (!result.matches) {
        return {
          matches: false,
          feedback: result.feedback,
          confidence: result.confidence
        };
      }

      const latest = await storage.getSpecimen(specimen.id);
      if (!latest) {
        return {
          matches: true,
          feedback: result.feedback,
          confidence: result.confidence
        };
      }

      const updatedQuest = await storage.setQuestStepCompletion({
        questId: payload.questId,
        stepId: payload.stepId,
        completed: true,
        specimenId: latest.id,
        verifiedByAI: true
      });

      const alreadyLinked = latest.questLinks.some(
        (link) => link.questId === payload.questId && link.stepId === payload.stepId
      );
      if (!alreadyLinked) {
        await storage.updateSpecimen(latest.id, {
          questLinks: [
            ...latest.questLinks,
            { questId: payload.questId, stepId: payload.stepId }
          ]
        });
      }

      return {
        matches: true,
        feedback: result.feedback,
        confidence: result.confidence,
        quest: updatedQuest
      };
    }
  );

  register(IPC_CHANNELS.AI_TEST_CONNECTION, async (input: unknown) => {
    const payload = input as TestConnectionIpcInput;
    await requirePin(payload.pin);

    const settings = await configStore.getSettingsView();
    const apiKey =
      payload.apiKey?.trim() || (await configStore.getDecryptedApiKey(payload.provider));
    const model = payload.model?.trim() || settings.models[payload.provider];

    try {
      const provider = createAIProvider(payload.provider, apiKey, model, fetchImpl);
      return await provider.testConnection();
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Connection test failed.'
      };
    }
  });

  register(IPC_CHANNELS.AI_LIST_MODELS, async (input: unknown): Promise<ListModelsIpcResult> => {
    const payload = input as ListModelsIpcInput;
    await requirePin(payload.pin);

    const fallback = [...FALLBACK_MODELS[payload.provider]];
    const settings = await configStore.getSettingsView();
    const apiKey =
      payload.apiKey?.trim() || (await configStore.getDecryptedApiKey(payload.provider));
    if (!apiKey) {
      return { models: fallback, source: 'fallback' };
    }

    try {
      const provider = createAIProvider(
        payload.provider,
        apiKey,
        settings.models[payload.provider],
        fetchImpl
      );
      const rawModels = await provider.listModels();
      const models = curateProviderModels(payload.provider, rawModels);
      if (models.length === 0) {
        return { models: fallback, source: 'fallback' };
      }
      return { models, source: 'live' };
    } catch (error) {
      return {
        models: fallback,
        source: 'fallback',
        error: error instanceof Error ? error.message : 'Could not fetch models.'
      };
    }
  });

  // Quests CRUD & Progress
  register(IPC_CHANNELS.QUESTS_LIST, () => storage.listQuests());
  register(IPC_CHANNELS.QUESTS_SAVE_CUSTOM, (input: unknown) =>
    storage.saveCustomQuest(input as CustomQuestInput)
  );
  register(IPC_CHANNELS.QUESTS_DELETE_CUSTOM, (questId: unknown) =>
    storage.deleteCustomQuest(String(questId))
  );
  register(IPC_CHANNELS.QUESTS_SET_STEP_COMPLETION, (input: unknown) =>
    storage.setQuestStepCompletion(input as QuestCompletionInput)
  );

  return {
    unlockSettings,
    lockSettings,
    isSettingsUnlocked: () => settingsUnlocked
  };
}
