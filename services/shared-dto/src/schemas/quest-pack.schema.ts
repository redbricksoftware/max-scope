import { z } from 'zod';
import {
  QuestCategoryENUM,
  QuestDifficultyENUM,
  QuestSourceENUM,
} from '../enums/index.js';
import { isBuiltInQuestId, type QuestV2 } from '../starter-quests.js';

export const QUEST_PACK_SCHEMA_ID = 'max-scope.quest-pack.v1' as const;

export const QuestStepSchema = z.object({
  id: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(300),
  hint: z.string().trim().max(500).default(''),
  sampleObjective: z.string().trim().max(400).optional(),
  magnificationTip: z.string().trim().max(300).optional(),
  lightingTip: z.string().trim().max(300).optional(),
  discussionQuestion: z.string().trim().max(300).optional(),
  referenceImageUrl: z.string().url().max(1000).optional(),
  required: z.boolean().optional(),
});

export const QuestSchema = z.object({
  id: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(600).default(''),
  badgeEmoji: z.string().trim().min(1).max(16).default('🔬'),
  badgeLabel: z.string().trim().min(1).max(80),
  builtIn: z.boolean().optional().default(false),
  category: z.nativeEnum(QuestCategoryENUM).optional(),
  difficulty: z.nativeEnum(QuestDifficultyENUM).optional(),
  estimatedMinutes: z.number().int().min(1).max(240).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  safetyNote: z.string().trim().max(400).optional(),
  author: z.string().trim().max(120).optional(),
  source: z.nativeEnum(QuestSourceENUM).optional(),
  packId: z.string().trim().max(120).optional(),
  version: z.number().int().min(1).max(10_000).optional(),
  updatedAt: z.string().datetime().optional(),
  steps: z.array(QuestStepSchema).min(1).max(30),
});

export const QuestPackV1Schema = z.object({
  schema: z.literal(QUEST_PACK_SCHEMA_ID),
  packId: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().min(1).max(140),
  description: z.string().trim().max(600).optional(),
  author: z.string().trim().max(120).optional(),
  exportedAt: z.string().datetime().optional(),
  quests: z.array(QuestSchema).min(1).max(100),
});

export const QuestWorkspaceConfigSchema = z.object({
  hiddenQuestIds: z.array(z.string().trim().min(1)).default([]),
  pinnedQuestIds: z.array(z.string().trim().min(1)).default([]),
  customOrder: z.array(z.string().trim().min(1)).default([]),
  focusAssignedOnly: z.boolean().default(false),
  allowManualCheckoff: z.boolean().default(true),
  requirePhotoForCompletion: z.boolean().default(false),
});

export type QuestPackV1 = z.infer<typeof QuestPackV1Schema>;
export type QuestWorkspaceConfig = z.infer<typeof QuestWorkspaceConfigSchema>;

export interface QuestParseError {
  row?: number;
  column?: string;
  path?: string;
  message: string;
}

export type QuestParseResult =
  | { ok: true; pack: QuestPackV1; warnings: string[] }
  | { ok: false; errors: QuestParseError[] };

export const QUEST_CSV_COLUMNS = [
  'quest_id',
  'quest_title',
  'quest_description',
  'badge_emoji',
  'badge_label',
  'category',
  'difficulty',
  'safety_note',
  'step_id',
  'step_prompt',
  'step_hint',
  'sample_objective',
  'discussion_question',
  'required',
] as const;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (OWASP CSV injection defense)
 * when exporting user-authored quest strings to CSV.
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === undefined || value === null ? '' : String(value);
  const safe = FORMULA_PREFIX_RE.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function slugifyQuestId(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug || 'custom-quest';
}

function remapBuiltInIds(quests: QuestV2[], warnings: string[]): QuestV2[] {
  return quests.map((quest) => {
    let id = quest.id;
    if (isBuiltInQuestId(id)) {
      const nextId = `imported-${id}`;
      warnings.push(
        `Quest ID "${id}" is reserved for a built-in starter pack and was remapped to "${nextId}".`,
      );
      id = nextId;
    }
    return {
      ...quest,
      id,
      builtIn: false,
      source: quest.source === QuestSourceENUM.BUILT_IN ? QuestSourceENUM.IMPORTED : quest.source ?? QuestSourceENUM.IMPORTED,
    };
  });
}

export function parseQuestPackJson(raw: string): QuestParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return {
      ok: false,
      errors: [{ message: `Invalid JSON: ${err instanceof Error ? err.message : 'parse error'}` }],
    };
  }

  const result = QuestPackV1Schema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      errors: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }

  const warnings: string[] = [];
  const quests = remapBuiltInIds(result.data.quests, warnings);
  return {
    ok: true,
    pack: { ...result.data, quests },
    warnings,
  };
}

/** RFC-4180 compliant CSV tokenizer supporting quoted commas, doubled quotes, and newlines. */
function tokenizeCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Unterminated quoted field in CSV.');
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const VALID_CATEGORIES = new Set<string>(Object.values(QuestCategoryENUM));
const VALID_DIFFICULTIES = new Set<string>(Object.values(QuestDifficultyENUM));

function parseRequiredFlag(raw: string): boolean | undefined {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return undefined;
}

