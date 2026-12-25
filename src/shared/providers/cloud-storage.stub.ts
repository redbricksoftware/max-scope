import { NotImplementedError } from '../errors';
import type { Quest, QuestWithProgress, Specimen, WorkspaceInfo } from '../types';
import type {
  CustomQuestInput,
  QuestCompletionInput,
  SavePhotoInput,
  SaveVideoInput,
  SpecimenFilter,
  SpecimenPatch,
  StorageProvider
} from './storage';

const CLOUD_STORAGE_STUB_MESSAGE =
  'CloudStorageProvider is reserved for a future hosted offering';

export class CloudStorageProvider implements StorageProvider {
  readonly kind = 'cloud' as const;

  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async setWorkspaceFolder(_folderPath: string): Promise<WorkspaceInfo> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async savePhoto(_input: SavePhotoInput): Promise<Specimen> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async saveVideo(_input: SaveVideoInput): Promise<Specimen> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async listSpecimens(_filter?: SpecimenFilter): Promise<Specimen[]> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async getSpecimen(_id: string): Promise<Specimen | null> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async updateSpecimen(_id: string, _patch: SpecimenPatch): Promise<Specimen> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async deleteSpecimen(_id: string): Promise<void> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async listQuests(): Promise<QuestWithProgress[]> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async saveCustomQuest(_quest: CustomQuestInput): Promise<Quest> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async deleteCustomQuest(_questId: string): Promise<void> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }

  async setQuestStepCompletion(_input: QuestCompletionInput): Promise<QuestWithProgress> {
    throw new NotImplementedError(CLOUD_STORAGE_STUB_MESSAGE);
  }
}
