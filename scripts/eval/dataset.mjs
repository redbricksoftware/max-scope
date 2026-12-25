import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';

export const DEFAULT_WORKSPACE_DIR = join(homedir(), 'Documents', 'Max-Scope');
export const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_TEST_CASE_NAME_LENGTH = 200;

const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

export function inferMimeType(fileName, declaredMimeType) {
  if (typeof declaredMimeType === 'string') {
    const normalized = declaredMimeType.trim().toLowerCase();
    if (ALLOWED_MIME_TYPES.has(normalized)) return normalized;
    if (normalized === 'image/jpg') return 'image/jpeg';
  }
  if (typeof fileName === 'string') {
    return EXT_TO_MIME[extname(fileName).toLowerCase()] ?? null;
  }
  return null;
}

export function makeTestCaseName(title, id) {
  const safeId = String(id ?? '').slice(0, 8);
  const suffix = ` [${safeId}]`;
  const prefix = 'Max-Scope: ';
  const maxTitleLen = MAX_TEST_CASE_NAME_LENGTH - prefix.length - suffix.length;
  const cleanTitle = String(title ?? '').trim().replace(/\s+/g, ' ');
  const truncated =
    cleanTitle.length > maxTitleLen
      ? `${cleanTitle.slice(0, Math.max(0, maxTitleLen - 1)).trimEnd()}…`
      : cleanTitle;
  return `${prefix}${truncated}${suffix}`;
}

export function loadLabeledSlides({
  workspaceDir = DEFAULT_WORKSPACE_DIR,
  blindOnly = false,
  filter = '',
  limit = 0
} = {}) {
  const dataPath = join(workspaceDir, 'max-scope-data.json');
  if (!existsSync(dataPath)) {
    throw new Error(`Max-Scope data file not found: ${dataPath}`);
  }

  const data = JSON.parse(readFileSync(dataPath, 'utf8'));
  const specimens = Array.isArray(data?.specimens) ? data.specimens : [];
  const filterLower = String(filter ?? '').trim().toLowerCase();

  const slides = [];
  const skipped = [];

  for (const specimen of specimens) {
    if (specimen?.type !== 'photo') {
      skipped.push({ id: specimen?.id ?? 'unknown', reason: `not a photo (${specimen?.type ?? 'unknown'})` });
      continue;
    }

    const title = typeof specimen.title === 'string' ? specimen.title.trim() : '';
    if (!title) {
      skipped.push({ id: specimen.id, reason: 'missing title/label' });
      continue;
    }

    const hasPriorAiAnalysis = Boolean(specimen.aiAnalysis);
    if (blindOnly && hasPriorAiAnalysis) {
      skipped.push({ id: specimen.id, title, reason: 'excluded by --blind-only (already has aiAnalysis)' });
      continue;
    }

    const notes = typeof specimen.notes === 'string' ? specimen.notes.trim() : '';
    if (
      filterLower &&
      !title.toLowerCase().includes(filterLower) &&
      !notes.toLowerCase().includes(filterLower)
    ) {
      continue;
    }

    const fileName = typeof specimen.fileName === 'string' ? specimen.fileName : '';
    const mimeType = inferMimeType(fileName, specimen.mimeType);
    if (!mimeType) {
      skipped.push({
        id: specimen.id,
        title,
        reason: `unsupported mime type (${specimen.mimeType ?? fileName})`
      });
      continue;
    }

    const filePath = join(workspaceDir, 'media', fileName);
    if (!existsSync(filePath)) {
      skipped.push({ id: specimen.id, title, reason: `missing media file (${filePath})` });
      continue;
    }

    slides.push({
      id: specimen.id,
      name: makeTestCaseName(title, specimen.id),
      title,
      notes,
      fileName,
      filePath,
      mimeType,
      width: specimen.width ?? null,
      height: specimen.height ?? null,
      createdAt: specimen.createdAt ?? null,
      hasPriorAiAnalysis
    });
  }

  const boundedSlides = limit > 0 ? slides.slice(0, limit) : slides;
  return { slides: boundedSlides, skipped };
}
