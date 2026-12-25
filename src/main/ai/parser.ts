import type { IdentifyResponse, QuestVerifyResponse } from '@shared/providers/ai';
import type { AIConfidence } from '@shared/types';

const DEFAULT_TITLE = 'Microscope Discovery';
const DEFAULT_COOL_FACTS = [
  'Even everyday objects reveal surprising textures and patterns under a microscope.'
];
const DEFAULT_LOOK_CLOSER = [
  'Try adjusting the focus ring slowly or changing the light angle to spot finer details.'
];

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

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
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

export function parseIdentifyResponse(rawText: string, hasGuess: boolean): IdentifyResponse {
  const parsed = tryParseJsonObject(rawText);

  if (!parsed) {
    const cleanedText = stripCodeFences(rawText);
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

  const title = asNonEmptyString(parsed.title) ?? DEFAULT_TITLE;
  const identification = asNonEmptyString(parsed.identification) ?? title;
  const confidence = asConfidence(parsed.confidence, 'medium');
  const summary =
    asNonEmptyString(parsed.summary) ?? 'Here is a closer look at your microscope specimen.';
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
    const guessFeedback = asNonEmptyString(parsed.guessFeedback);
    if (guessFeedback) {
      response.guessFeedback = guessFeedback;
    }
    if (typeof parsed.guessCorrect === 'boolean') {
      response.guessCorrect = parsed.guessCorrect;
    }
  }

  return response;
}

export function parseQuestVerifyResponse(rawText: string): QuestVerifyResponse {
  const parsed = tryParseJsonObject(rawText);

  if (!parsed) {
    const cleanedText = stripCodeFences(rawText);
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
    asNonEmptyString(parsed.feedback) ??
    (matches
      ? 'Great job! Your photo matches this quest step.'
      : 'Keep exploring! Try centering the specimen and adjusting the focus.');
  const confidence = asConfidence(parsed.confidence, 'medium');

  return { matches, feedback, confidence };
}
