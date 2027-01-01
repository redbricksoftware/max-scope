import {
  BUILT_IN_QUEST_IDS,
  STARTER_QUESTS,
  getSpecimenDisplayTitle,
  toQuestWithProgress,
  type CustomQuestInput,
  type Quest,
  type QuestCompletionInput,
  type QuestStepProgress,
  type QuestWithProgress,
  type SavePhotoInput,
  type SaveVideoInput,
  type Specimen,
  type SpecimenFilter,
  type SpecimenPatch,
  type StorageProvider,
  type WorkspaceInfo
} from '@max-scope/core';
import {
  basenameUri,
  generateUuid,
  joinUri,
  normalizeDirUri,
  type FileSystemAdapter
} from './adapters';

const DATA_FILE_NAME = 'max-scope-data.json';
const CORRUPT_BACKUP_SUFFIX = '.corrupt.bak';
const MEDIA_DIR_NAME = 'media';
const DATA_VERSION = 1;

interface PersistedWorkspaceData {
  version: typeof DATA_VERSION;
  specimens: Specimen[];
  customQuests: Quest[];
  questProgress: Record<string, Record<string, QuestStepProgress>>;
}

export interface WorkspaceSummarySpecimen {
  id: string;
  type: Specimen['type'];
  displayTitle: string;
  createdAt: string;
  notes: string;
  revealed: boolean;
}

