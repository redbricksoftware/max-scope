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

const ANTHROPIC_ENDPOINT = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_MODELS_ENDPOINT = 'https://api.anthropic.com/v1/models';
const ANTHROPIC_VERSION = '2023-06-01';
const PROVIDER_LABEL = 'Anthropic Claude';

type AnthropicContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image';
      source: {
        type: 'base64';
        media_type: string;
        data: string;
      };
    };

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: string }>;
}

type AnthropicMessage = {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
};

function toContentBlocks(content: string | AnthropicContentBlock[]): AnthropicContentBlock[] {
  return typeof content === 'string' ? [{ type: 'text', text: content }] : content;
}

function normalizeMessages(messages: AnthropicMessage[]): AnthropicMessage[] {
  const normalized: AnthropicMessage[] = [];

  for (const msg of messages) {
    // Anthropic Messages API requires the conversation to start with a 'user' message.
    if (normalized.length === 0 && msg.role !== 'user') {
      continue;
    }

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === msg.role) {
      if (typeof prev.content === 'string' && typeof msg.content === 'string') {
        prev.content = `${prev.content}\n\n${msg.content}`;
      } else {
        prev.content = [...toContentBlocks(prev.content), ...toContentBlocks(msg.content)];
      }
    } else {
      normalized.push({ role: msg.role, content: msg.content });
    }
  }

  return normalized;
}

function extractText(data: unknown): string {
  const content = (data as AnthropicResponse | null)?.content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block): block is { type: 'text'; text: string } => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

export class AnthropicAIProvider implements AIProvider {
  readonly kind = 'anthropic' as const;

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

  private async sendMessage(
    system: string,
    messages: Array<{ role: 'user' | 'assistant'; content: string | AnthropicContentBlock[] }>,
    maxTokens: number
  ): Promise<string> {
    const data = await postJson(
      this.fetchImpl,
      ANTHROPIC_ENDPOINT,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': ANTHROPIC_VERSION
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: maxTokens,
          system,
          messages
        })
      },
      this.context
    );
    return extractText(data);
  }

  async identifySpecimen(req: IdentifyRequest): Promise<IdentifyResponse> {
    const text = await this.sendMessage(
      buildSystemPrompt(req.ageLevel, req.locale),
      [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: req.mimeType,
                data: req.imageBase64
              }
            },
            {
              type: 'text',
              text: buildIdentifyUserPrompt(req)
            }
          ]
        }
      ],
      1024
    );

    return parseIdentifyResponse(text, Boolean(req.userGuess?.trim()));
  }

  async followUpChat(req: FollowUpRequest): Promise<FollowUpResponse> {
    const messages: Array<{ role: 'user' | 'assistant'; content: string | AnthropicContentBlock[] }> =
      sanitizeChatHistory(req.history).map((msg) => ({
        role: msg.role,
        content: msg.content
      }));

    const userPrompt = buildFollowUpUserPrompt(req.question);
    if (req.imageBase64 && req.mimeType) {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: req.mimeType,
              data: req.imageBase64
            }
          },
          { type: 'text', text: userPrompt }
        ]
      });
    } else {
      messages.push({ role: 'user', content: userPrompt });
    }

    const reply = await this.sendMessage(
      buildFollowUpSystemPrompt(req.ageLevel, req.specimenTitle, req.analysisSummary, req.locale),
      normalizeMessages(messages),
      768
    );

    return { reply: sanitizeFollowUpReply(reply) };
  }

  async verifyQuestStep(req: QuestVerifyRequest): Promise<QuestVerifyResponse> {
    const text = await this.sendMessage(
      buildSystemPrompt(req.ageLevel, req.locale),
      [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: {
                type: 'base64',
                media_type: req.mimeType,
                data: req.imageBase64
              }
            },
            {
              type: 'text',
              text: buildQuestVerifyPrompt(req)
            }
          ]
        }
      ],
      512
    );

    return parseQuestVerifyResponse(text);
  }

  async testConnection(): Promise<{ ok: boolean; error?: string }> {
    return runConnectionCheck(async () => {
      await this.sendMessage(
        'Respond briefly.',
        [{ role: 'user', content: 'Reply with OK.' }],
        16
      );
    }, this.context);
  }

  async listModels(): Promise<AIModelOption[]> {
    const json = (await getJson(
      this.fetchImpl,
      ANTHROPIC_MODELS_ENDPOINT,
      {
        headers: {
          'x-api-key': this.apiKey,
          'anthropic-version': ANTHROPIC_VERSION
        }
      },
      this.context
    )) as { data?: Array<{ id?: unknown; display_name?: unknown }> };

    const seen = new Set<string>();
    const options: AIModelOption[] = [];
    for (const item of json?.data ?? []) {
      const id = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      const displayName =
        typeof item?.display_name === 'string' && item.display_name.trim().length > 0
          ? item.display_name.trim()
          : id;
      options.push({ id, label: displayName });
    }
    return options;
  }
}
