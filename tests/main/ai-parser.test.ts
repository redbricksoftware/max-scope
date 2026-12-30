import { describe, expect, it } from 'vitest';
import { parseIdentifyResponse, parseQuestVerifyResponse } from '@main/ai/parser';

describe('parseIdentifyResponse', () => {
  it('parses clean JSON with all fields including Guess-First fields', () => {
    const raw = JSON.stringify({
      title: 'Table Salt Crystals',
      identification: 'Sodium chloride (halite) crystals',
      confidence: 'high',
      summary: 'These tiny shiny cubes are crystals of table salt.',
      coolFacts: [
        'Salt crystals naturally grow in cube shapes.',
        'Each cube is made of sodium and chlorine atoms lined up neatly.'
      ],
      lookCloser: [
        'Check if any edges look stepped like tiny staircases.',
        'Try shining light from the side to make the flat faces sparkle.'
      ],
      guessFeedback: 'Awesome guess! You spotted the boxy crystal shape right away.',
      guessCorrect: true
    });

    const parsed = parseIdentifyResponse(raw, true);

    expect(parsed).toEqual({
      title: 'Table Salt Crystals',
      identification: 'Sodium chloride (halite) crystals',
      confidence: 'high',
      summary: 'These tiny shiny cubes are crystals of table salt.',
      coolFacts: [
        'Salt crystals naturally grow in cube shapes.',
        'Each cube is made of sodium and chlorine atoms lined up neatly.'
      ],
      lookCloser: [
        'Check if any edges look stepped like tiny staircases.',
        'Try shining light from the side to make the flat faces sparkle.'
      ],
      guessFeedback: 'Awesome guess! You spotted the boxy crystal shape right away.',
      guessCorrect: true
    });
  });

  it('omits guess fields when hasGuess is false even if the model returned them', () => {
    const raw = JSON.stringify({
      title: 'Leaf Vein',
      identification: 'Maple leaf vein network',
      confidence: 'medium',
      summary: 'Branching tubes carry water through the leaf.',
      coolFacts: ['Veins work like tiny highways for water.'],
      lookCloser: ['Look where the smaller veins branch off the main stem.'],
      guessFeedback: 'Should not appear',
      guessCorrect: false
    });

    const parsed = parseIdentifyResponse(raw, false);

    expect(parsed.guessFeedback).toBeUndefined();
    expect(parsed.guessCorrect).toBeUndefined();
  });

  it('strips ```json ... ``` markdown fences and handles surrounding prose', () => {
    const raw = [
      'Here is what I found:',
      '```json',
      JSON.stringify({
        title: 'Cotton Thread',
        identification: 'Woven cotton fibers',
        confidence: 'HIGH',
        summary: 'Twisted soft ribbons weave together tightly.',
        coolFacts: ['Cotton fibers are hollow tubes.'],
        lookCloser: ['Trace one single fiber across the weave.']
      }),
      '```',
      'Happy exploring!'
    ].join('\n');

    const parsed = parseIdentifyResponse(raw, false);

    expect(parsed.title).toBe('Cotton Thread');
    expect(parsed.identification).toBe('Woven cotton fibers');
    expect(parsed.confidence).toBe('high');
    expect(parsed.coolFacts).toEqual(['Cotton fibers are hollow tubes.']);
    expect(parsed.lookCloser).toEqual(['Trace one single fiber across the weave.']);
  });

  it('tolerates missing optional arrays and invalid confidence values', () => {
    const raw = JSON.stringify({
      title: 'Mystery Dot',
      identification: 'Printed ink dot',
      confidence: 'super-duper-sure',
      summary: 'Tiny cyan and magenta ink dots blend together.'
    });

    const parsed = parseIdentifyResponse(raw, false);

    expect(parsed.title).toBe('Mystery Dot');
    expect(parsed.identification).toBe('Printed ink dot');
    expect(parsed.confidence).toBe('medium');
    expect(parsed.summary).toBe('Tiny cyan and magenta ink dots blend together.');
    expect(parsed.coolFacts.length).toBeGreaterThan(0);
    expect(parsed.lookCloser.length).toBeGreaterThan(0);
  });

  it('falls back gracefully on plain non-JSON prose without throwing', () => {
    const prose = 'This image looks like a fuzzy orange peel with tiny oil bumps all over it.';

    const parsed = parseIdentifyResponse(prose, false);

    expect(parsed.title).toBe('Microscope Discovery');
    expect(parsed.confidence).toBe('low');
    expect(parsed.summary).toBe(prose);
    expect(parsed.coolFacts.length).toBeGreaterThan(0);
    expect(parsed.lookCloser.length).toBeGreaterThan(0);
  });

  it('falls back gracefully on malformed JSON inside markdown fences', () => {
    const raw = '```json\n{ "title": "Oops", broken }\n```';

    const parsed = parseIdentifyResponse(raw, true);

    expect(parsed.title).toBe('Microscope Discovery');
    expect(parsed.confidence).toBe('low');
    expect(parsed.summary).toContain('"title": "Oops"');
    expect(parsed.coolFacts.length).toBeGreaterThan(0);
    expect(parsed.lookCloser.length).toBeGreaterThan(0);
    expect(parsed.guessCorrect).toBeUndefined();
    expect(parsed.guessFeedback).toBe(
      "Nice guess! Click Reveal Answer when you're ready to see what we spotted."
    );
    expect(parsed.guessFeedback).not.toMatch(/summary above/i);
  });

  it('handles empty or whitespace-only responses cleanly', () => {
    const parsed = parseIdentifyResponse('   \n  ', false);

    expect(parsed.title).toBe('Microscope Discovery');
    expect(parsed.confidence).toBe('low');
    expect(parsed.summary.length).toBeGreaterThan(0);
    expect(parsed.coolFacts.length).toBeGreaterThan(0);
    expect(parsed.lookCloser.length).toBeGreaterThan(0);
  });
});

