import { describe, expect, it, vi } from 'vitest';
import { AIProviderError } from '@shared/errors';
import { HostedAIProvider } from '@shared/providers/hosted-ai.stub';
import { AnthropicAIProvider } from '@main/ai/anthropic';
import { GeminiAIProvider } from '@main/ai/gemini';
import { OpenAIAIProvider } from '@main/ai/openai';
import { createAIProvider } from '@main/ai/factory';
import {
  buildFollowUpUserPrompt,
  buildIdentifyUserPrompt,
  buildQuestVerifyPrompt,
  buildSystemPrompt
} from '@main/ai/prompts';

const SAMPLE_IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status });
}

const IDENTIFY_JSON = JSON.stringify({
  title: 'Salt Crystal',
  identification: 'Sodium chloride',
  confidence: 'high',
  summary: 'Tiny shiny cube crystals.',
  coolFacts: ['Salt grows in cubes.'],
  lookCloser: ['Check the flat corners.'],
  guessFeedback: 'Great guess!',
  guessCorrect: true
});

const VERIFY_JSON = JSON.stringify({
  matches: true,
  feedback: 'Nice find! Those are clearly crystal cubes.',
  confidence: 'high'
});

describe('prompts', () => {
  it('tailors vocabulary instructions for each age band and warns on blurry images', () => {
    const explorer = buildSystemPrompt('6-9');
    const investigator = buildSystemPrompt('10-13');
    const scientist = buildSystemPrompt('14+');

    expect(explorer).not.toBe(investigator);
    expect(investigator).not.toBe(scientist);
    expect(explorer.toLowerCase()).toContain('blurry');
    expect(investigator.toLowerCase()).toContain('blurry');
    expect(scientist.toLowerCase()).toContain('blurry');
  });

  it('includes Guess-First instructions only when a guess is provided', () => {
    const withoutGuess = buildIdentifyUserPrompt({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      ageLevel: '6-9'
    });
    const withGuess = buildIdentifyUserPrompt({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      ageLevel: '6-9',
      userGuess: 'sugar'
    });

    expect(withoutGuess).not.toContain('guessFeedback');
    expect(withGuess).toContain('sugar');
    expect(withGuess).toContain('guessFeedback');
    expect(withGuess).toContain('guessCorrect');
    expect(withGuess).toMatch(/without naming/i);
  });

  it('includes quest title and step prompt in quest verification prompt', () => {
    const prompt = buildQuestVerifyPrompt({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find a salt crystal',
      ageLevel: '10-13'
    });

    expect(prompt).toContain('Kitchen Lab');
    expect(prompt).toContain('Find a salt crystal');
    expect(prompt).toContain('matches');
  });
});

