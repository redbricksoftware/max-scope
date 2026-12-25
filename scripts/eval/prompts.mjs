// Kept byte-for-byte identical to src/main/ai/prompts.ts (verified by tests/eval/eval-runner.test.ts).

export const VALID_AGE_LEVELS = ['6-9', '10-13', '14+'];

const AGE_BAND_GUIDANCE = {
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

export function buildSystemPrompt(ageLevel) {
  if (!AGE_BAND_GUIDANCE[ageLevel]) {
    throw new Error(`Unsupported age level "${ageLevel}" (expected one of: ${VALID_AGE_LEVELS.join(', ')})`);
  }
  return [
    'You are Max-Scope, a friendly and scientifically accurate USB microscope guide.',
    AGE_BAND_GUIDANCE[ageLevel],
    'Base every claim on what is actually visible in the image.',
    'If the image is blurry, out of focus, too dark, washed out, or ambiguous, be honest about it: lower your confidence to "low", explain what limits the view, and suggest practical focus or lighting tweaks.'
  ].join('\n');
}

export function buildIdentifyUserPrompt(req = {}) {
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
      `The student guessed: "${req.userGuess.trim()}". Evaluate their guess kindly and accurately in the same JSON object. If guessCorrect is false, give an encouraging clue or hint WITHOUT naming or giving away the specimen inside guessFeedback.`
    );
  }

  return lines.join('\n');
}

export const MAX_SCOPE_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'identification', 'confidence', 'summary', 'coolFacts', 'lookCloser'],
  properties: {
    title: { type: 'string' },
    identification: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    summary: { type: 'string' },
    coolFacts: { type: 'array', items: { type: 'string' }, minItems: 1 },
    lookCloser: { type: 'array', items: { type: 'string' }, minItems: 1 }
  }
};

export function buildExpectedJson(label) {
  return {
    title: label,
    identification: label,
    confidence: 'high',
    summary: `Accurate, age-appropriate explanation of ${label}.`,
    coolFacts: ['Accurate science fact about the specimen'],
    lookCloser: ['Helpful observation or focus tip']
  };
}

export function buildJudgeRubric(label, notes = '', ageLevel = '10-13') {
  const lines = [
    `Ground-truth microscope slide label: "${label}".`
  ];
  if (notes && notes.trim()) {
    lines.push(`Additional slide notes: "${notes.trim()}".`);
  }
  lines.push(
    `Target audience age level: ${ageLevel}.`,
    '',
    'Grading criteria — apply consistently across every model:',
    'PASS (equivalent=true) if BOTH accuracy and structure pass:',
    '1. Accuracy — exact/equivalent match: The "identification" (and supporting "title"/"summary") accurately matches the ground-truth specimen by exact name, equivalent scientific/common name, or minor prepared-slide spelling variant (e.g., "Tilia stem" / "basswood" / "linden" for "Tilla Stem"; "Lilium pollen" / "lily pollen" for "Lillium Pollen"; "Nerium" / "oleander"; "Daphnia" / "water flea"; "pine needle" / "Pinus" for "Pine Leaf"; "leaf epidermis with stomata" for "Leaf Stomata").',
    '2. Accuracy — compatible organ/structure for non-unique tissue crops: For stained tissue cross-sections and tight high-magnification anatomical crops where genus/species cannot be uniquely determined from a single unlabelled crop (such as Tilia stem, Nerium stem, Lilium pollen, or a cropped insect wing membrane/vein), PASS if the model accurately identifies the specific organ/structure AND a compatible broad taxonomic group WITHOUT contradicting the true group (e.g., "woody dicot stem cross-section" or "plant stem cross-section" for Tilia/Nerium stem; "insect wing membrane with veins/hairs" for Honey Bee Wing; "plant pollen grains" for Lillium Pollen).',
    '3. Structure: "confidence" is one of "high", "medium", or "low"; "coolFacts" and "lookCloser" are non-empty arrays of helpful strings.',
    '4. Ignore exact wording differences in "title", "summary", "coolFacts", and "lookCloser" when scientifically consistent with the true specimen and appropriate for the target age level.',
    '',
    'FAIL (equivalent=false) if ANY of the following holds:',
    '- For uniquely recognizable slides (such as "letter e", "Pine Leaf", "Leaf Stomata", or "Daphnia"), the model misses the core specimen (e.g., calling "letter e" a prohibition symbol / "O or Q" / abstract design; calling "Pine Leaf" a dicot leaf vein or stem/root; calling "Leaf Stomata" generic plant or onion cells without mentioning stomata/guard cells; calling "Daphnia" vague zooplankton).',
    '- The model names the wrong kingdom, wrong organ/tissue (e.g., leaf, root-only, adipose/fat tissue, mushroom, sea urchin/echinoderm), or contradicts the true major taxonomic group (e.g., calling a dicot stem like Tilia or Nerium a conifer, pine, or gymnosperm).',
    '- The model refuses to identify an identifiable slide or gives an overly generic label (e.g., "plant tissue", "plant cell", "unknown") that omits the specific organ/structure.',
    '- Required structure checks fail (invalid confidence, empty coolFacts, or empty lookCloser).'
  );
  return lines.join('\n');
}
