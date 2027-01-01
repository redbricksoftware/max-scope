import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { generateText, type ModelMessage } from 'ai';
import type { Repository } from 'typeorm';
import {
  HostedAiTierENUM,
  QuestSourceENUM,
  resolveSupportedLocale,
  type FollowUpRequestDTO,
  type FollowUpResponseDTO,
  type GenerateQuestRequestDTO,
  type GenerateQuestResponseDTO,
  type HostedAiModelsResponseDTO,
  type IdentifySpecimenRequestDTO,
  type IdentifySpecimenResponseDTO,
  type QuestV2,
  type VerifyQuestStepRequestDTO,
  type VerifyQuestStepResponseDTO,
} from '@max-scope/shared-dto';
import { AiRequestLogEntity, ExplorerProfileEntity } from '../entities/index.js';
import { TokenSvcClientService } from '../token-svc/token-svc-client.service.js';
import { MICRO_SCALE } from '../shared/math/micro-units.js';
import {
  AiModelFactory,
  HOSTED_AI_TIERS,
  getCreditsForTier,
  type ModelCandidate,
} from './ai-model.factory.js';
import {
  buildHostedIdentifyPrompt,
  buildHostedSystemPrompt,
  buildHostedVerifyQuestPrompt,
  parseConfidence,
  parseJsonObject,
} from './hosted-ai.prompts.js';

export interface AiExecutionResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export type AiTextExecutor = (
  candidate: ModelCandidate,
  params: { system: string; messages: ModelMessage[] },
) => Promise<AiExecutionResult>;

const MAX_INLINE_IMAGE_BYTES = 2 * 1024 * 1024;
const DEDUP_TTL_MS = 30_000;

@Injectable()
export class HostedAiService {
  private readonly dedupCache = new Map<string, { value: unknown; expiresAt: number }>();
  private executorOverride?: AiTextExecutor;

  constructor(
    private readonly modelFactory: AiModelFactory,
    private readonly tokenSvc: TokenSvcClientService,
    @InjectRepository(AiRequestLogEntity)
    private readonly logsRepo: Repository<AiRequestLogEntity>,
    @InjectRepository(ExplorerProfileEntity)
    private readonly profilesRepo: Repository<ExplorerProfileEntity>,
  ) {}

  /** Test hook for deterministic multi-provider execution & failover tests. */
  setExecutorOverride(executor: AiTextExecutor | undefined): void {
    this.executorOverride = executor;
  }

  async getModelsAndBalance(orgId: string): Promise<HostedAiModelsResponseDTO> {
    const balance = await this.tokenSvc.getCreditBalanceDisplay(orgId);
    return {
      tiers: [...HOSTED_AI_TIERS],
      creditBalanceMicro: balance.balanceMicro,
      creditBalanceDisplay: balance.balanceDisplay,
      planHardCapActive: true,
    };
  }

