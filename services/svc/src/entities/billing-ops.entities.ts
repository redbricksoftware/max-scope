import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('billing_customers')
@Index(['organizationId', 'provider'], { unique: true })
export class BillingCustomerEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text' })
  provider: string;

  @Index({ unique: true })
  @Column({ type: 'text', name: 'external_customer_id' })
  externalCustomerId: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('subscriptions')
export class SubscriptionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'text' })
  provider: string;

  @Index({ unique: true })
  @Column({ type: 'text', name: 'external_subscription_id' })
  externalSubscriptionId: string;

  @Column({ type: 'text', name: 'plan_tier' })
  planTier: string;

  @Column({ type: 'text' })
  status: string;

  @Column({ type: 'timestamptz', nullable: true, name: 'current_period_end' })
  currentPeriodEnd: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt: Date;
}

@Entity('billing_webhook_events')
export class BillingWebhookEventEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'text', name: 'event_key' })
  eventKey: string;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text', name: 'event_type' })
  eventType: string;

  @CreateDateColumn({ type: 'timestamptz', name: 'processed_at' })
  processedAt: Date;
}

@Entity('credit_ledger_entries')
export class CreditLedgerEntryEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'bigint', name: 'delta_micro' })
  deltaMicro: string;

  @Column({ type: 'text' })
  reason: string;

  @Index({ unique: true, where: '"idempotency_key" IS NOT NULL' })
  @Column({ type: 'text', nullable: true, name: 'idempotency_key' })
  idempotencyKey: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  metadata: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('ai_request_logs')
export class AiRequestLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId: string;

  @Column({ type: 'uuid', nullable: true, name: 'explorer_profile_id' })
  explorerProfileId: string | null;

  @Column({ type: 'text' })
  operation: string;

  @Column({ type: 'text' })
  tier: string;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'text' })
  model: string;

  @Column({ type: 'bigint', default: '0', name: 'credits_charged_micro' })
  creditsChargedMicro: string;

  @Column({ type: 'int', default: 0, name: 'input_tokens' })
  inputTokens: number;

  @Column({ type: 'int', default: 0, name: 'output_tokens' })
  outputTokens: number;

  @Column({ type: 'int', default: 0, name: 'latency_ms' })
  latencyMs: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}

@Entity('mcp_audit_logs')
export class McpAuditLogEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid', nullable: true, name: 'organization_id' })
  organizationId: string | null;

  @Column({ type: 'uuid', nullable: true, name: 'actor_user_id' })
  actorUserId: string | null;

  @Column({ type: 'text', name: 'tool_name' })
  toolName: string;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  args: Record<string, unknown>;

  @Column({ type: 'boolean', default: true })
  ok: boolean;

  @Column({ type: 'text', nullable: true, name: 'error_message' })
  errorMessage: string | null;

  @Column({ type: 'int', default: 0, name: 'latency_ms' })
  latencyMs: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt: Date;
}