describe('AnthropicAIProvider', () => {
  const apiKey = 'sk-ant-secret-test-key-1234';
  const model = 'claude-sonnet-4-20250514';

  it('sends correct headers, endpoint, and base64 image block for identifySpecimen', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        content: [{ type: 'text', text: IDENTIFY_JSON }]
      })
    );

    const provider = new AnthropicAIProvider(apiKey, model, fetchMock);
    const result = await provider.identifySpecimen({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      ageLevel: '6-9',
      userGuess: 'salt'
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    });

    const payload = JSON.parse(init.body as string);
    expect(payload.model).toBe(model);
    expect(payload.messages[0].content[0]).toEqual({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/jpeg',
        data: SAMPLE_IMAGE
      }
    });

    expect(result.title).toBe('Salt Crystal');
    expect(result.guessCorrect).toBe(true);
  });

  it('supports followUpChat, verifyQuestStep, and testConnection', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ content: [{ type: 'text', text: 'Because cubes pack tightly!' }] }))
      .mockResolvedValueOnce(jsonResponse({ content: [{ type: 'text', text: VERIFY_JSON }] }))
      .mockResolvedValueOnce(jsonResponse({ content: [{ type: 'text', text: 'OK' }] }));

    const provider = new AnthropicAIProvider(apiKey, model, fetchMock);

    const chat = await provider.followUpChat({
      specimenTitle: 'Salt Crystal',
      analysisSummary: 'Tiny cubes.',
      history: [{ id: '1', role: 'user', content: 'Hi', createdAt: '2026-01-01T00:00:00Z' }],
      question: 'Why is it a cube?',
      ageLevel: '10-13',
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg'
    });
    expect(chat.reply).toBe('Because cubes pack tightly!');
    const chatPayload = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(chatPayload.messages).toHaveLength(1);
    expect(chatPayload.messages[0].role).toBe('user');
    expect(chatPayload.messages[0].content).toEqual([
      { type: 'text', text: 'Hi' },
      {
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/jpeg',
          data: SAMPLE_IMAGE
        }
      },
      { type: 'text', text: buildFollowUpUserPrompt('Why is it a cube?') }
    ]);

    const verify = await provider.verifyQuestStep({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find a salt crystal',
      ageLevel: '10-13'
    });
    expect(verify.matches).toBe(true);

    const conn = await provider.testConnection();
    expect(conn).toEqual({ ok: true });
  });

  it('normalizes followUpChat history to drop leading assistant messages and merge adjacent same-role turns', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ content: [{ type: 'text', text: 'Merged!' }] }));

    const provider = new AnthropicAIProvider(apiKey, model, fetchMock);
    await provider.followUpChat({
      specimenTitle: 'Salt Crystal',
      analysisSummary: 'Tiny cubes.',
      history: [
        { id: '0', role: 'assistant', content: 'Welcome explorer!', createdAt: '2026-01-01T00:00:00Z' },
        { id: '1', role: 'user', content: 'First question', createdAt: '2026-01-01T00:01:00Z' },
        { id: '2', role: 'user', content: 'Second thought', createdAt: '2026-01-01T00:02:00Z' },
        { id: '3', role: 'assistant', content: 'Part A', createdAt: '2026-01-01T00:03:00Z' },
        { id: '4', role: 'assistant', content: 'Part B', createdAt: '2026-01-01T00:04:00Z' }
      ],
      question: 'Follow up?',
      ageLevel: '10-13'
    });

    const payload = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(payload.messages).toEqual([
      { role: 'user', content: 'First question\n\nSecond thought' },
      { role: 'assistant', content: 'Part A\n\nPart B' },
      { role: 'user', content: buildFollowUpUserPrompt('Follow up?') }
    ]);
  });
});

