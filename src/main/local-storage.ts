import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import type {
  CustomQuestInput,
  QuestCompletionInput,
  SavePhotoInput,
  SaveVideoInput,
  SpecimenFilter,
  SpecimenPatch,
  StorageProvider
} from '@shared/providers/storage';
import { toQuestWithProgress } from '@max-scope/core/quest-helpers';
import { getSpecimenDisplayTitle } from '@max-scope/core/specimen-helpers';
import { BUILT_IN_QUEST_IDS, STARTER_QUESTS } from '@shared/starter-quests';
import type {
  Quest,
  QuestStepProgress,
  QuestWithProgress,
  Specimen,
  WorkspaceInfo
} from '@shared/types';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEnoentError(error: unknown): boolean {
  return isRecord(error) && error.code === 'ENOENT';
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
    ? (raw.customQuests
        .filter((item) => isRecord(item) && typeof item.id === 'string' && !BUILT_IN_QUEST_IDS.has(item.id))
        .map((item) => ({ ...(item as unknown as Quest), builtIn: false })))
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

export { getSpecimenDisplayTitle };

/**
 * Local filesystem StorageProvider backed by `<workspace>/media/` and an
 * atomically written `<workspace>/max-scope-data.json` index.
 */
export class LocalStorageProvider implements StorageProvider {
  readonly kind = 'local' as const;
  private workspaceDir: string;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(initialWorkspaceDir: string) {
    const trimmed = initialWorkspaceDir.trim();
    if (!trimmed) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    this.workspaceDir = resolve(trimmed);
  }

  /**
   * Validates and resolves a flat media filename strictly inside
   * `<workspace>/media/`, rejecting path separators and traversal attempts.
   */
  resolveMediaPath(relativeName: string): string {
    if (typeof relativeName !== 'string' || relativeName.length === 0 || relativeName.includes('\0')) {
      throw new Error('Invalid media filename.');
    }
    const trimmed = relativeName.trim();
    const base = basename(trimmed);
    if (
      !base ||
      base === '.' ||
      base === '..' ||
      base !== trimmed ||
      trimmed.includes('/') ||
      trimmed.includes('\\')
    ) {
      throw new Error(`Invalid media filename: ${relativeName}`);
    }

    const mediaRoot = resolve(this.workspaceDir, MEDIA_DIR_NAME);
    const target = resolve(mediaRoot, base);
    const relativeToRoot = relative(mediaRoot, target);
    if (!relativeToRoot || relativeToRoot.startsWith('..') || isAbsolute(relativeToRoot)) {
      throw new Error(`Media path escapes workspace media directory: ${relativeName}`);
    }
    return target;
  }

  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    return this.runExclusive(async () => {
      const data = await this.readData(this.workspaceDir);
      return this.buildWorkspaceInfo(this.workspaceDir, data.specimens.length);
    });
  }

  async setWorkspaceFolder(folderPath: string): Promise<WorkspaceInfo> {
    const trimmed = folderPath.trim();
    if (!trimmed) {
      throw new Error('Workspace folder path cannot be empty.');
    }
    return this.runExclusive(async () => {
      const nextDir = resolve(trimmed);
      await mkdir(join(nextDir, MEDIA_DIR_NAME), { recursive: true });
      this.workspaceDir = nextDir;
      const data = await this.readData(nextDir);
      return this.buildWorkspaceInfo(nextDir, data.specimens.length);
    });
  }

  async savePhoto(input: SavePhotoInput): Promise<Specimen> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const mediaDir = join(workspaceDir, MEDIA_DIR_NAME);
      await mkdir(mediaDir, { recursive: true });

      const now = new Date();
      const id = randomUUID();
      const fileName = `${formatTimestamp(now)}_${id}.jpg`;
      const targetPath = this.resolveMediaPath(fileName);

      await writeFile(targetPath, input.imageBytes);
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
        await unlink(targetPath).catch(() => undefined);
        throw error;
      }
    });
  }

  async saveVideo(input: SaveVideoInput): Promise<Specimen> {
    return this.runExclusive(async () => {
      const workspaceDir = this.workspaceDir;
      const mediaDir = join(workspaceDir, MEDIA_DIR_NAME);
      await mkdir(mediaDir, { recursive: true });

      const now = new Date();
      const id = randomUUID();
      const stem = `${formatTimestamp(now)}_${id}`;
      const ext = videoExtensionForMimeType(input.mimeType);
      const fileName = `${stem}${ext}`;
      const videoPath = this.resolveMediaPath(fileName);

      const hasThumb = Boolean(input.thumbnailBytes && input.thumbnailBytes.byteLength > 0);
      const thumbnailFileName = hasThumb ? `${stem}_thumb.jpg` : undefined;
      const thumbPath = thumbnailFileName ? this.resolveMediaPath(thumbnailFileName) : undefined;

      const writtenPaths: string[] = [];
      try {
        await writeFile(videoPath, input.videoBytes);
        writtenPaths.push(videoPath);

        if (thumbPath && input.thumbnailBytes) {
          await writeFile(thumbPath, input.thumbnailBytes);
          writtenPaths.push(thumbPath);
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
        await Promise.all(writtenPaths.map((p) => unlink(p).catch(() => undefined)));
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

      await this.safeUnlinkMedia(target.fileName).catch(() => undefined);
      if (target.thumbnailFileName) {
        await this.safeUnlinkMedia(target.thumbnailFileName).catch(() => undefined);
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
          id: step.id?.trim() || `step-${randomUUID()}`,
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
        id: requestedId || `custom-${randomUUID()}`,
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

  private buildWorkspaceInfo(folderPath: string, specimenCount: number): WorkspaceInfo {
    return {
      folderPath,
      folderName: basename(folderPath) || folderPath,
      mediaDir: join(folderPath, MEDIA_DIR_NAME),
      dataFilePath: join(folderPath, DATA_FILE_NAME),
      specimenCount
    };
  }

  private async safeUnlinkMedia(fileName: string): Promise<void> {
    let mediaPath: string;
    try {
      mediaPath = this.resolveMediaPath(fileName);
    } catch {
      return;
    }
    try {
      await unlink(mediaPath);
    } catch (error) {
      if (!isEnoentError(error)) {
        throw error;
      }
    }
  }

  private async readData(workspaceDir: string): Promise<PersistedWorkspaceData> {
    const dataFilePath = join(workspaceDir, DATA_FILE_NAME);
    let rawContent: string;
    try {
      rawContent = await readFile(dataFilePath, 'utf8');
    } catch (error) {
      if (isEnoentError(error)) {
        return createEmptyWorkspaceData();
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
      if (!isRecord(parsed)) {
        throw new Error('Workspace index root must be an object.');
      }
    } catch {
      const backupPath = `${dataFilePath}${CORRUPT_BACKUP_SUFFIX}`;
      await rename(dataFilePath, backupPath).catch(() => undefined);
      const fresh = createEmptyWorkspaceData();
      await this.writeDataAtomic(workspaceDir, fresh);
      return fresh;
    }

    return sanitizeWorkspaceData(parsed);
  }

  private async writeDataAtomic(workspaceDir: string, data: PersistedWorkspaceData): Promise<void> {
    await mkdir(workspaceDir, { recursive: true });
    const dataFilePath = join(workspaceDir, DATA_FILE_NAME);
    const tmpPath = join(
      workspaceDir,
      `${DATA_FILE_NAME}.tmp.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`
    );

    try {
      await writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      await rename(tmpPath, dataFilePath);
    } catch (error) {
      await unlink(tmpPath).catch(() => undefined);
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