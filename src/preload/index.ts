import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS, type MaxScopeAPI } from '@shared/ipc';

const api: MaxScopeAPI = {
  // Settings & API keys
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_GET),
  updateSettings: (input, pin) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_UPDATE, input, pin),
  saveApiKey: (input) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_SAVE_API_KEY, input),
  clearApiKey: (input) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS_CLEAR_API_KEY, input),

  // Parent / Teacher PIN
  verifyPin: (pin) => ipcRenderer.invoke(IPC_CHANNELS.PIN_VERIFY, pin),
  lockSettings: () => ipcRenderer.invoke(IPC_CHANNELS.PIN_LOCK),
  enablePin: (input) => ipcRenderer.invoke(IPC_CHANNELS.PIN_ENABLE, input),
  disablePin: (currentPin) => ipcRenderer.invoke(IPC_CHANNELS.PIN_DISABLE, currentPin),
  resetPinAndClearKeys: () => ipcRenderer.invoke(IPC_CHANNELS.PIN_RESET_AND_CLEAR_KEYS),

  // Workspace & OS helpers
  getWorkspaceInfo: () => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_GET_INFO),
  chooseWorkspaceFolder: (pin) => ipcRenderer.invoke(IPC_CHANNELS.WORKSPACE_CHOOSE_FOLDER, pin),
  requestCameraPermission: () => ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_REQUEST_CAMERA_PERMISSION),
  showItemInFolder: (specimenId) =>
    ipcRenderer.invoke(IPC_CHANNELS.SYSTEM_SHOW_ITEM_IN_FOLDER, specimenId),

  // Media / Specimens CRUD
  savePhoto: (input) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SAVE_PHOTO, input),
  saveVideo: (input) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_SAVE_VIDEO, input),
  listSpecimens: (filter) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_LIST_SPECIMENS, filter),
  getSpecimen: (id) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_GET_SPECIMEN, id),
  updateSpecimen: (id, patch) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_UPDATE_SPECIMEN, id, patch),
  deleteSpecimen: (id) => ipcRenderer.invoke(IPC_CHANNELS.MEDIA_DELETE_SPECIMEN, id),

  // AI Discovery
  identifySpecimen: (input) => ipcRenderer.invoke(IPC_CHANNELS.AI_IDENTIFY_SPECIMEN, input),
  followUpChat: (input) => ipcRenderer.invoke(IPC_CHANNELS.AI_FOLLOW_UP_CHAT, input),
  verifyQuestStep: (input) => ipcRenderer.invoke(IPC_CHANNELS.AI_VERIFY_QUEST_STEP, input),
  testConnection: (input) => ipcRenderer.invoke(IPC_CHANNELS.AI_TEST_CONNECTION, input),
  listModels: (input) => ipcRenderer.invoke(IPC_CHANNELS.AI_LIST_MODELS, input),

  // Quests
  listQuests: () => ipcRenderer.invoke(IPC_CHANNELS.QUESTS_LIST),
  saveCustomQuest: (input) => ipcRenderer.invoke(IPC_CHANNELS.QUESTS_SAVE_CUSTOM, input),
  deleteCustomQuest: (questId) => ipcRenderer.invoke(IPC_CHANNELS.QUESTS_DELETE_CUSTOM, questId),
  setQuestStepCompletion: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.QUESTS_SET_STEP_COMPLETION, input)
};

contextBridge.exposeInMainWorld('maxScope', api);
