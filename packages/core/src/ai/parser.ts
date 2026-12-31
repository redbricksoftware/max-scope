import type { IdentifyResponse, QuestVerifyResponse } from '../providers/ai';
import type { AIConfidence } from '../types';

const DEFAULT_TITLE = 'Microscope Discovery';
const DEFAULT_COOL_FACTS = [
  'Even everyday objects reveal surprising textures and patterns under a microscope.'
];
const DEFAULT_LOOK_CLOSER = [
  'Try adjusting the focus ring slowly or changing the light angle to spot finer details.'
];
const SAFE_SPOILER_SCRUBBED_FEEDBACK =
  "Great try! Look even closer at the shapes, colors, and textures — click Reveal Answer whenever you're ready to see what it is!";

const MAX_TITLE_LENGTH = 100;
const MAX_IDENTIFICATION_LENGTH = 200;
const MAX_SUMMARY_LENGTH = 1200;
const MAX_FEEDBACK_LENGTH = 500;
const MAX_LIST_ITEM_LENGTH = 300;
const MAX_LIST_ITEMS = 5;
const MAX_FOLLOW_UP_REPLY_LENGTH = 4000;

const UNTRUSTED_TAG_PATTERN = /<\/?untrusted_[a-z_]*>/gi;
const GENERIC_TITLES = new Set(['microscope discovery', 'unparsed discovery']);

function stripUntrustedTags(text: string): string {
  return text.replace(UNTRUSTED_TAG_PATTERN, '').trim();
}

function clampText(text: string, maxLength: number): string {
  const cleaned = stripUntrustedTags(text);
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return cleaned.slice(0, maxLength).trimEnd();
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSpoilerCandidates(title: string, identification: string): string[] {
  const rawCandidates = [title, identification];
  const parenMatch = identification.match(/^([^()]+)\(([^()]+)\)/);
  if (parenMatch) {
    rawCandidates.push(parenMatch[1], parenMatch[2]);
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawCandidates) {
    const normalized = raw.trim().replace(/\s+/g, ' ');
    const lower = normalized.toLowerCase();
    if (lower.length < 4 || GENERIC_TITLES.has(lower) || seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    out.push(normalized);
  }
  return out;
}

function containsSpoilerLeak(feedback: string, title: string, identification: string): boolean {
  const candidates = extractSpoilerCandidates(title, identification);
  for (const candidate of candidates) {
    const pattern = new RegExp(`\\b${escapeRegExp(candidate)}\\b`, 'i');
    if (pattern.test(feedback)) {
      return true;
    }
  }
  return false;
}

function stripCodeFences(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

function tryParseJsonObject(rawText: string): Record<string, unknown> | null {
  const candidates = [stripCodeFences(rawText), rawText.trim()];

  for (const candidate of candidates) {
    if (!candidate) continue;

    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // Try extracting the outermost JSON object substring below.
    }

    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const sliced = candidate.slice(start, end + 1);
        const parsed: unknown = JSON.parse(sliced);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        // Fall through to graceful prose fallback.
      }
    }
  }

  return null;
}

function asNonEmptyString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = clampText(value, maxLength);
  return cleaned.length > 0 ? cleaned : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => clampText(item, MAX_LIST_ITEM_LENGTH))
    .filter((item) => item.length > 0)
    .slice(0, MAX_LIST_ITEMS);
}

function asConfidence(value: unknown, fallback: AIConfidence): AIConfidence {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'high' || normalized === 'medium' || normalized === 'low') {
      return normalized;
    }
  }
  return fallback;
}

/**
 * Strips any accidentally echoed `<untrusted_*>` wrapper tags and caps reply length.
 */
export function sanitizeFollowUpReply(rawReply: string): string {
  return clampText(rawReply, MAX_FOLLOW_UP_REPLY_LENGTH);
}

export function parseIdentifyResponse(rawText: string, hasGuess: boolean): IdentifyResponse {
  const parsed = tryParseJsonObject(rawText);

  if (!parsed) {
    const cleanedText = clampText(stripCodeFences(rawText), MAX_SUMMARY_LENGTH);
    const fallback: IdentifyResponse = {
      title: DEFAULT_TITLE,
      identification: 'Unparsed Discovery',
      confidence: 'low',
      summary:
        cleanedText ||
        'I looked closely at your photo, but the description came back blank. Try adjusting focus or lighting and asking again!',
      coolFacts: [...DEFAULT_COOL_FACTS],
      lookCloser: [...DEFAULT_LOOK_CLOSER]
    };
    if (hasGuess) {
      fallback.guessFeedback =
        "Nice guess! Click Reveal Answer when you're ready to see what we spotted.";
    }
    return fallback;
  }

  const title = asNonEmptyString(parsed.title, MAX_TITLE_LENGTH) ?? DEFAULT_TITLE;
  const identification =
    asNonEmptyString(parsed.identification, MAX_IDENTIFICATION_LENGTH) ?? title;
  const confidence = asConfidence(parsed.confidence, 'medium');
  const summary =
    asNonEmptyString(parsed.summary, MAX_SUMMARY_LENGTH) ??
    'Here is a closer look at your microscope specimen.';
  const coolFacts = asStringArray(parsed.coolFacts);
  const lookCloser = asStringArray(parsed.lookCloser);

  const response: IdentifyResponse = {
    title,
    identification,
    confidence,
    summary,
    coolFacts: coolFacts.length > 0 ? coolFacts : [...DEFAULT_COOL_FACTS],
    lookCloser: lookCloser.length > 0 ? lookCloser : [...DEFAULT_LOOK_CLOSER]
  };

  if (hasGuess) {
    if (typeof parsed.guessCorrect === 'boolean') {
      response.guessCorrect = parsed.guessCorrect;
    }
    const guessFeedback = asNonEmptyString(parsed.guessFeedback, MAX_FEEDBACK_LENGTH);
    if (guessFeedback) {
      response.guessFeedback =
        response.guessCorrect === false &&
        containsSpoilerLeak(guessFeedback, title, identification)
          ? SAFE_SPOILER_SCRUBBED_FEEDBACK
          : guessFeedback;
    }
  }

  return response;
}

export function parseQuestVerifyResponse(rawText: string): QuestVerifyResponse {
  const parsed = tryParseJsonObject(rawText);

  if (!parsed) {
    const cleanedText = clampText(stripCodeFences(rawText), MAX_FEEDBACK_LENGTH);
    return {
      matches: false,
      feedback:
        cleanedText ||
        'I could not clearly verify this photo. Try adjusting focus or lighting and try again.',
      confidence: 'low'
    };
  }

  const matches = parsed.matches === true;
  const feedback =
    asNonEmptyString(parsed.feedback, MAX_FEEDBACK_LENGTH) ??
    (matches
      ? 'Great job! Your photo matches this quest step.'
      : 'Keep exploring! Try centering the specimen and adjusting the focus.');
  const confidence = asConfidence(parsed.confidence, 'medium');

  return { matches, feedback, confidence };
}
