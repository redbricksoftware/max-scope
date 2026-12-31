import {
  AgeLevelENUM,
  AiConfidenceENUM,
  SupportedLocaleENUM,
  getLocaleMetadata,
  resolveSupportedLocale,
  type IdentifySpecimenRequestDTO,
  type VerifyQuestStepRequestDTO,
} from '@max-scope/shared-dto';

const AGE_GUIDANCE: Record<AgeLevelENUM, string> = {
  [AgeLevelENUM.EXPLORER]:
    'Audience: Explorer (ages 6-9). Use simple everyday words, short cheerful sentences, and fun comparisons.',
  [AgeLevelENUM.INVESTIGATOR]:
    'Audience: Investigator (ages 10-13). Use engaging science vocabulary and briefly define specialized terms.',
  [AgeLevelENUM.SCIENTIST]:
    'Audience: Scientist (ages 14+). Use accurate microscopy terminology discussing structure, composition, and optics.',
};

export function buildHostedLanguageGuidance(locale?: string | null): string | null {
  const resolved = resolveSupportedLocale(locale);
  if (resolved === SupportedLocaleENUM.EN) return null;
  const meta = getLocaleMetadata(resolved);
  return [
    `Response language: Write all human-readable fields ("title", "identification", "summary", "coolFacts", "lookCloser", "guessFeedback", "feedback", "reply", and generated quest text) in natural, idiomatic ${meta.englishName} (${meta.nativeName}) matched to the audience age level.`,
    'Keep ALL JSON property keys strictly in English, and keep the "confidence" value strictly one of "high", "medium", or "low" in English.',
  ].join('\n');
}

export function buildHostedSystemPrompt(ageLevel: AgeLevelENUM, locale?: string | null): string {
  const parts = [
    'You are Max-Scope, a friendly, kid-safe, scientifically accurate microscope guide.',
    AGE_GUIDANCE[ageLevel] ?? AGE_GUIDANCE[AgeLevelENUM.INVESTIGATOR],
    'Base every claim on what is actually visible in the image.',
    'If blurry, dark, or ambiguous, lower confidence to "low" and suggest practical focus or lighting tips.',
  ];
  const languageGuidance = buildHostedLanguageGuidance(locale);
  if (languageGuidance) {
    parts.push(languageGuidance);
  }
  return parts.join('\n');
}

export function buildHostedIdentifyPrompt(req: IdentifySpecimenRequestDTO): string {
  const hasGuess = Boolean(req.userGuess?.trim());
  const lines = [
    'Examine this microscope photo and reply with ONLY a valid JSON object (no markdown fences):',
    '- "title": short friendly name (2-5 words)',
    '- "identification": concise scientific/common name',
    '- "confidence": "high" | "medium" | "low"',
    '- "summary": 2-3 encouraging sentences explaining what is visible',
    '- "coolFacts": array of 2-3 short facts',
    '- "lookCloser": array of 2-3 observation or focus/lighting tips',
  ];
  if (hasGuess) {
    lines.push(
      '- "guessFeedback": kind 1-2 sentence response addressing the guess (if guessCorrect is false, DO NOT name or reveal the specimen)',
      '- "guessCorrect": boolean',
      `Student guess: "${req.userGuess!.trim()}"`,
    );
  }
  return lines.join('\n');
}

export function buildHostedVerifyQuestPrompt(req: VerifyQuestStepRequestDTO): string {
  const lines = [
    `Quest: "${req.questTitle}"`,
    `Step challenge: "${req.stepPrompt}"`,
  ];
  if (req.sampleObjective?.trim()) {
    lines.push(`Grading objective (do not quote verbatim): "${req.sampleObjective.trim()}"`);
  }
  lines.push(
    'Reply with ONLY a valid JSON object:',
    '- "matches": boolean',
    '- "feedback": 1-2 friendly sentences explaining why it matches or what to adjust',
    '- "confidence": "high" | "medium" | "low"',
  );
  return lines.join('\n');
}

export function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export function parseConfidence(value: unknown): AiConfidenceENUM {
  if (value === 'high') return AiConfidenceENUM.HIGH;
  if (value === 'medium') return AiConfidenceENUM.MEDIUM;
  return AiConfidenceENUM.LOW;
}

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(stripJsonFences(raw));
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}