describe('parseQuestVerifyResponse', () => {
  it('parses clean JSON verification result', () => {
    const raw = JSON.stringify({
      matches: true,
      feedback: 'Spot on! Those crisp square corners are classic salt crystals.',
      confidence: 'high'
    });

    expect(parseQuestVerifyResponse(raw)).toEqual({
      matches: true,
      feedback: 'Spot on! Those crisp square corners are classic salt crystals.',
      confidence: 'high'
    });
  });

  it('parses fenced JSON verification result', () => {
    const raw = '```json\n{"matches": false, "feedback": "Try zooming in on fabric threads.", "confidence": "medium"}\n```';

    expect(parseQuestVerifyResponse(raw)).toEqual({
      matches: false,
      feedback: 'Try zooming in on fabric threads.',
      confidence: 'medium'
    });
  });

  it('falls back gracefully on plain prose without throwing', () => {
    const prose = 'I can barely see anything because the image is blurry.';

    const parsed = parseQuestVerifyResponse(prose);

    expect(parsed).toEqual({
      matches: false,
      feedback: prose,
      confidence: 'low'
    });
  });

  it('covers surrounding prose, array/empty/clamped JSON, spoiler scrubbing, and quest fallbacks', () => {
    expect(parseIdentifyResponse('Sure! {"title":"Salt"} Done', false).title).toBe('Salt');
    expect(parseIdentifyResponse('oops {not json}', false).title).toBe('Microscope Discovery');
    expect(parseIdentifyResponse('[1,2,3]', false).title).toBe('Microscope Discovery');
    expect(parseIdentifyResponse('   ', true).guessFeedback).toContain('Reveal Answer');
    expect(parseIdentifyResponse('```json\n{"title":"Open"}\n', false).title).toBe('Open');

    const emptyObj = parseIdentifyResponse('{}', false);
    expect(emptyObj.title).toBe('Microscope Discovery');
    expect(emptyObj.identification).toBe('Microscope Discovery');
    expect(emptyObj.confidence).toBe('medium');

    const longAndNoisy = parseIdentifyResponse(
      JSON.stringify({
        title: 'A'.repeat(120),
        identification: 'Ant',
        confidence: 42,
        coolFacts: [123, '', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6'],
        lookCloser: 'not-an-array',
        guessCorrect: false,
        guessFeedback: 'Not an Ant, keep looking!'
      }),
      true
    );
    expect(longAndNoisy.title).toHaveLength(100);
    expect(longAndNoisy.coolFacts).toEqual(['f1', 'f2', 'f3', 'f4', 'f5']);
    expect(longAndNoisy.guessFeedback).toBe('Not an Ant, keep looking!');

    const parenLeak = parseIdentifyResponse(
      JSON.stringify({
        title: 'Onion Skin',
        identification: 'Onion Skin (Allium cepa)',
        confidence: 'high',
        summary: 'Layered cells.',
        guessCorrect: false,
        guessFeedback: 'Close, this looks like Allium cepa!'
      }),
      true
    );
    expect(parenLeak.guessFeedback).toContain('Reveal Answer');

    expect(parseQuestVerifyResponse('   ').feedback).toContain('clearly verify');
    expect(parseQuestVerifyResponse('{"matches": true}').feedback).toContain('Great job');
    expect(parseQuestVerifyResponse('{"matches": false}').feedback).toContain('Keep exploring');
    expect(parseQuestVerifyResponse('{"matches": true, "confidence": "nope"}').confidence).toBe(
      'medium'
    );
  });
});