  async identifySpecimen(
    orgId: string,
    explorerProfileId: string | undefined,
    req: IdentifySpecimenRequestDTO,
  ): Promise<IdentifySpecimenResponseDTO> {
    this.assertImagePayload(req.imageBase64);
    const tier = req.tier ?? HostedAiTierENUM.FAST;
    const credits = getCreditsForTier(tier);
    const resolvedLocale = resolveSupportedLocale(req.locale);

    const cacheKey = this.makeCacheKey(
      orgId,
      'identify',
      req.imageBase64!,
      req.ageLevel,
      req.userGuess ?? '',
      resolvedLocale,
    );
    const cached = this.getCached<IdentifySpecimenResponseDTO>(cacheKey);
    if (cached) return cached;

    await this.assertQuotas(orgId, explorerProfileId, credits);

    const { result, candidate, latencyMs } = await this.executeWithFailover(tier, {
      system: buildHostedSystemPrompt(req.ageLevel, resolvedLocale),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: buildHostedIdentifyPrompt(req) },
            {
              type: 'image',
              image: Buffer.from(req.imageBase64!, 'base64'),
              mediaType: req.mimeType ?? 'image/jpeg',
            },
          ],
        },
      ],
    });

    const chargeMicro = await this.settle(orgId, explorerProfileId, {
      operation: 'identify',
      tier,
      credits,
      provider: candidate.provider,
      model: candidate.modelId,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs,
    });

    const parsed = parseJsonObject(result.text);
    const response: IdentifySpecimenResponseDTO = {
      title: typeof parsed?.title === 'string' ? parsed.title : 'Microscope Discovery',
      identification:
        typeof parsed?.identification === 'string' ? parsed.identification : 'Unknown specimen',
      confidence: parseConfidence(parsed?.confidence),
      summary: typeof parsed?.summary === 'string' ? parsed.summary : result.text,
      coolFacts: Array.isArray(parsed?.coolFacts)
        ? parsed.coolFacts.map(String).slice(0, 4)
        : [],
      lookCloser: Array.isArray(parsed?.lookCloser)
        ? parsed.lookCloser.map(String).slice(0, 4)
        : [],
      ...(typeof parsed?.guessFeedback === 'string' ? { guessFeedback: parsed.guessFeedback } : {}),
      ...(typeof parsed?.guessCorrect === 'boolean' ? { guessCorrect: parsed.guessCorrect } : {}),
      provider: candidate.provider,
      model: candidate.modelId,
      creditsChargedMicro: chargeMicro.toString(),
    };

    this.setCached(cacheKey, response);
    return response;
  }

  async followUpChat(
    orgId: string,
    explorerProfileId: string | undefined,
    req: FollowUpRequestDTO,
  ): Promise<FollowUpResponseDTO> {
    if (!req.question?.trim()) {
      throw new BadRequestException('Follow-up question cannot be empty.');
    }
    const tier = req.tier ?? HostedAiTierENUM.FAST;
    const credits = getCreditsForTier(tier);
    await this.assertQuotas(orgId, explorerProfileId, credits);

    const messages: ModelMessage[] = req.history.slice(-10).map((m) => ({
      role: m.role,
      content: m.content,
    }));
    messages.push({ role: 'user', content: req.question.trim() });

    const { result, candidate, latencyMs } = await this.executeWithFailover(tier, {
      system: [
        buildHostedSystemPrompt(req.ageLevel, req.locale),
        `Specimen: "${req.specimenTitle}".`,
        `Previous summary: ${req.analysisSummary}`,
        'Answer in 1-3 short friendly paragraphs (plain text, no JSON).',
      ].join('\n'),
      messages,
    });

    const chargeMicro = await this.settle(orgId, explorerProfileId, {
      operation: 'follow_up',
      tier,
      credits,
      provider: candidate.provider,
      model: candidate.modelId,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs,
    });

    return {
      reply: result.text.trim(),
      provider: candidate.provider,
      model: candidate.modelId,
      creditsChargedMicro: chargeMicro.toString(),
    };
  }

  async verifyQuestStep(
    orgId: string,
    explorerProfileId: string | undefined,
    req: VerifyQuestStepRequestDTO,
  ): Promise<VerifyQuestStepResponseDTO> {
    this.assertImagePayload(req.imageBase64);
    const tier = req.tier ?? HostedAiTierENUM.FAST;
    const credits = getCreditsForTier(tier);
    await this.assertQuotas(orgId, explorerProfileId, credits);

    const { result, candidate, latencyMs } = await this.executeWithFailover(tier, {
      system: buildHostedSystemPrompt(req.ageLevel, req.locale),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: buildHostedVerifyQuestPrompt(req) },
            {
              type: 'image',
              image: Buffer.from(req.imageBase64!, 'base64'),
              mediaType: req.mimeType ?? 'image/jpeg',
            },
          ],
        },
      ],
    });

    const chargeMicro = await this.settle(orgId, explorerProfileId, {
      operation: 'verify_quest_step',
      tier,
      credits,
      provider: candidate.provider,
      model: candidate.modelId,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs,
    });

    const parsed = parseJsonObject(result.text);
    return {
      matches: Boolean(parsed?.matches),
      feedback: typeof parsed?.feedback === 'string' ? parsed.feedback : result.text,
      confidence: parseConfidence(parsed?.confidence),
      provider: candidate.provider,
      model: candidate.modelId,
      creditsChargedMicro: chargeMicro.toString(),
    };
  }

  async generateQuest(
    orgId: string,
    req: GenerateQuestRequestDTO,
  ): Promise<GenerateQuestResponseDTO> {
    const topic = req.topic.trim();
    if (!topic) throw new BadRequestException('Quest topic is required.');
    const stepCount = Math.min(Math.max(req.stepCount || 4, 2), 8);
    const tier = req.tier ?? HostedAiTierENUM.FAST;
    const credits = getCreditsForTier(tier);
    await this.assertQuotas(orgId, undefined, credits);

    const { result, candidate, latencyMs } = await this.executeWithFailover(tier, {
      system: buildHostedSystemPrompt(req.ageLevel, req.locale),
      messages: [
        {
          role: 'user',
          content: [
            `Create a safe, hands-on microscope scavenger hunt quest about "${topic}" with exactly ${stepCount} steps.`,
            req.supplies ? `Available supplies: ${req.supplies}.` : '',
            'Respond ONLY with a valid JSON object containing: title, description, badgeEmoji, badgeLabel, safetyNote (optional), steps (array of { prompt, hint, sampleObjective, discussionQuestion }).',
          ]
            .filter(Boolean)
            .join('\n'),
        },
      ],
    });

    const chargeMicro = await this.settle(orgId, undefined, {
      operation: 'generate_quest',
      tier,
      credits,
      provider: candidate.provider,
      model: candidate.modelId,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs,
    });

    const parsed = parseJsonObject(result.text) ?? {};
    const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
    const quest: QuestV2 = {
      id: `draft-${randomUUID()}`,
      title: typeof parsed.title === 'string' ? parsed.title : `${topic} Quest`,
      description: typeof parsed.description === 'string' ? parsed.description : '',
      badgeEmoji: typeof parsed.badgeEmoji === 'string' ? parsed.badgeEmoji : '🔬',
      badgeLabel: typeof parsed.badgeLabel === 'string' ? parsed.badgeLabel : `${topic} Explorer`,
      builtIn: false,
      source: QuestSourceENUM.CLOUD_ORG,
      ...(typeof parsed.safetyNote === 'string' ? { safetyNote: parsed.safetyNote } : {}),
      steps: rawSteps.slice(0, stepCount).map((s) => {
        const rec = (typeof s === 'object' && s !== null ? s : {}) as Record<string, unknown>;
        return {
          id: `step-${randomUUID()}`,
          prompt: typeof rec.prompt === 'string' ? rec.prompt : `Explore ${topic}`,
          hint: typeof rec.hint === 'string' ? rec.hint : '',
          ...(typeof rec.sampleObjective === 'string'
            ? { sampleObjective: rec.sampleObjective }
            : {}),
          ...(typeof rec.discussionQuestion === 'string'
            ? { discussionQuestion: rec.discussionQuestion }
            : {}),
          required: true,
        };
      }),
    };

    return {
      quest,
      provider: candidate.provider,
      model: candidate.modelId,
      creditsChargedMicro: chargeMicro.toString(),
    };
  }

  private assertImagePayload(imageBase64?: string): void {
    if (!imageBase64?.trim()) {
      throw new BadRequestException('imageBase64 is required for microscope analysis.');
    }
    const approxBytes = Math.floor((imageBase64.length * 3) / 4);
    if (approxBytes > MAX_INLINE_IMAGE_BYTES) {
      throw new BadRequestException('Inline image payload exceeds 2 MB limit.');
    }
  }

  private async assertQuotas(
    orgId: string,
    explorerProfileId: string | undefined,
    credits: number,
  ): Promise<void> {
    await this.tokenSvc.assertSufficientCredits(orgId, credits);
    if (explorerProfileId) {
      const profile = await this.profilesRepo.findOne({
        where: { id: explorerProfileId, organizationId: orgId },
      });
      if (profile?.dailyAiLimit && profile.dailyAiLimit > 0) {
        const dayStart = new Date();
        dayStart.setUTCHours(0, 0, 0, 0);
        const recent = await this.logsRepo.find({
          where: { organizationId: orgId, explorerProfileId },
        });
        const todayCount = recent.filter((r) => r.createdAt.getTime() >= dayStart.getTime()).length;
        if (todayCount >= profile.dailyAiLimit) {
          throw new BadRequestException({
            code: 'EXPLORER_DAILY_LIMIT_REACHED',
            message: `Daily discovery limit (${profile.dailyAiLimit}) reached for this explorer.`,
          });
        }
      }
    }
  }

  private async executeWithFailover(
    tier: HostedAiTierENUM,
    params: { system: string; messages: ModelMessage[] },
  ): Promise<{ result: AiExecutionResult; candidate: ModelCandidate; latencyMs: number }> {
    const candidates = this.modelFactory.resolveCandidates(tier);
    if (candidates.length === 0 && !this.executorOverride) {
      throw new ServiceUnavailableException({
        code: 'HOSTED_AI_NOT_CONFIGURED',
        message: 'No hosted AI provider API keys are configured on this server.',
      });
    }

    const effectiveCandidates: ModelCandidate[] =
      candidates.length > 0
        ? candidates
        : [
            {
              provider: 'gemini',
              modelId: 'gemini-2.5-flash',
              model: {} as ModelCandidate['model'],
            },
          ];

    let lastErr: unknown;
    for (const candidate of effectiveCandidates) {
      const start = Date.now();
      try {
        const result = this.executorOverride
          ? await this.executorOverride(candidate, params)
          : await (async () => {
              const out = await generateText({
                model: candidate.model,
                system: params.system,
                messages: params.messages,
              });
              return {
                text: out.text,
                inputTokens: out.usage?.inputTokens ?? 0,
                outputTokens: out.usage?.outputTokens ?? 0,
              };
            })();
        return { result, candidate, latencyMs: Date.now() - start };
      } catch (err) {
        lastErr = err;
      }
    }

    throw new ServiceUnavailableException({
      code: 'HOSTED_AI_UNAVAILABLE',
      message: `All hosted AI providers failed: ${lastErr instanceof Error ? lastErr.message : 'unknown error'}`,
    });
  }

  private async settle(
    orgId: string,
    explorerProfileId: string | undefined,
    info: {
      operation: string;
      tier: HostedAiTierENUM;
      credits: number;
      provider: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      latencyMs: number;
    },
  ): Promise<bigint> {
    const chargeMicro = await this.tokenSvc.recordUsage({
      organizationId: orgId,
      credits: info.credits,
      operation: info.operation,
      provider: info.provider,
      model: info.model,
      inputTokens: info.inputTokens,
      outputTokens: info.outputTokens,
    });
    await this.logsRepo.save(
      this.logsRepo.create({
        organizationId: orgId,
        explorerProfileId: explorerProfileId ?? null,
        operation: info.operation,
        tier: info.tier,
        provider: info.provider,
        model: info.model,
        creditsChargedMicro: chargeMicro.toString(),
        inputTokens: info.inputTokens,
        outputTokens: info.outputTokens,
        latencyMs: info.latencyMs,
      }),
    );
    return chargeMicro || BigInt(info.credits) * MICRO_SCALE;
  }

  private makeCacheKey(...parts: string[]): string {
    return createHash('sha256').update(parts.join('|')).digest('hex');
  }

  private getCached<T>(key: string): T | null {
    const hit = this.dedupCache.get(key);
    if (!hit) return null;
    if (hit.expiresAt < Date.now()) {
      this.dedupCache.delete(key);
      return null;
    }
    return hit.value as T;
  }

  private setCached(key: string, value: unknown): void {
    this.dedupCache.set(key, { value, expiresAt: Date.now() + DEDUP_TTL_MS });
  }
}
