import type {
  AIConfidence,
  AIModelOption,
  AgeLevel,
  AppSettingsView,
  BYOKProviderKind,
  Quest,
  QuestWithProgress,
  Specimen,
  SupportedLocale,
  WorkspaceInfo
} from './types';
import type {
  CustomQuestInput,
  QuestCompletionInput,
  SavePhotoInput,
  SaveVideoInput,
  SpecimenFilter,
  SpecimenPatch
} from './providers/storage';

export const IPC_CHANNELS = {
  // Settings & AI Keys
  SETTINGS_GET: 'settings:get',
  SETTINGS_UPDATE: 'settings:update',
  SETTINGS_SAVE_API_KEY: 'settings:saveApiKey',
  SETTINGS_CLEAR_API_KEY: 'settings:clearApiKey',

  // Parent / Teacher PIN
  PIN_VERIFY: 'pin:verify',
  PIN_LOCK: 'pin:lock',
  PIN_ENABLE: 'pin:enable',
  PIN_DISABLE: 'pin:disable',
  PIN_RESET_AND_CLEAR_KEYS: 'pin:resetAndClearKeys',

  // Workspace & OS
  WORKSPACE_GET_INFO: 'workspace:getInfo',
  WORKSPACE_CHOOSE_FOLDER: 'workspace:chooseFolder',
  SYSTEM_REQUEST_CAMERA_PERMISSION: 'system:requestCameraPermission',
  SYSTEM_SHOW_ITEM_IN_FOLDER: 'system:showItemInFolder',

  // Media / Specimens CRUD
  MEDIA_SAVE_PHOTO: 'media:savePhoto',
  MEDIA_SAVE_VIDEO: 'media:saveVideo',
  MEDIA_LIST_SPECIMENS: 'media:listSpecimens',
  MEDIA_GET_SPECIMEN: 'media:getSpecimen',
  MEDIA_UPDATE_SPECIMEN: 'media:updateSpecimen',
  MEDIA_DELETE_SPECIMEN: 'media:deleteSpecimen',

  // AI Discovery
  AI_IDENTIFY_SPECIMEN: 'ai:identifySpecimen',
  AI_FOLLOW_UP_CHAT: 'ai:followUpChat',
  AI_VERIFY_QUEST_STEP: 'ai:verifyQuestStep',
  AI_TEST_CONNECTION: 'ai:testConnection',
  AI_LIST_MODELS: 'ai:listModels',

  // Quests CRUD & Progress
  QUESTS_LIST: 'quests:list',
  QUESTS_SAVE_CUSTOM: 'quests:saveCustom',
  QUESTS_DELETE_CUSTOM: 'quests:deleteCustom',
  QUESTS_SET_STEP_COMPLETION: 'quests:setStepCompletion'
} as const;

export interface SettingsUpdateInput {
  ageLevel?: AgeLevel;
  language?: SupportedLocale;
  activeProvider?: BYOKProviderKind;
  models?: Partial<Record<BYOKProviderKind, string>>;
}

export interface SaveApiKeyInput {
  provider: BYOKProviderKind;
  apiKey: string;
  pin?: string;
}

export interface ClearApiKeyInput {
  provider: BYOKProviderKind;
  pin?: string;
}

export interface PinEnableInput {
  newPin: string;
  currentPin?: string;
}

export interface IdentifySpecimenIpcInput {
  specimenId: string;
  imageBase64: string;
  mimeType: string;
  ageLevel?: AgeLevel;
  locale?: SupportedLocale;
  userGuess?: string;
  revealImmediately?: boolean;
}

export interface FollowUpChatIpcInput {
  specimenId: string;
  question: string;
  ageLevel?: AgeLevel;
  locale?: SupportedLocale;
  imageBase64?: string;
  mimeType?: string;
}

export interface VerifyQuestStepIpcInput {
  specimenId: string;
  imageBase64: string;
  mimeType: string;
  questId: string;
  stepId: string;
  ageLevel?: AgeLevel;
  locale?: SupportedLocale;
}

export interface VerifyQuestStepIpcResult {
  matches: boolean;
  feedback: string;
  confidence: AIConfidence;
  quest?: QuestWithProgress;
}

export interface TestConnectionIpcInput {
  provider: BYOKProviderKind;
  model?: string;
  apiKey?: string;
  pin?: string;
}

export interface ListModelsIpcInput {
  provider: BYOKProviderKind;
  apiKey?: string;
  pin?: string;
}

export interface ListModelsIpcResult {
  models: AIModelOption[];
  source: 'live' | 'fallback';
  error?: string;
}

export interface MaxScopeAPI {
  // Settings & API keys
  getSettings(): Promise<AppSettingsView>;
  updateSettings(input: SettingsUpdateInput, pin?: string): Promise<AppSettingsView>;
  saveApiKey(input: SaveApiKeyInput): Promise<AppSettingsView>;
  clearApiKey(input: ClearApiKeyInput): Promise<AppSettingsView>;

  // Parent / Teacher PIN
  verifyPin(pin: string): Promise<boolean>;
  lockSettings(): Promise<void>;
  enablePin(input: PinEnableInput): Promise<AppSettingsView>;
  disablePin(currentPin: string): Promise<AppSettingsView>;
  resetPinAndClearKeys(): Promise<AppSettingsView>;

  // Workspace & OS helpers
  getWorkspaceInfo(): Promise<WorkspaceInfo>;
  chooseWorkspaceFolder(pin?: string): Promise<WorkspaceInfo | null>;
  requestCameraPermission(): Promise<boolean>;
  showItemInFolder(specimenId: string): Promise<void>;

  // Media / Specimens CRUD
  savePhoto(input: SavePhotoInput): Promise<Specimen>;
  saveVideo(input: SaveVideoInput): Promise<Specimen>;
  listSpecimens(filter?: SpecimenFilter): Promise<Specimen[]>;
  getSpecimen(id: string): Promise<Specimen | null>;
  updateSpecimen(id: string, patch: SpecimenPatch): Promise<Specimen>;
  deleteSpecimen(id: string): Promise<void>;

  // AI Discovery
  identifySpecimen(input: IdentifySpecimenIpcInput): Promise<Specimen>;
  followUpChat(input: FollowUpChatIpcInput): Promise<Specimen>;
  verifyQuestStep(input: VerifyQuestStepIpcInput): Promise<VerifyQuestStepIpcResult>;
  testConnection(input: TestConnectionIpcInput): Promise<{ ok: boolean; error?: string }>;
  listModels(input: ListModelsIpcInput): Promise<ListModelsIpcResult>;

  // Quests
  listQuests(): Promise<QuestWithProgress[]>;
  saveCustomQuest(input: CustomQuestInput): Promise<Quest>;
  deleteCustomQuest(questId: string): Promise<void>;
  setQuestStepCompletion(input: QuestCompletionInput): Promise<QuestWithProgress>;
}
