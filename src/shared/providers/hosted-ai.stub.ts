import { NotImplementedError } from '../errors';
import type { AIModelOption } from '../types';
import type {
  AIProvider,
  FollowUpRequest,
  FollowUpResponse,
  IdentifyRequest,
  IdentifyResponse,
  QuestVerifyRequest,
  QuestVerifyResponse
} from './ai';

const HOSTED_AI_STUB_MESSAGE =
  'HostedAIProvider is reserved for a future hosted offering';

export class HostedAIProvider implements AIProvider {
  readonly kind = 'hosted' as const;

  async identifySpecimen(_req: IdentifyRequest): Promise<IdentifyResponse> {
    throw new NotImplementedError(HOSTED_AI_STUB_MESSAGE);
  }

  async followUpChat(_req: FollowUpRequest): Promise<FollowUpResponse> {
    throw new NotImplementedError(HOSTED_AI_STUB_MESSAGE);
  }

  async verifyQuestStep(_req: QuestVerifyRequest): Promise<QuestVerifyResponse> {
    throw new NotImplementedError(HOSTED_AI_STUB_MESSAGE);
  }

  async testConnection(): Promise<{ ok: boolean; error?: string }> {
    throw new NotImplementedError(HOSTED_AI_STUB_MESSAGE);
  }

  async listModels(): Promise<AIModelOption[]> {
    throw new NotImplementedError(HOSTED_AI_STUB_MESSAGE);
  }
}