export function parseQuestsCsv(csv: string, packTitle = 'Imported CSV Quests'): QuestParseResult {
  let rows: string[][];
  try {
    rows = tokenizeCsv(csv.replace(/^\uFEFF/, ''));
  } catch (err) {
    return {
      ok: false,
      errors: [{ message: err instanceof Error ? err.message : 'Failed to parse CSV.' }],
    };
  }

  const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.trim().length > 0));
  if (nonEmptyRows.length < 2) {
    return {
      ok: false,
      errors: [{ message: 'CSV must include a header row and at least one quest step row.' }],
    };
  }

  const header = nonEmptyRows[0].map((col) => col.trim().toLowerCase());
  const indexByCol = new Map<string, number>();
  header.forEach((col, idx) => indexByCol.set(col, idx));

  const requiredCols = ['quest_title', 'step_prompt'];
  const missingCols = requiredCols.filter((c) => !indexByCol.has(c));
  if (missingCols.length > 0) {
    return {
      ok: false,
      errors: missingCols.map((column) => ({
        row: 1,
        column,
        message: `Missing required CSV column "${column}".`,
      })),
    };
  }

  const getCell = (r: string[], col: string): string => {
    const idx = indexByCol.get(col);
    if (idx === undefined) return '';
    return (r[idx] ?? '').trim();
  };

  const errors: QuestParseError[] = [];
  const warnings: string[] = [];
  const questMap = new Map<string, QuestV2>();

  for (let i = 1; i < nonEmptyRows.length; i += 1) {
    const rowNum = i + 1;
    const r = nonEmptyRows[i];
    const questTitle = getCell(r, 'quest_title');
    const stepPrompt = getCell(r, 'step_prompt');

    if (!questTitle) {
      errors.push({ row: rowNum, column: 'quest_title', message: 'quest_title is required.' });
      continue;
    }
    if (!stepPrompt) {
      errors.push({ row: rowNum, column: 'step_prompt', message: 'step_prompt is required.' });
      continue;
    }

    const rawQuestId = getCell(r, 'quest_id') || slugifyQuestId(questTitle);
    const rawCategory = getCell(r, 'category').toLowerCase();
    const rawDifficulty = getCell(r, 'difficulty').toLowerCase();

    let category: QuestCategoryENUM | undefined;
    if (rawCategory) {
      if (VALID_CATEGORIES.has(rawCategory)) {
        category = rawCategory as QuestCategoryENUM;
      } else {
        warnings.push(`Row ${rowNum}: unknown category "${rawCategory}" ignored.`);
      }
    }

    let difficulty: QuestDifficultyENUM | undefined;
    if (rawDifficulty) {
      if (VALID_DIFFICULTIES.has(rawDifficulty)) {
        difficulty = rawDifficulty as QuestDifficultyENUM;
      } else {
        warnings.push(`Row ${rowNum}: unknown difficulty "${rawDifficulty}" ignored.`);
      }
    }

    let quest = questMap.get(rawQuestId);
    if (!quest) {
      const description = getCell(r, 'quest_description');
      const badgeEmoji = getCell(r, 'badge_emoji') || '🔬';
      const badgeLabel = getCell(r, 'badge_label') || questTitle;
      const safetyNote = getCell(r, 'safety_note');

      quest = {
        id: rawQuestId,
        title: questTitle,
        description,
        badgeEmoji,
        badgeLabel,
        builtIn: false,
        source: QuestSourceENUM.IMPORTED,
        ...(category ? { category } : {}),
        ...(difficulty ? { difficulty } : {}),
        ...(safetyNote ? { safetyNote } : {}),
        steps: [],
      };
      questMap.set(rawQuestId, quest);
    }

    const stepId =
      getCell(r, 'step_id') || `${quest.id}-step-${quest.steps.length + 1}`;
    const stepHint = getCell(r, 'step_hint');
    const sampleObjective = getCell(r, 'sample_objective');
    const discussionQuestion = getCell(r, 'discussion_question');
    const required = parseRequiredFlag(getCell(r, 'required'));

    quest.steps.push({
      id: stepId,
      prompt: stepPrompt,
      hint: stepHint,
      ...(sampleObjective ? { sampleObjective } : {}),
      ...(discussionQuestion ? { discussionQuestion } : {}),
      ...(required !== undefined ? { required } : {}),
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const quests = remapBuiltInIds(Array.from(questMap.values()), warnings);
  const validation = QuestPackV1Schema.safeParse({
    schema: QUEST_PACK_SCHEMA_ID,
    title: packTitle,
    quests,
  });

  if (!validation.success) {
    return {
      ok: false,
      errors: validation.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    };
  }

  return { ok: true, pack: validation.data, warnings };
}

export function exportQuestsToCsv(quests: readonly QuestV2[]): string {
  const lines: string[] = [QUEST_CSV_COLUMNS.join(',')];
  for (const quest of quests) {
    for (const step of quest.steps) {
      lines.push(
        [
          quest.id,
          quest.title,
          quest.description,
          quest.badgeEmoji,
          quest.badgeLabel,
          quest.category ?? '',
          quest.difficulty ?? '',
          quest.safetyNote ?? '',
          step.id,
          step.prompt,
          step.hint,
          step.sampleObjective ?? '',
          step.discussionQuestion ?? '',
          step.required === undefined ? 'true' : String(step.required),
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
  }
  return lines.join('\n');
}
