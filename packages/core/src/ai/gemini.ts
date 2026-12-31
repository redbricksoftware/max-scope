import type {
  AIProvider,
  FollowUpRequest,
  FollowUpResponse,
  IdentifyRequest,
  IdentifyResponse,
  QuestVerifyRequest,
  QuestVerifyResponse
} from '../providers/ai';
import type { AIModelOption } from '../types';
import { getJson, postJson, runConnectionCheck, type RequestContext } from './errors';
import {
  parseIdentifyResponse,
  parseQuestVerifyResponse,
  sanitizeFollowUpReply
} from './parser';
import {
  buildFollowUpSystemPrompt,
  buildFollowUpUserPrompt,
  buildIdentifyUserPrompt,
  buildQuestVerifyPrompt,
  buildSystemPrompt,
  sanitizeChatHistory
} from './prompts';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
const PROVIDER_LABEL = 'Google Gemini';

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
}

function normalizeContents(contents: GeminiContent[]): GeminiContent[] {
  const normalized: GeminiContent[] = [];

  for (const entry of contents) {
    // Gemini generateContent requires conversations to start with a 'user' turn.
    if (normalized.length === 0 && entry.role !== 'user') {
      continue;
    }

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === entry.role) {
      prev.parts = [...prev.parts, ...entry.parts];
    } else {
      normalized.push({ role: entry.role, parts: [...entry.parts] });
    }
  }

  return normalized;
}

function extractText(data: unknown): string {
  const parts = (data as GeminiResponse | null)?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((part): part is { text: string } => typeof part?.text === 'string')
    .map((part) => part.text)
    .join('\n')
    .trim();
}

export class GeminiAIProvider implements AIProvider {
  readonly kind = 'gemini' as const;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private get context(): RequestContext {
    return {
      apiKey: this.apiKey,
      providerLabel: PROVIDER_LABEL,
      model: this.model
    };
  }

  private get endpoint(): string {
    return `${GEMINI_BASE_URL}/${encodeURIComponent(this.model)}:generateContent`;
  }

  private async generateContent(
    systemInstruction: string,
    contents: GeminiContent[],
    maxOutputTokens: number
  ): Promise<string> {
    const data = await postJson(
      this.fetchImpl,
      this.endpoint,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }]
          },
          contents,
          generationConfig: {
            maxOutputTokens
          }
        })
      },
      this.context
    );
    return extractText(data);
  }

  async identifySpecimen(req: IdentifyRequest): Promise<IdentifyResponse> {
    const text = await this.generateContent(
      buildSystemPrompt(req.ageLevel, req.locale),
      [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: req.mimeType,
                data: req.imageBase64
              }
            },
            {
              text: buildIdentifyUserPrompt(req)
            }
          ]
        }
      ],
      4096
    );

    return parseIdentifyResponse(text, Boolean(req.userGuess?.trim()));
  }

  async followUpChat(req: FollowUpRequest): Promise<FollowUpResponse> {
    const contents: GeminiContent[] = sanitizeChatHistory(req.history).map((msg) => ({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }]
    }));

    const userParts: GeminiPart[] = [];
    if (req.imageBase64 && req.mimeType) {
      userParts.push({
        inlineData: {
          mimeType: req.mimeType,
          data: req.imageBase64
        }
      });
    }
    userParts.push({ text: buildFollowUpUserPrompt(req.question) });
    contents.push({ role: 'user', parts: userParts });

    const reply = await this.generateContent(
      buildFollowUpSystemPrompt(req.ageLevel, req.specimenTitle, req.analysisSummary, req.locale),
      normalizeContents(contents),
      2048
    );

    return { reply: sanitizeFollowUpReply(reply) };
  }

  async verifyQuestStep(req: QuestVerifyRequest): Promise<QuestVerifyResponse> {
    const text = await this.generateContent(
      buildSystemPrompt(req.ageLevel, req.locale),
      [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: req.mimeType,
                data: req.imageBase64
              }
            },
            {
              text: buildQuestVerifyPrompt(req)
            }
          ]
        }
      ],
      1024
    );

    return parseQuestVerifyResponse(text);
  }

  async testConnection(): Promise<{ ok: boolean; error?: string }> {
    return runConnectionCheck(async () => {
      await this.generateContent(
        'Respond briefly.',
        [{ role: 'user', parts: [{ text: 'Reply with OK.' }] }],
        128
      );
    }, this.context);
  }

  async listModels(): Promise<AIModelOption[]> {
    const json = (await getJson(
      this.fetchImpl,
      `${GEMINI_BASE_URL}?pageSize=100`,
      {
        headers: {
          'x-goog-api-key': this.apiKey
        }
      },
      this.context
    )) as {
      models?: Array<{
        name?: unknown;
        displayName?: unknown;
        supportedGenerationMethods?: unknown;
      }>;
    };

    const excluded =
      /(embedding|aqa|tts|imagen|veo|native-audio|computer-use|robotics|deep-research)/i;
    const seen = new Set<string>();
    const options: AIModelOption[] = [];

    for (const item of json?.models ?? []) {
      const methods = Array.isArray(item?.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (!methods.includes('generateContent')) {
        continue;
      }
      const rawName = typeof item?.name === 'string' ? item.name.trim() : '';
      const id = rawName.replace(/^models\//, '');
      if (!id || !id.startsWith('gemini-') || excluded.test(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const displayName =
        typeof item?.displayName === 'string' && item.displayName.trim().length > 0
          ? item.displayName.trim()
          : id;
      options.push({ id, label: displayName });
    }
    return options;
  }
}
