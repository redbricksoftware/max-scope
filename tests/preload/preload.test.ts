import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS, type MaxScopeAPI } from '@shared/ipc';

const exposeInMainWorld = vi.fn();
const invoke = vi.fn().mockResolvedValue('ok');

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld
  },
  ipcRenderer: {
    invoke
  }
}));

describe('preload/index.ts', () => {
  let api: MaxScopeAPI;

  beforeEach(async () => {
    vi.resetModules();
    exposeInMainWorld.mockClear();
    invoke.mockClear();
    await import('../../src/preload/index');
    expect(exposeInMainWorld).toHaveBeenCalledTimes(1);
    expect(exposeInMainWorld.mock.calls[0][0]).toBe('maxScope');
    api = exposeInMainWorld.mock.calls[0][1] as MaxScopeAPI;
  });

  it('forwards every window.maxScope method to the matching IPC channel with all arguments', async () => {
    const cases: Array<[string, () => Promise<unknown>, unknown[]]> = [
      [IPC_CHANNELS.SETTINGS_GET, () => api.getSettings(), []],
      [
        IPC_CHANNELS.SETTINGS_UPDATE,
        () => api.updateSettings({ ageLevel: '6-9' }, '1234'),
        [{ ageLevel: '6-9' }, '1234']
      ],
      [
        IPC_CHANNELS.SETTINGS_SAVE_API_KEY,
        () => api.saveApiKey({ provider: 'anthropic', apiKey: 'sk-ant-1', pin: '1234' }),
        [{ provider: 'anthropic', apiKey: 'sk-ant-1', pin: '1234' }]
      ],
      [
        IPC_CHANNELS.SETTINGS_CLEAR_API_KEY,
        () => api.clearApiKey({ provider: 'gemini', pin: '1234' }),
        [{ provider: 'gemini', pin: '1234' }]
      ],
      [IPC_CHANNELS.PIN_VERIFY, () => api.verifyPin('2468'), ['2468']],
      [IPC_CHANNELS.PIN_LOCK, () => api.lockSettings(), []],
      [
        IPC_CHANNELS.PIN_ENABLE,
        () => api.enablePin({ newPin: '5678', currentPin: '1234' }),
        [{ newPin: '5678', currentPin: '1234' }]
      ],
      [IPC_CHANNELS.PIN_DISABLE, () => api.disablePin('5678'), ['5678']],
      [IPC_CHANNELS.PIN_RESET_AND_CLEAR_KEYS, () => api.resetPinAndClearKeys(), []],
      [IPC_CHANNELS.WORKSPACE_GET_INFO, () => api.getWorkspaceInfo(), []],
      [
        IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER,
        () => api.chooseWorkspaceFolder('5678'),
        ['5678']
      ],
      [IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION, () => api.requestCameraPermission(), []],
      [IPC_CHANNELS.SYSTEM_SHOW_ITEM_IN_FOLDER, () => api.showItemInFolder('spec-1'), ['spec-1']],
      [
        IPC_CHANNELS.MEDIA_SAVE_PHOTO,
        () => api.savePhoto({ imageBytes: new Uint8Array([1]), width: 10, height: 10 }),
        [{ imageBytes: new Uint8Array([1]), width: 10, height: 10 }]
      ],
      [
        IPC_CHANNELS.MEDIA_SAVE_VIDEO,
        () =>
          api.saveVideo({
            videoBytes: new Uint8Array([2]),
            mimeType: 'video/webm',
            width: 10,
            height: 10,
            durationMs: 100
          }),
        [
          {
            videoBytes: new Uint8Array([2]),
            mimeType: 'video/webm',
            width: 10,
            height: 10,
            durationMs: 100
          }
        ]
      ],
      [
        IPC_CHANNELS.MEDIA_LIST_SPECIMENS,
        () => api.listSpecimens({ type: 'photo' }),
        [{ type: 'photo' }]
      ],
      [IPC_CHANNELS.MEDIA_GET_SPECIMEN, () => api.getSpecimen('spec-1'), ['spec-1']],
      [
        IPC_CHANNELS.MEDIA_UPDATE_SPECIMEN,
        () => api.updateSpecimen('spec-1', { title: 'Leaf' }),
        ['spec-1', { title: 'Leaf' }]
      ],
      [IPC_CHANNELS.MEDIA_DELETE_SPECIMEN, () => api.deleteSpecimen('spec-1'), ['spec-1']],
      [
        IPC_CHANNELS.AI_IDENTIFY_SPECIMEN,
        () =>
          api.identifySpecimen({
            specimenId: 'spec-1',
            imageBase64: 'YWJj',
            mimeType: 'image/jpeg'
          }),
        [{ specimenId: 'spec-1', imageBase64: 'YWJj', mimeType: 'image/jpeg' }]
      ],
      [
        IPC_CHANNELS.AI_FOLLOW_UP_CHAT,
        () => api.followUpChat({ specimenId: 'spec-1', question: 'Why?' }),
        [{ specimenId: 'spec-1', question: 'Why?' }]
      ],
      [
        IPC_CHANNELS.AI_VERIFY_QUEST_STEP,
        () =>
          api.verifyQuestStep({
            specimenId: 'spec-1',
            imageBase64: 'YWJj',
            mimeType: 'image/jpeg',
            questId: 'q1',
            stepId: 's1'
          }),
        [
          {
            specimenId: 'spec-1',
            imageBase64: 'YWJj',
            mimeType: 'image/jpeg',
            questId: 'q1',
            stepId: 's1'
          }
        ]
      ],
      [
        IPC_CHANNELS.AI_TEST_CONNECTION,
        () => api.testConnection({ provider: 'openai', pin: '1234' }),
        [{ provider: 'openai', pin: '1234' }]
      ],
      [
        IPC_CHANNELS.AI_LIST_MODELS,
        () => api.listModels({ provider: 'gemini', pin: '1234' }),
        [{ provider: 'gemini', pin: '1234' }]
      ],
      [IPC_CHANNELS.QUESTS_LIST, () => api.listQuests(), []],
      [
        IPC_CHANNELS.QUESTS_SAVE_CUSTOM,
        () =>
          api.saveCustomQuest({
            title: 'Rocks',
            description: 'Find rocks',
            badgeEmoji: '🪨',
            badgeLabel: 'Geologist',
            steps: [{ prompt: 'Find granite', hint: 'Speckled' }]
          }),
        [
          {
            title: 'Rocks',
            description: 'Find rocks',
            badgeEmoji: '🪨',
            badgeLabel: 'Geologist',
            steps: [{ prompt: 'Find granite', hint: 'Speckled' }]
          }
        ]
      ],
      [IPC_CHANNELS.QUESTS_DELETE_CUSTOM, () => api.deleteCustomQuest('custom-1'), ['custom-1']],
      [
        IPC_CHANNELS.QUESTS_SET_STEP_COMPLETION,
        () => api.setQuestStepCompletion({ questId: 'q1', stepId: 's1', completed: true }),
        [{ questId: 'q1', stepId: 's1', completed: true }]
      ]
    ];

    expect(cases).toHaveLength(Object.keys(IPC_CHANNELS).length);

    for (const [channel, call, args] of cases) {
      invoke.mockClear();
      await call();
      expect(invoke).toHaveBeenCalledWith(channel, ...args);
    }
  });
});