export interface WorkspaceSummary {
  version: typeof DATA_VERSION;
  workspacePath: string;
  workspaceName: string;
  exportedAt: string;
  specimenCount: number;
  photoCount: number;
  videoCount: number;
  aiIdentifiedCount: number;
  questCount: number;
  completedQuestCount: number;
  completedStepCount: number;
  specimens: WorkspaceSummarySpecimen[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`
  ].join('_');
}

function videoExtensionForMimeType(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes('mp4')) {
    return '.mp4';
  }
  if (normalized.includes('quicktime') || normalized.includes('mov')) {
    return '.mov';
  }
  if (normalized.includes('ogg')) {
    return '.ogv';
  }
  return '.webm';
}

function createEmptyWorkspaceData(): PersistedWorkspaceData {
  return {
    version: DATA_VERSION,
    specimens: [],
    customQuests: [],
    questProgress: {}
  };
}

function sanitizeWorkspaceData(raw: Record<string, unknown>): PersistedWorkspaceData {
  const specimens = Array.isArray(raw.specimens)
    ? (raw.specimens.filter((item) => isRecord(item) && typeof item.id === 'string') as unknown as Specimen[])
    : [];

  const customQuests = Array.isArray(raw.customQuests)
    ? raw.customQuests
        .filter((item) => isRecord(item) && typeof item.id === 'string' && !BUILT_IN_QUEST_IDS.has(item.id))
        .map((item) => ({ ...(item as unknown as Quest), builtIn: false }))
    : [];

  const questProgress: Record<string, Record<string, QuestStepProgress>> = {};
  if (isRecord(raw.questProgress)) {
    for (const [questId, steps] of Object.entries(raw.questProgress)) {
      if (!isRecord(steps)) {
        continue;
      }
      const cleanSteps: Record<string, QuestStepProgress> = {};
      for (const [stepId, progress] of Object.entries(steps)) {
        if (isRecord(progress) && typeof progress.completed === 'boolean') {
          cleanSteps[stepId] = progress as unknown as QuestStepProgress;
        }
      }
      questProgress[questId] = cleanSteps;
    }
  }

  return {
    version: DATA_VERSION,
    specimens,
    customQuests,
    questProgress
  };
}

function matchesSearchQuery(specimen: Specimen, queryLower: string): boolean {
  const haystacks: string[] = [
    specimen.title,
    specimen.notes,
    getSpecimenDisplayTitle(specimen)
  ];

  // Guess-First spoiler guard: never search AI identification details until revealed.
  if (specimen.aiAnalysis && specimen.aiAnalysis.revealed) {
    haystacks.push(
      specimen.aiAnalysis.title,
      specimen.aiAnalysis.identification,
      specimen.aiAnalysis.summary
    );
  }

  return haystacks.some((field) => field.toLowerCase().includes(queryLower));
}

/**
 * Local mobile StorageProvider backed by `<rootDir>/media/` and an
 * atomically written `<rootDir>/max-scope-data.json` index over an injectable
 * `FileSystemAdapter`.
 */
export class MobileStorageProvider implements StorageProvider {
  readonly kind = 'local' as const;
  private workspaceDir: string;
  private readonly fs: FileSystemAdapter;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(rootDir: string, fs: FileSystemAdapter) {
    if (!rootDir.trim()) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    this.workspaceDir = normalizeDirUri(rootDir);
    this.fs = fs;
  }

  /**
   * Validates and resolves a flat media filename strictly inside
   * `<workspace>/media/`, rejecting path separators and traversal attempts.
   */
  resolveMediaUri(relativeName: string): string {
    if (typeof relativeName !== 'string' || relativeName.length === 0 || relativeName.includes('\0')) {
      throw new Error('Invalid media filename.');
    }
    const trimmed = relativeName.trim();
    if (
      !trimmed ||
      trimmed === '.' ||
      trimmed === '..' ||
      trimmed !== relativeName ||
      trimmed.includes('/') ||
      trimmed.includes('\\')
    ) {
      throw new Error(`Invalid media filename: ${relativeName}`);
    }

    return joinUri(this.workspaceDir, MEDIA_DIR_NAME, trimmed);
  }

  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      return this.buildWorkspaceInfo(this.workspaceDir, data.specimens.length);
    });
  }

  async setWorkspaceFolder(folderPath: string): Promise<WorkspaceInfo> {
    if (!folderPath.trim()) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    return this.runExclusive(async () => {
      const nextDir = normalizeDirUri(folderPath);
      await this.fs.ensureDir(joinUri(nextDir, MEDIA_DIR_NAME));
      this.workspaceDir = nextDir;
      const data = await this.readData(nextDir);
      return this.buildWorkspaceInfo(nextDir, data.specimens.length);
    });
  }

  async savePhoto(input: SavePhotoInput): Promise<Specimen> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      await this.fs.ensureDir(joinUri(workspaceDir, MEDIA_DIR_NAME));

      const now = new Date();
      const id = generateUuid();
      const fileName = `${formatTimestamp(now)}_${id}.jpg`;
      const targetUri = this.resolveMediaUri(fileName);

      await this.fs.writeBytes(targetUri, input.imageBytes);
      try {
        const data = await this.readData(workspaceDir);
        const specimen: Specimen = {
          id,
          type: 'photo',
          fileName,
          mimeType: 'image/jpeg',
          width: input.width,
          height: input.height,
          createdAt: now.toISOString(),
          title: input.title ?? '',
          notes: input.notes ?? '',
          chatHistory: [],
          questLinks: input.questLink ? [{ ...input.questLink }] : []
        };
        data.specimens.unshift(specimen);
        await this.writeDataAtomic(workspaceDir, data);
        return specimen;
      } catch (error) {
        await this.fs.deleteFile(targetUri).catch(() => undefined);
        throw error;
      }
    });
  }

  async saveVideo(input: SaveVideoInput): Promise<Specimen> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      await this.fs.ensureDir(joinUri(workspaceDir, MEDIA_DIR_NAME));

      const now = new Date();
      const id = generateUuid();
      const stem = `${formatTimestamp(now)}_${id}`;
      const ext = videoExtensionForMimeType(input.mimeType);
      const fileName = `${stem}${ext}`;
      const videoUri = this.resolveMediaUri(fileName);

      const hasThumb = Boolean(input.thumbnailBytes && input.thumbnailBytes.byteLength > 0);
      const thumbnailFileName = hasThumb ? `${stem}_thumb.jpg` : undefined;
      const thumbUri = thumbnailFileName ? this.resolveMediaUri(thumbnailFileName) : undefined;

      const writtenUris: string[] = [];
      try {
        await this.fs.writeBytes(videoUri, input.videoBytes);
        writtenUris.push(videoUri);

        if (thumbUri && input.thumbnailBytes) {
          await this.fs.writeBytes(thumbUri, input.thumbnailBytes);
          writtenUris.push(thumbUri);
        }

        const data = await this.readData(workspaceDir);
        const specimen: Specimen = {
          id,
          type: 'video',
          fileName,
          ...(thumbnailFileName ? { thumbnailFileName } : {}),
          mimeType: input.mimeType,
          width: input.width,
          height: input.height,
          durationMs: input.durationMs,
          createdAt: now.toISOString(),
          title: input.title ?? '',
          notes: input.notes ?? '',
          chatHistory: [],
          questLinks: []
        };
        data.specimens.unshift(specimen);
        await this.writeDataAtomic(workspaceDir, data);
        return specimen;
      } catch (error) {
        await Promise.all(writtenUris.map((uri) => this.fs.deleteFile(uri).catch(() => undefined)));
        throw error;
      }
    });
  }

  async listSpecimens(filter?: SpecimenFilter): Promise<Specimen[]> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      const queryLower = filter?.search?.trim().toLowerCase() ?? '';

      return data.specimens
        .filter((specimen) => {
          if (filter?.type && specimen.type !== filter.type) {
            return false;
          }
          if (filter?.aiIdentifiedOnly && !specimen.aiAnalysis) {
            return false;
          }
          if (queryLower && !matchesSearchQuery(specimen, queryLower)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
          return Number.isNaN(diff) ? 0 : diff;
        });
    });
  }

  async getSpecimen(id: string): Promise<Specimen | null> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      return data.specimens.find((specimen) => specimen.id === id) ?? null;
    });
  }

  async updateSpecimen(id: string, patch: SpecimenPatch): Promise<Specimen> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const data = await this.readData(workspaceDir);
      const index = data.specimens.findIndex((specimen) => specimen.id === id);
      if (index === -1) {
        throw new Error(`Specimen not found: ${id}`);
      }

      const current = data.specimens[index];
      const updated: Specimen = {
        ...current,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        ...(patch.aiAnalysis !== undefined ? { aiAnalysis: patch.aiAnalysis } : {}),
        ...(patch.chatHistory !== undefined ? { chatHistory: patch.chatHistory } : {}),
        ...(patch.questLinks !== undefined ? { questLinks: patch.questLinks } : {})
      };
      data.specimens[index] = updated;
      await this.writeDataAtomic(workspaceDir, data);
      return updated;
    });
  }

  async deleteSpecimen(id: string): Promise<void> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const data = await this.readData(workspaceDir);
      const index = data.specimens.findIndex((specimen) => specimen.id === id);
      if (index === -1) {
        return;
      }

      const target = data.specimens[index];
      data.specimens.splice(index, 1);

      // Clear dangling specimenId references across all quest step progress entries.
      for (const steps of Object.values(data.questProgress)) {
        for (const progress of Object.values(steps)) {
          if (progress.specimenId === id) {
            delete progress.specimenId;
          }
        }
      }

      // Persist index atomically first so a write failure never leaves dangling pointers.
      await this.writeDataAtomic(workspaceDir, data);

      await this.safeUnlinkMedia(target.fileName);
      if (target.thumbnailFileName) {
        await this.safeUnlinkMedia(target.thumbnailFileName);
      }
    });
  }

  async listQuests(): Promise<QuestWithProgress[]> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      return [...STARTER_QUESTS, ...data.customQuests].map((quest) =>
        toQuestWithProgress(quest, data.questProgress[quest.id])
      );
    });
  }

  async saveCustomQuest(input: CustomQuestInput): Promise<Quest> {
    const title = input.title.trim();
    if (!title) {
      throw new Error('Quest title cannot be empty.');
    }
    const requestedId = input.id?.trim();
    if (requestedId && BUILT_IN_QUEST_IDS.has(requestedId)) {
      throw new Error(`Cannot modify built-in quest: ${requestedId}`);
    }
    const validSteps = input.steps
      .map((step) => {
        const sampleObjective = step.sampleObjective?.trim();
        const magnificationTip = step.magnificationTip?.trim();
        const lightingTip = step.lightingTip?.trim();
        const discussionQuestion = step.discussionQuestion?.trim();
        const referenceImageUrl = step.referenceImageUrl?.trim();
        return {
          id: step.id?.trim() || `step-${generateUuid()}`,
          prompt: step.prompt.trim(),
          hint: step.hint.trim(),
          ...(sampleObjective ? { sampleObjective } : {}),
          ...(magnificationTip ? { magnificationTip } : {}),
          ...(lightingTip ? { lightingTip } : {}),
          ...(discussionQuestion ? { discussionQuestion } : {}),
          ...(referenceImageUrl ? { referenceImageUrl } : {}),
          ...(step.required !== undefined ? { required: step.required } : {})
        };
      })
      .filter((step) => step.prompt.length > 0);
    if (validSteps.length === 0) {
      throw new Error('Quest must include at least one step.');
    }

    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const data = await this.readData(workspaceDir);
      const safetyNote = input.safetyNote?.trim();
      const author = input.author?.trim();
      const packId = input.packId?.trim();
      const quest: Quest = {
        id: requestedId || `custom-${generateUuid()}`,
        title,
        description: input.description.trim(),
        badgeEmoji: input.badgeEmoji.trim() || '🔬',
        badgeLabel: input.badgeLabel.trim() || title,
        builtIn: false,
        steps: validSteps,
        ...(input.category !== undefined ? { category: input.category } : {}),
        ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
        ...(input.estimatedMinutes !== undefined ? { estimatedMinutes: input.estimatedMinutes } : {}),
        ...(input.tags !== undefined ? { tags: [...input.tags] } : {}),
        ...(safetyNote ? { safetyNote } : {}),
        ...(author ? { author } : {}),
        ...(input.source !== undefined ? { source: input.source } : {}),
        ...(packId ? { packId } : {}),
        ...(input.version !== undefined ? { version: input.version } : {})
      };

      const existingIndex = data.customQuests.findIndex((item) => item.id === quest.id);
      if (existingIndex === -1) {
        data.customQuests.push(quest);
      } else {
        data.customQuests[existingIndex] = quest;
      }

      await this.writeDataAtomic(workspaceDir, data);
      return quest;
    });
  }

  createQuest(input: CustomQuestInput): Promise<Quest> {
    return this.saveCustomQuest(input);
  }

  updateQuest(questId: string, input: Omit<CustomQuestInput, 'id'>): Promise<Quest> {
    return this.saveCustomQuest({ ...input, id: questId });
  }

  async deleteCustomQuest(questId: string): Promise<void> {
    if (BUILT_IN_QUEST_IDS.has(questId)) {
      throw new Error(`Cannot delete built-in quest: ${questId}`);
    }
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const data = await this.readData(workspaceDir);
      data.customQuests = data.customQuests.filter((quest) => quest.id !== questId);
      delete data.questProgress[questId];
      for (const specimen of data.specimens) {
        if (Array.isArray(specimen.questLinks) && specimen.questLinks.length > 0) {
          specimen.questLinks = specimen.questLinks.filter((link) => link.questId !== questId);
        }
      }
      await this.writeDataAtomic(workspaceDir, data);
    });
  }

  deleteQuest(questId: string): Promise<void> {
    return this.deleteCustomQuest(questId);
  }

  async setQuestStepCompletion(input: QuestCompletionInput): Promise<QuestWithProgress> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const data = await this.readData(workspaceDir);
      const quest = [...STARTER_QUESTS, ...data.customQuests].find(
        (item) => item.id === input.questId
      );
      if (!quest) {
        throw new Error(`Quest not found: ${input.questId}`);
      }
      if (!quest.steps.some((step) => step.id === input.stepId)) {
        throw new Error(`Quest step not found: ${input.stepId}`);
      }

      if (!data.questProgress[input.questId]) {
        data.questProgress[input.questId] = {};
      }

      if (input.completed) {
        const entry: QuestStepProgress = {
          completed: true,
          completedAt: new Date().toISOString(),
          ...(input.specimenId ? { specimenId: input.specimenId } : {}),
          ...(input.verifiedByAI !== undefined ? { verifiedByAI: input.verifiedByAI } : {})
        };
        data.questProgress[input.questId][input.stepId] = entry;
      } else {
        data.questProgress[input.questId][input.stepId] = { completed: false };
      }

      await this.writeDataAtomic(workspaceDir, data);
      return toQuestWithProgress(quest, data.questProgress[input.questId]);
    });
  }

  setQuestStepComplete(
    questId: string,
    stepId: string,
    completed: boolean,
    options?: { specimenId?: string; verifiedByAI?: boolean }
  ): Promise<QuestWithProgress> {
    return this.setQuestStepCompletion({
      questId,
      stepId,
      completed,
      ...(options?.specimenId !== undefined ? { specimenId: options.specimenId } : {}),
      ...(options?.verifiedByAI !== undefined ? { verifiedByAI: options.verifiedByAI } : {})
    });
  }

  /**
   * Produces a spoiler-safe, JSON-serializable summary of specimens and quest
   * progress suitable for export or classroom overview.
   */
  async exportWorkspaceSummary(): Promise<WorkspaceSummary> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      const quests = [...STARTER_QUESTS, ...data.customQuests].map((quest) =>
        toQuestWithProgress(quest, data.questProgress[quest.id])
      );

      let photoCount = 0;
      let videoCount = 0;
      let aiIdentifiedCount = 0;
      const specimens: WorkspaceSummarySpecimen[] = data.specimens.map((specimen) => {
        if (specimen.type === 'photo') {
          photoCount += 1;
        } else {
          videoCount += 1;
        }
        if (specimen.aiAnalysis) {
          aiIdentifiedCount += 1;
        }
        const revealed = !specimen.aiAnalysis || specimen.aiAnalysis.revealed;
        return {
          id: specimen.id,
          type: specimen.type,
          displayTitle: getSpecimenDisplayTitle(specimen),
          createdAt: specimen.createdAt,
          notes: specimen.notes,
          revealed
        };
      });

      return {
        version: DATA_VERSION,
        workspacePath: this.workspaceDir,
        workspaceName: basenameUri(this.workspaceDir) || this.workspaceDir,
        exportedAt: new Date().toISOString(),
        specimenCount: specimens.length,
        photoCount,
        videoCount,
        aiIdentifiedCount,
        questCount: quests.length,
        completedQuestCount: quests.filter((quest) => quest.isComplete).length,
        completedStepCount: quests.reduce((sum, quest) => sum + quest.completedStepCount, 0),
        specimens
      };
    });
  }

  private buildWorkspaceInfo(folderPath: string, specimenCount: number): WorkspaceInfo {
    return {
      folderPath,
      folderName: basenameUri(folderPath) || folderPath,
      mediaDir: joinUri(folderPath, MEDIA_DIR_NAME),
      dataFilePath: joinUri(folderPath, DATA_FILE_NAME),
      specimenCount
    };
  }

  private async safeUnlinkMedia(fileName: string): Promise<void> {
    let mediaUri: string;
    try {
      mediaUri = this.resolveMediaUri(fileName);
    } catch {
      return;
    }
    await this.fs.deleteFile(mediaUri).catch(() => undefined);
  }

  private async readData(workspaceDir: string): Promise<PersistedWorkspaceData> {
    const dataFileUri = joinUri(workspaceDir, DATA_FILE_NAME);
    const rawContent = await this.fs.readText(dataFileUri);
    if (rawContent === null) {
      return createEmptyWorkspaceData();
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
      if (!isRecord(parsed)) {
        throw new Error('Workspace index root must be an object.');
      }
    } catch {
      const backupUri = `${dataFileUri}${CORRUPT_BACKUP_SUFFIX}`;
      try {
        await this.fs.moveFile(dataFileUri, backupUri);
      } catch {
        const fallbackBackupUri = `${dataFileUri}.${Date.now()}-${generateUuid()}${CORRUPT_BACKUP_SUFFIX}`;
        await this.fs.moveFile(dataFileUri, fallbackBackupUri);
      }
      const fresh = createEmptyWorkspaceData();
      await this.writeDataAtomic(workspaceDir, fresh);
      return fresh;
    }

    return sanitizeWorkspaceData(parsed);
  }

  private async writeDataAtomic(workspaceDir: string, data: PersistedWorkspaceData): Promise<void> {
    await this.fs.ensureDir(workspaceDir);
    const dataFileUri = joinUri(workspaceDir, DATA_FILE_NAME);
    const tmpUri = joinUri(
      workspaceDir,
      `${DATA_FILE_NAME}.tmp.${Date.now()}.${generateUuid()}`
    );

    try {
      await this.fs.writeText(tmpUri, JSON.stringify(data, null, 2));
      await this.fs.moveFile(tmpUri, dataFileUri);
    } catch (error) {
      await this.fs.deleteFile(tmpUri).catch(() => undefined);
      throw error;
    }
  }

  private async runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.operationQueue.then(task);
    // Keep queue alive even when an individual operation rejects.
    this.operationQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }
}