describe('GeminiAIProvider', () => {
  const apiKey = 'AIza-secret-gemini-key-5678';
  const model = 'gemini-2.5-flash';

  it('uses x-goog-api-key header (never query param) and inlineData for identifySpecimen', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        candidates: [{ content: { parts: [{ text: IDENTIFY_JSON }] } }]
      })
    );

    const provider = new GeminiAIProvider(apiKey, model, fetchMock);
    const result = await provider.identifySpecimen({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      ageLevel: '10-13'
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`
    );
    expect(url).not.toContain(apiKey);
    expect(url).not.toContain('key=');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'x-goog-api-key': apiKey,
      'content-type': 'application/json'
    });

    const payload = JSON.parse(init.body as string);
    expect(payload.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(4096);
    expect(payload.generationConfig.thinkingConfig).toBeUndefined();
    expect(payload.contents[0].parts[0]).toEqual({
      inlineData: {
        mimeType: 'image/jpeg',
        data: SAMPLE_IMAGE
      }
    });

    expect(result.title).toBe('Salt Crystal');
    expect(result.guessCorrect).toBeUndefined();
  });

  it('supports followUpChat, verifyQuestStep, and testConnection', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ candidates: [{ content: { parts: [{ text: 'Crystals form flat faces.' }] } }] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [{ content: { parts: [{ text: VERIFY_JSON }] } }] }))
      .mockResolvedValueOnce(jsonResponse({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }));

    const provider = new GeminiAIProvider(apiKey, model, fetchMock);

    const chat = await provider.followUpChat({
      specimenTitle: 'Salt Crystal',
      analysisSummary: 'Tiny cubes.',
      history: [{ id: '1', role: 'assistant', content: 'Hello!', createdAt: '2026-01-01T00:00:00Z' }],
      question: 'Why flat faces?',
      ageLevel: '14+'
    });
    expect(chat.reply).toBe('Crystals form flat faces.');
    const chatPayload = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(chatPayload.contents[0].role).toBe('user');
    expect(chatPayload.contents).toEqual([
      { role: 'user', parts: [{ text: buildFollowUpUserPrompt('Why flat faces?') }] }
    ]);
    expect(chatPayload.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(2048);

    const verify = await provider.verifyQuestStep({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find a crystal',
      ageLevel: '14+'
    });
    expect(verify.matches).toBe(true);
    const verifyPayload = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(verifyPayload.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(1024);

    expect(await provider.testConnection()).toEqual({ ok: true });
    const connPayload = JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string);
    expect(connPayload.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(128);
  });

  it('normalizes followUpChat contents by dropping leading model turns and merging same-role turns', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse({ candidates: [{ content: { parts: [{ text: 'Merged!' }] } }] })
      );

    const provider = new GeminiAIProvider(apiKey, model, fetchMock);
    await provider.followUpChat({
      specimenTitle: 'Salt Crystal',
      analysisSummary: 'Tiny cubes.',
      history: [
        { id: '0', role: 'assistant', content: 'Welcome!', createdAt: '2026-01-01T00:00:00Z' },
        { id: '1', role: 'user', content: 'First', createdAt: '2026-01-01T00:01:00Z' },
        { id: '2', role: 'user', content: 'Second', createdAt: '2026-01-01T00:02:00Z' },
        { id: '3', role: 'assistant', content: 'Reply A', createdAt: '2026-01-01T00:03:00Z' },
        { id: '4', role: 'assistant', content: 'Reply B', createdAt: '2026-01-01T00:04:00Z' }
      ],
      question: 'Follow up?',
      ageLevel: '10-13'
    });

    const payload = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(payload.contents).toEqual([
      { role: 'user', parts: [{ text: 'First' }, { text: 'Second' }] },
      { role: 'model', parts: [{ text: 'Reply A' }, { text: 'Reply B' }] },
      { role: 'user', parts: [{ text: buildFollowUpUserPrompt('Follow up?') }] }
    ]);
  });
});

describe('OpenAIAIProvider', () => {
  const apiKey = 'sk-openai-secret-key-9999';
  const model = 'gpt-4o-mini';

  it('sends Bearer auth, chat/completions endpoint, and image_url data URI', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        choices: [{ message: { content: IDENTIFY_JSON } }]
      })
    );

    const provider = new OpenAIAIProvider(apiKey, model, fetchMock);
    const result = await provider.identifySpecimen({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      ageLevel: '14+'
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    });

    const payload = JSON.parse(init.body as string);
    expect(payload.model).toBe(model);
    expect(payload.max_completion_tokens).toBe(4096);
    expect(payload.max_tokens).toBeUndefined();
    expect(payload.messages[1].content[0]).toEqual({
      type: 'image_url',
      image_url: {
        url: `data:image/jpeg;base64,${SAMPLE_IMAGE}`
      }
    });

    expect(result.title).toBe('Salt Crystal');
  });

  it('supports followUpChat, verifyQuestStep, and testConnection', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'Atom grids!' } }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: VERIFY_JSON } }] }))
      .mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'OK' } }] }));

    const provider = new OpenAIAIProvider(apiKey, model, fetchMock);

    const chat = await provider.followUpChat({
      specimenTitle: 'Salt',
      analysisSummary: 'Cubes',
      history: [],
      question: 'What makes cubes?',
      ageLevel: '6-9'
    });
    expect(chat.reply).toBe('Atom grids!');

    const verify = await provider.verifyQuestStep({
      imageBase64: SAMPLE_IMAGE,
      mimeType: 'image/jpeg',
      questTitle: 'Kitchen Lab',
      stepPrompt: 'Find salt',
      ageLevel: '6-9'
    });
    expect(verify.matches).toBe(true);

    expect(await provider.testConnection()).toEqual({ ok: true });

    const chatPayload = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    const verifyPayload = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    const connPayload = JSON.parse((fetchMock.mock.calls[2][1] as RequestInit).body as string);
    expect(chatPayload.max_completion_tokens).toBe(2048);
    expect(chatPayload.max_tokens).toBeUndefined();
    expect(verifyPayload.max_completion_tokens).toBe(1024);
    expect(verifyPayload.max_tokens).toBeUndefined();
    expect(connPayload.max_completion_tokens).toBe(128);
    expect(connPayload.max_tokens).toBeUndefined();
  });
});

describe('error mapping and secret scrubbing', () => {
  const secretKey = 'sk-super-secret-do-not-leak-4242';

  const providers = [
    {
      name: 'Anthropic',
      make: (fetchImpl: typeof fetch) =>
        new AnthropicAIProvider(secretKey, 'claude-sonnet-4-20250514', fetchImpl)
    },
    {
      name: 'Gemini',
      make: (fetchImpl: typeof fetch) =>
        new GeminiAIProvider(secretKey, 'gemini-2.5-flash', fetchImpl)
    },
    {
      name: 'OpenAI',
      make: (fetchImpl: typeof fetch) =>
        new OpenAIAIProvider(secretKey, 'gpt-4o-mini', fetchImpl)
    }
  ];

  for (const { name, make } of providers) {
    it(`${name}: maps 401 and 403 to INVALID_KEY without leaking apiKey`, async () => {
      for (const status of [401, 403]) {
        const fetchMock = vi
          .fn()
          .mockResolvedValue(
            textResponse(JSON.stringify({ error: { message: `Bad key: ${secretKey}` } }), status)
          );
        const provider = make(fetchMock);

        await expect(
          provider.identifySpecimen({
            imageBase64: SAMPLE_IMAGE,
            mimeType: 'image/jpeg',
            ageLevel: '6-9'
          })
        ).rejects.toSatisfy((err: unknown) => {
          expect(err).toBeInstanceOf(AIProviderError);
          const aiErr = err as AIProviderError;
          expect(aiErr.code).toBe('INVALID_KEY');
          expect(aiErr.status).toBe(status);
          expect(aiErr.message).not.toContain(secretKey);
          expect(aiErr.message.toLowerCase()).toContain('key');
          return true;
        });
      }
    });

    it(`${name}: maps 429 to RATE_LIMITED without leaking apiKey`, async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          textResponse(JSON.stringify({ error: { message: `Rate limit for ${secretKey}` } }), 429)
        );
      const provider = make(fetchMock);

      await expect(
        provider.identifySpecimen({
          imageBase64: SAMPLE_IMAGE,
          mimeType: 'image/jpeg',
          ageLevel: '6-9'
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(AIProviderError);
        const aiErr = err as AIProviderError;
        expect(aiErr.code).toBe('RATE_LIMITED');
        expect(aiErr.status).toBe(429);
        expect(aiErr.message).not.toContain(secretKey);
        return true;
      });
    });

    it(`${name}: maps 404 model error to INVALID_MODEL without leaking apiKey`, async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          textResponse(
            JSON.stringify({ error: { message: `Model not found for key ${secretKey}` } }),
            404
          )
        );
      const provider = make(fetchMock);

      await expect(
        provider.identifySpecimen({
          imageBase64: SAMPLE_IMAGE,
          mimeType: 'image/jpeg',
          ageLevel: '6-9'
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(AIProviderError);
        const aiErr = err as AIProviderError;
        expect(aiErr.code).toBe('INVALID_MODEL');
        expect(aiErr.status).toBe(404);
        expect(aiErr.message).not.toContain(secretKey);
        return true;
      });
    });

    it(`${name}: maps network TypeError to NETWORK_ERROR offline message without leaking apiKey`, async () => {
      const fetchMock = vi.fn().mockRejectedValue(new TypeError(`fetch failed with ${secretKey}`));
      const provider = make(fetchMock);

      await expect(
        provider.identifySpecimen({
          imageBase64: SAMPLE_IMAGE,
          mimeType: 'image/jpeg',
          ageLevel: '6-9'
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(AIProviderError);
        const aiErr = err as AIProviderError;
        expect(aiErr.code).toBe('NETWORK_ERROR');
        expect(aiErr.message).not.toContain(secretKey);
        expect(aiErr.message.toLowerCase()).toMatch(/connection|internet|offline|reach/);
        return true;
      });
    });

    it(`${name}: scrubs echoed apiKey from 500 error bodies and testConnection failures`, async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          textResponse(JSON.stringify({ error: { message: `Boom ${secretKey}` } }), 500)
        );
      const provider = make(fetchMock);

      await expect(
        provider.identifySpecimen({
          imageBase64: SAMPLE_IMAGE,
          mimeType: 'image/jpeg',
          ageLevel: '6-9'
        })
      ).rejects.toSatisfy((err: unknown) => {
        expect(err).toBeInstanceOf(AIProviderError);
        expect((err as AIProviderError).message).not.toContain(secretKey);
        return true;
      });

      const conn = await provider.testConnection();
      expect(conn.ok).toBe(false);
      expect(conn.error).toBeTruthy();
      expect(conn.error).not.toContain(secretKey);
    });

    it(`${name}: passes a timeout signal and maps TimeoutError/AbortError to NETWORK_ERROR`, async () => {
      for (const errorName of ['TimeoutError', 'AbortError']) {
        const timeoutErr = new DOMException('Request timed out', errorName);
        const fetchMock = vi.fn().mockRejectedValue(timeoutErr);
        const provider = make(fetchMock);

        await expect(
          provider.identifySpecimen({
            imageBase64: SAMPLE_IMAGE,
            mimeType: 'image/jpeg',
            ageLevel: '6-9'
          })
        ).rejects.toSatisfy((err: unknown) => {
          expect(err).toBeInstanceOf(AIProviderError);
          const aiErr = err as AIProviderError;
          expect(aiErr.code).toBe('NETWORK_ERROR');
          expect(aiErr.message).toBe(
            'The AI request timed out. Check your internet connection and try again.'
          );
          return true;
        });

        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.signal).toBeDefined();
      }
    });
  }
});

describe('createAIProvider', () => {
  it('returns HostedAIProvider for hosted kind even without an apiKey', () => {
    const provider = createAIProvider('hosted', null, '');
    expect(provider).toBeInstanceOf(HostedAIProvider);
    expect(provider.kind).toBe('hosted');
  });

  it('creates BYOK providers and falls back to default model when model is blank', () => {
    const fetchMock = vi.fn();
    expect(createAIProvider('anthropic', 'key-a', '', fetchMock)).toBeInstanceOf(
      AnthropicAIProvider
    );
    expect(createAIProvider('gemini', 'key-g', '  ', fetchMock)).toBeInstanceOf(GeminiAIProvider);
    expect(createAIProvider('openai', 'key-o', 'gpt-4o', fetchMock)).toBeInstanceOf(
      OpenAIAIProvider
    );
  });

  it('throws AIProviderError with MISSING_KEY when BYOK apiKey is missing or blank', () => {
    expect(() => createAIProvider('anthropic', null, 'claude-sonnet-4-20250514')).toThrow(
      AIProviderError
    );
    try {
      createAIProvider('openai', '   ', 'gpt-4o-mini');
    } catch (err) {
      expect(err).toBeInstanceOf(AIProviderError);
      expect((err as AIProviderError).code).toBe('MISSING_KEY');
    }
  });
});

describe('listModels', () => {
  it('Anthropic listModels queries GET /v1/models and deduplicates results', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' },
            { id: 'claude-sonnet-4-20250514', display_name: 'Duplicate' },
            { id: 'claude-3-5-haiku-latest' }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const provider = new AnthropicAIProvider('sk-ant-key', 'claude-sonnet-4-20250514', fetchMock);
    const models = await provider.listModels();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.anthropic.com/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          'x-api-key': 'sk-ant-key',
          'anthropic-version': '2023-06-01'
        })
      })
    );
    expect(models).toEqual([
      { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
      { id: 'claude-3-5-haiku-latest', label: 'claude-3-5-haiku-latest' }
    ]);
  });

  it('Gemini listModels filters to generateContent gemini models and sends key in header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-2.5-flash',
              displayName: 'Gemini 2.5 Flash',
              supportedGenerationMethods: ['generateContent']
            },
            {
              name: 'models/gemini-2.5-pro-tts',
              displayName: 'Gemini TTS',
              supportedGenerationMethods: ['generateContent']
            },
            {
              name: 'models/text-embedding-004',
              displayName: 'Embedding',
              supportedGenerationMethods: ['embedContent']
            },
            {
              name: 'models/imagen-3.0-generate',
              displayName: 'Imagen',
              supportedGenerationMethods: ['generateContent']
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const provider = new GeminiAIProvider('AIza-test-key', 'gemini-2.5-flash', fetchMock);
    const models = await provider.listModels();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100');
    expect(url).not.toContain('AIza-test-key');
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('AIza-test-key');
    expect(models).toEqual([{ id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' }]);
  });

  it('OpenAI listModels filters chat/vision models and sorts newest created first', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            { id: 'gpt-4o-mini', created: 100 },
            { id: 'gpt-4.1', created: 300 },
            { id: 'o4-mini', created: 200 },
            { id: 'gpt-4o-realtime-preview', created: 500 },
            { id: 'text-embedding-3-large', created: 600 },
            { id: 'dall-e-3', created: 700 },
            { id: 'whisper-1', created: 800 },
            { id: 'gpt-4o-transcribe', created: 900 }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const provider = new OpenAIAIProvider('sk-openai-key', 'gpt-4o-mini', fetchMock);
    const models = await provider.listModels();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/models',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ Authorization: 'Bearer sk-openai-key' })
      })
    );
    expect(models).toEqual([
      { id: 'gpt-4.1', label: 'gpt-4.1' },
      { id: 'o4-mini', label: 'o4-mini' },
      { id: 'gpt-4o-mini', label: 'gpt-4o-mini' }
    ]);
  });

  it('handles image attachments in OpenAI/Gemini followUpChat and array content extraction in OpenAI', async () => {
    const openAIFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: [
                  { type: 'text', text: 'First part.' },
                  { type: 'text', text: 'Second part.' }
                ]
              }
            }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const openai = new OpenAIAIProvider('sk-openai-key', 'gpt-4o-mini', openAIFetch);
    const oaiReply = await openai.followUpChat({
      specimenTitle: 'Salt',
      analysisSummary: 'Cubic crystal',
      history: [],
      question: 'Look at this corner?',
      ageLevel: '10-13',
      imageBase64: 'YWJj',
      mimeType: 'image/jpeg'
    });
    expect(oaiReply.reply).toBe('First part.\nSecond part.');
    const oaiBody = JSON.parse(String((openAIFetch.mock.calls[0][1] as RequestInit).body));
    expect(oaiBody.messages[1].content[0].type).toBe('image_url');

    const geminiFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Nice close-up!' }] } }]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const gemini = new GeminiAIProvider('AIza-test-key', 'gemini-2.5-flash', geminiFetch);
    const gemReply = await gemini.followUpChat({
      specimenTitle: 'Salt',
      analysisSummary: 'Cubic crystal',
      history: [],
      question: 'Zoomed view?',
      ageLevel: '10-13',
      imageBase64: 'YWJj',
      mimeType: 'image/jpeg'
    });
    expect(gemReply.reply).toBe('Nice close-up!');
    const gemBody = JSON.parse(String((geminiFetch.mock.calls[0][1] as RequestInit).body));
    expect(gemBody.contents[0].parts[0].inlineData.data).toBe('YWJj');
  });

  it('maps invalid JSON response, ECONNREFUSED network error, and aborted signals cleanly', async () => {
    const badJsonFetch = vi.fn().mockResolvedValue(
      new Response('not-json', { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    const openaiBad = new OpenAIAIProvider('sk-secret-bad', 'gpt-4o-mini', badJsonFetch);
    await expect(openaiBad.listModels()).rejects.toMatchObject({
      code: 'PROVIDER_ERROR'
    });

    const netErr = Object.assign(new Error('socket hang up'), { code: 'ECONNREFUSED' });
    const netFetch = vi.fn().mockRejectedValue(netErr);
    const openaiNet = new OpenAIAIProvider('sk-secret-net', 'gpt-4o-mini', netFetch);
    await expect(openaiNet.listModels()).rejects.toMatchObject({
      code: 'NETWORK_ERROR'
    });

    const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' });
    const abortFetch = vi.fn().mockRejectedValue(abortErr);
    const openaiAbort = new OpenAIAIProvider('sk-secret-abort', 'gpt-4o-mini', abortFetch);
    await expect(openaiAbort.listModels()).rejects.toMatchObject({
      code: 'NETWORK_ERROR'
    });
  });
});
