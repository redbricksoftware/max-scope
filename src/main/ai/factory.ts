import { HostedAIProvider } from '@shared/providers/hosted-ai.stub';
import type { AIProvider } from '@shared/providers/ai';
import { DEFAULT_MODELS, type AIProviderKind } from '@shared/types';
import { AnthropicAIProvider } from './anthropic';
import { assertApiKey } from './errors';
import { GeminiAIProvider } from './gemini';
import { OpenAIAIProvider } from './openai';

const PROVIDER_LABELS = {
  anthropic: 'Anthropic Claude',
  gemini: 'Google Gemini',
  openai: 'OpenAI'
} as const;

export function createAIProvider(
  kind: AIProviderKind,
  apiKey: string | null,
  model: string,
  fetchImpl: typeof fetch = fetch
): AIProvider {
  if (kind === 'hosted') {
    return new HostedAIProvider();
  }

  const trimmedKey = assertApiKey(apiKey ?? '', PROVIDER_LABELS[kind]);
  const resolvedModel = model.trim() || DEFAULT_MODELS[kind];

  switch (kind) {
    case 'anthropic':
      return new AnthropicAIProvider(trimmedKey, resolvedModel, fetchImpl);
    case 'gemini':
      return new GeminiAIProvider(trimmedKey, resolvedModel, fetchImpl);
    case 'openai':
      return new OpenAIAIProvider(trimmedKey, resolvedModel, fetchImpl);
  }
}
