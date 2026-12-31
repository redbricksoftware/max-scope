import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { Injectable } from '@nestjs/common';
import type { LanguageModelV1 } from 'ai';
import { HostedAiTierENUM, type HostedAiModelTierDTO } from '@max-scope/shared-dto';

export interface ModelCandidate {
  provider: 'gemini' | 'anthropic' | 'openai';
  modelId: string;
  model: LanguageModelV1;
}

export const HOSTED_AI_TIERS: readonly HostedAiModelTierDTO[] = [
  {
    tier: HostedAiTierENUM.FAST,
    label: 'Fast Discovery',
    description: 'Quick, friendly specimen identification & hints (great for kids and classrooms).',
    creditsPerCall: 1,
    defaultModel: 'gemini-2.5-flash',
  },
  {
    tier: HostedAiTierENUM.DEEP,
    label: 'Deep Scientist',
    description: 'Higher-depth microscopy reasoning for tricky specimens and older students.',
    creditsPerCall: 3,
    defaultModel: 'claude-sonnet-4-20250514',
  },
];

export function getCreditsForTier(tier: HostedAiTierENUM): number {
  return tier === HostedAiTierENUM.DEEP ? 3 : 1;
}

/**
 * Resolves ordered primary → fallback model chains for each hosted tier using
 * Vercel AI SDK providers (mirrors kineticflux's `token-svc` `AiModelFactory`).
 */
@Injectable()
export class AiModelFactory {
  resolveCandidates(tier: HostedAiTierENUM): ModelCandidate[] {
    const geminiKey = process.env.GEMINI_API_KEY;
    const anthropicKey = process.env.ANTHROPIC_API_KEY;
    const openaiKey = process.env.OPENAI_API_KEY;

    const candidates: ModelCandidate[] = [];

    const addGemini = (modelId: string) => {
      if (!geminiKey) return;
      candidates.push({
        provider: 'gemini',
        modelId,
        model: createGoogleGenerativeAI({ apiKey: geminiKey })(modelId),
      });
    };
    const addAnthropic = (modelId: string) => {
      if (!anthropicKey) return;
      candidates.push({
        provider: 'anthropic',
        modelId,
        model: createAnthropic({ apiKey: anthropicKey })(modelId),
      });
    };
    const addOpenAI = (modelId: string) => {
      if (!openaiKey) return;
      candidates.push({
        provider: 'openai',
        modelId,
        model: createOpenAI({ apiKey: openaiKey })(modelId),
      });
    };

    if (tier === HostedAiTierENUM.DEEP) {
      addAnthropic('claude-sonnet-4-20250514');
      addGemini('gemini-2.5-pro');
      addOpenAI('gpt-4.1');
    } else {
      addGemini('gemini-2.5-flash');
      addOpenAI('gpt-4.1-mini');
      addAnthropic('claude-3-5-haiku-20241022');
    }

    return candidates;
  }
}
