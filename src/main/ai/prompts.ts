import type { IdentifyRequest, QuestVerifyRequest } from '@shared/providers/ai';
import type { AgeLevel } from '@shared/types';

const AGE_BAND_GUIDANCE: Record<AgeLevel, string> = {
  '6-9': [
    'Audience: Explorer (ages 6-9).',
    'Use simple everyday words, short cheerful sentences, and fun real-world comparisons.',
    'Keep facts easy to picture and avoid heavy jargon.'
  ].join(' '),
  '10-13': [
    'Audience: Investigator (ages 10-13).',
    'Use curious, engaging science vocabulary and explain how visible structures relate to function.',
    'Briefly define any specialized terms you introduce.'
  ].join(' '),
  '14+': [
    'Audience: Scientist (ages 14+).',
    'Use accurate microscopy and scientific terminology, discussing structure, composition, and optical details concisely.'
  ].join(' ')
};

export function buildSystemPrompt(ageLevel: AgeLevel): string {
  return [
    'You are Max-Scope, a friendly and scientifically accurate USB microscope guide.',
    AGE_BAND_GUIDANCE[ageLevel],
    'Base every claim on what is actually visible in the image.',
    'If the image is blurry, out of focus, too dark, washed out, or ambiguous, be honest about it: lower your confidence to "low", explain what limits the view, and suggest practical focus or lighting tweaks.'
  ].join('\n');
}

export function buildFollowUpSystemPrompt(
  ageLevel: AgeLevel,
  specimenTitle: string,
  analysisSummary: string
): string {
  return [
    buildSystemPrompt(ageLevel),
    `Current specimen: "${specimenTitle}".`,
    `Previous discovery summary: ${analysisSummary}`,
    'Answer the explorer’s follow-up question clearly in 1-3 short paragraphs (plain friendly text, no JSON).'
  ].join('\n');
}

export function buildIdentifyUserPrompt(req: IdentifyRequest): string {
  const hasGuess = Boolean(req.userGuess?.trim());
  const fields = [
    '- "title": short friendly name (2-5 words)',
    '- "identification": concise scientific/common identification',
    '- "confidence": one of "high", "medium", or "low"',
    '- "summary": 2-3 encouraging sentences explaining what is visible',
    '- "coolFacts": array of 2-3 short fascinating facts about this specimen',
    '- "lookCloser": array of 2-3 next things to look for or microscope focus/lighting tips'
  ];

  if (hasGuess) {
    fields.push(
      '- "guessFeedback": kind, encouraging 1-2 sentence response directly addressing the student’s guess (when guessCorrect is false, give an encouraging clue/hint WITHOUT naming or giving away the specimen)',
      '- "guessCorrect": boolean (true if the guess matches or is very close, false otherwise)'
    );
  }

  const lines = [
    'Examine this USB microscope photo and respond with ONLY a single valid JSON object (no markdown fences or extra commentary).',
    'Include these fields:',
    ...fields
  ];

  if (hasGuess) {
    lines.push(
      `The student guessed: "${req.userGuess!.trim()}". Evaluate their guess kindly and accurately in the same JSON object. If guessCorrect is false, give an encouraging clue or hint WITHOUT naming or giving away the specimen inside guessFeedback.`
    );
  }

  return lines.join('\n');
}

export function buildQuestVerifyPrompt(req: QuestVerifyRequest): string {
  return [
    `Quest: "${req.questTitle}"`,
    `Step challenge: "${req.stepPrompt}"`,
    'Examine this USB microscope photo and decide if it matches the quest step.',
    'Respond with ONLY a single valid JSON object containing:',
    '- "matches": boolean (true if the image clearly fits the step challenge, false otherwise)',
    '- "feedback": 1-2 friendly, encouraging sentences explaining why it matches or what to try next (be honest if the photo is blurry or dark)',
    '- "confidence": one of "high", "medium", or "low"'
  ].join('\n');
}
