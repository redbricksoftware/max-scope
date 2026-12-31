import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { PlanTierENUM } from '@max-scope/shared-dto';
import { CreditLedgerEntryEntity } from '../entities/index.js';
import { MICRO_SCALE, formatMicroToDecimal } from '../shared/math/micro-units.js';

export class MeterHardCapExceededException extends HttpException {
  constructor(message = 'Hosted AI credit limit reached. Top up credits, switch to BYOK, or continue offline.') {
    super(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: 'METER_HARD_CAP_EXCEEDED',
        message,
        byokFallbackAvailable: true,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

export interface CreditGrantInput {
  organizationId: string;
  credits: number;
  reason: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface UsageSettlementInput {
  organizationId: string;
  credits: number;
  operation: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  idempotencyKey?: string;
}

/**
 * Dual-mode adapter for RedBrick's standalone `@redbricksoftware/token-svc`.
 * - `TOKEN_SVC_MODE=remote`: forwards authoritative checks/grants/usage to `TOKEN_SVC_URL`.
 * - `TOKEN_SVC_MODE=embedded` (default for local dev/tests): executes identical
 *   `bigint` micro-unit (`1 = 1_000_000n`) ledger logic directly against Postgres.
 */
@Injectable()
export class TokenSvcClientService {
  private readonly mode: 'embedded' | 'remote';
  private readonly baseUrl: string;
  private readonly adminKey: string;

  constructor(
    @InjectRepository(CreditLedgerEntryEntity)
    private readonly ledgerRepo: Repository<CreditLedgerEntryEntity>,
  ) {
    this.mode = process.env.TOKEN_SVC_MODE === 'remote' ? 'remote' : 'embedded';
    this.baseUrl = (process.env.TOKEN_SVC_URL ?? 'http://localhost:3001').replace(/\/$/, '');
    this.adminKey = process.env.TOKEN_SVC_ADMIN_KEY ?? '';
  }

  async getCreditBalanceMicro(organizationId: string): Promise<bigint> {
    if (this.mode === 'remote') {
      const res = await fetch(
        `${this.baseUrl}/v1/organizations/${encodeURIComponent(organizationId)}/credit/balance`,
        { headers: { 'X-Admin-Key': this.adminKey } },
      );
      if (!res.ok) {
        throw new Error(`token-svc balance check failed (${res.status}).`);
      }
      const data = (await res.json()) as { balanceMicro: string };
      return BigInt(data.balanceMicro);
    }

    const entries = await this.ledgerRepo.find({ where: { organizationId } });
    return entries.reduce((sum, e) => sum + BigInt(e.deltaMicro), 0n);
  }

  async getCreditBalanceDisplay(organizationId: string): Promise<{
    balanceMicro: string;
    balanceDisplay: string;
  }> {
    const micro = await this.getCreditBalanceMicro(organizationId);
    return {
      balanceMicro: micro.toString(),
      balanceDisplay: formatMicroToDecimal(micro, 2),
    };
  }

  async assertSufficientCredits(organizationId: string, requiredCredits: number): Promise<void> {
    const requiredMicro = BigInt(requiredCredits) * MICRO_SCALE;
    if (this.mode === 'remote') {
      const res = await fetch(
        `${this.baseUrl}/v1/admin/organizations/${encodeURIComponent(organizationId)}/meters/ai_credits/check`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Key': this.adminKey,
          },
          body: JSON.stringify({ quantity: String(requiredCredits) }),
        },
      );
      if (res.status === 429) {
        throw new MeterHardCapExceededException();
      }
      if (!res.ok) {
        throw new Error(`token-svc meter check failed (${res.status}).`);
      }
      return;
    }

    const balance = await this.getCreditBalanceMicro(organizationId);
    if (balance < requiredMicro) {
      throw new MeterHardCapExceededException();
    }
  }

  async grantCredits(input: CreditGrantInput): Promise<{ grantedMicro: string; duplicate: boolean }> {
    const deltaMicro = BigInt(input.credits) * MICRO_SCALE;
    if (this.mode === 'remote') {
      const res = await fetch(
        `${this.baseUrl}/v1/admin/organizations/${encodeURIComponent(input.organizationId)}/credit/grants`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Key': this.adminKey,
          },
          body: JSON.stringify({
            amountMicro: deltaMicro.toString(),
            reason: input.reason,
            idempotencyKey: input.idempotencyKey,
            metadata: input.metadata ?? {},
          }),
        },
      );
      if (!res.ok) {
        throw new Error(`token-svc credit grant failed (${res.status}).`);
      }
      return { grantedMicro: deltaMicro.toString(), duplicate: false };
    }

    if (input.idempotencyKey) {
      const existing = await this.ledgerRepo.findOne({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) {
        return { grantedMicro: existing.deltaMicro, duplicate: true };
      }
    }

    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        organizationId: input.organizationId,
        deltaMicro: deltaMicro.toString(),
        reason: input.reason,
        idempotencyKey: input.idempotencyKey ?? null,
        metadata: input.metadata ?? {},
      }),
    );
    return { grantedMicro: deltaMicro.toString(), duplicate: false };
  }

  async recordUsage(input: UsageSettlementInput): Promise<bigint> {
    const chargeMicro = BigInt(input.credits) * MICRO_SCALE;
    if (this.mode === 'remote') {
      await fetch(`${this.baseUrl}/v1/admin/usage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Admin-Key': this.adminKey,
        },
        body: JSON.stringify({
          organizationId: input.organizationId,
          provider: input.provider,
          model: input.model,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
          operation: input.operation,
          creditChargeMicro: chargeMicro.toString(),
          idempotencyKey: input.idempotencyKey,
        }),
      });
      return chargeMicro;
    }

    if (input.idempotencyKey) {
      const existing = await this.ledgerRepo.findOne({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (existing) return chargeMicro;
    }

    await this.ledgerRepo.save(
      this.ledgerRepo.create({
        organizationId: input.organizationId,
        deltaMicro: (-chargeMicro).toString(),
        reason: `ai.${input.operation}`,
        idempotencyKey: input.idempotencyKey ?? null,
        metadata: {
          provider: input.provider,
          model: input.model,
          inputTokens: input.inputTokens,
          outputTokens: input.outputTokens,
        },
      }),
    );
    return chargeMicro;
  }

  async assignPlan(organizationId: string, planTier: PlanTierENUM): Promise<void> {
    if (this.mode === 'remote') {
      await fetch(
        `${this.baseUrl}/v1/admin/organizations/${encodeURIComponent(organizationId)}/plan`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Key': this.adminKey,
          },
          body: JSON.stringify({ planSlug: planTier }),
        },
      );
    }
  }
}
