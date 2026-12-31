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

const OPENAI_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const OPENAI_MODELS_ENDPOINT = 'https://api.openai.com/v1/models';
const PROVIDER_LABEL = 'OpenAI';

type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAIContentPart[];
}

interface OpenAIResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}

function extractText(data: unknown): string {
  const content = (data as OpenAIResponse | null)?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .filter((part): part is { type?: string; text: string } => typeof part?.text === 'string')
      .map((part) => part.text)
      .join('\n')
      .trim();
  }
  return '';
}

export class OpenAIAIProvider implements AIProvider {
  readonly kind = 'openai' as const;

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

  private async chatCompletion(
    messages: OpenAIMessage[],
    maxCompletionTokens: number
  ): Promise<string> {
    const data = await postJson(
      this.fetchImpl,
      OPENAI_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model: this.model,
          max_completion_tokens: maxCompletionTokens,
          messages
        })
      },
      this.context
    );
    return extractText(data);
  }

  async identifySpecimen(req: IdentifyRequest): Promise<IdentifyResponse> {
    const text = await this.chatCompletion(
      [
        { role: 'system', content: buildSystemPrompt(req.ageLevel, req.locale) },
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: `data:${req.mimeType};base64,${req.imageBase64}` }
            },
            { type: 'text', text: buildIdentifyUserPrompt(req) }
          ]
        }
      ],
      4096
    );

    return parseIdentifyResponse(text, Boolean(req.userGuess?.trim()));
  }

  async followUpChat(req: FollowUpRequest): Promise<FollowUpResponse> {
    const messages: OpenAIMessage[] = [
      {
        role: 'system',
        content: buildFollowUpSystemPrompt(
          req.ageLevel,
          req.specimenTitle,
          req.analysisSummary,
          req.locale
        )
      },
      ...sanitizeChatHistory(req.history).map((msg) => ({
        role: msg.role,
        content: msg.content
      }))
    ];

    const userPrompt = buildFollowUpUserPrompt(req.question);
    if (req.imageBase64 && req.mimeType) {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: { url: `data:${req.mimeType};base64,${req.imageBase64}` }
          },
          { type: 'text', text: userPrompt }
        ]
      });
    } else {
      messages.push({ role: 'user', content: userPrompt });
    }

    const reply = await this.chatCompletion(messages, 2048);
    return { reply: sanitizeFollowUpReply(reply) };
  }

  async verifyQuestStep(req: QuestVerifyRequest): Promise<QuestVerifyResponse> {
    const text = await this.chatCompletion(
      [
        { role: 'system', content: buildSystemPrompt(req.ageLevel, req.locale) },
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: { url: `data:${req.mimeType};base64,${req.imageBase64}` }
            },
            { type: 'text', text: buildQuestVerifyPrompt(req) }
          ]
        }
      ],
      1024
    );

    return parseQuestVerifyResponse(text);
  }

  async testConnection(): Promise<{ ok: boolean; error?: string }> {
    return runConnectionCheck(async () => {
      await this.chatCompletion(
        [
          { role: 'system', content: 'Respond briefly.' },
          { role: 'user', content: 'Reply with OK.' }
        ],
        128
      );
    }, this.context);
  }

  async listModels(): Promise<AIModelOption[]> {
    const json = (await getJson(
      this.fetchImpl,
      OPENAI_MODELS_ENDPOINT,
      {
        headers: {
          Authorization: `Bearer ${this.apiKey}`
        }
      },
      this.context
    )) as { data?: Array<{ id?: unknown; created?: unknown }> };

    const allowedPrefix = /^(gpt-|o1|o3|o4|chatgpt-)/i;
    const excluded =
      /(realtime|audio|transcribe|tts|search|instruct|embedding|moderation|dall-e|whisper|codex)/i;
    const seen = new Set<string>();
    const entries: Array<{ id: string; created: number }> = [];

    for (const item of json?.data ?? []) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || !allowedPrefix.test(id) || excluded.test(id) || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const created =
        typeof item?.created === 'number' && Number.isFinite(item.created) ? item.created : 0;
      entries.push({ id, created });
    }

    entries.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
    return entries.map(({ id }) => ({ id, label: id }));
  }
}
