import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Forward-only baseline schema for Max-Scope Hosted Service (`max_scope_svc`).
 * Never edit this migration after deployment; add a new timestamped migration instead.
 */
export class InitialSchema1735200000000 implements MigrationInterface {
  name = 'InitialSchema1735200000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "pgcrypto"`);

    await queryRunner.query(`
      CREATE TABLE "users" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "email" text,
        "email_verified_at" timestamptz,
        "password_hash" text,
        "display_name" text NOT NULL,
        "avatar_url" text,
        "token_version" int NOT NULL DEFAULT 0,
        "status" text NOT NULL DEFAULT 'active',
        "is_platform_admin" boolean NOT NULL DEFAULT false,
        "password_reset_token_hash" text,
        "password_reset_expires_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "idx_users_email_unique" ON "users" (lower("email")) WHERE "email" IS NOT NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "user_identities" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "provider" text NOT NULL,
        "provider_subject" text NOT NULL,
        "provider_email" text,
        "apple_refresh_token_encrypted" text,
        "linked_at" timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("provider", "provider_subject")
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_user_identities_user_id" ON "user_identities" ("user_id")`);

    await queryRunner.query(`
      CREATE TABLE "roles" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" text NOT NULL UNIQUE,
        "description" text NOT NULL DEFAULT '',
        "permissions" jsonb NOT NULL DEFAULT '[]'::jsonb
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "organizations" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" text NOT NULL,
        "type" text NOT NULL DEFAULT 'personal',
        "owner_user_id" uuid NOT NULL REFERENCES "users"("id"),
        "plan_tier" text NOT NULL DEFAULT 'free_starter',
        "token_svc_org_id" text,
        "storage_quota_bytes" bigint NOT NULL DEFAULT 262144000,
        "storage_used_bytes" bigint NOT NULL DEFAULT 0,
        "trial_granted" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_organizations_owner" ON "organizations" ("owner_user_id")`);

    await queryRunner.query(`
      CREATE TABLE "organization_memberships" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "role_name" text NOT NULL,
        "status" text NOT NULL DEFAULT 'active',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("organization_id", "user_id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "explorer_profiles" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "display_name" text NOT NULL,
        "avatar_emoji" text NOT NULL DEFAULT '🔬',
        "age_level" text NOT NULL DEFAULT '10-13',
        "daily_ai_limit" int,
        "created_by_user_id" uuid,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_explorer_profiles_org" ON "explorer_profiles" ("organization_id")`);

    await queryRunner.query(`
      CREATE TABLE "classroom_join_codes" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "code" text NOT NULL UNIQUE,
        "expires_at" timestamptz NOT NULL,
        "max_devices" int NOT NULL DEFAULT 30,
        "devices_used" int NOT NULL DEFAULT 0,
        "assigned_quest_pack_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "revoked_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_join_codes_org" ON "classroom_join_codes" ("organization_id")`);

    await queryRunner.query(`
      CREATE TABLE "refresh_token_sessions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "token_hash" text NOT NULL UNIQUE,
        "family_id" uuid NOT NULL,
        "token_version" int NOT NULL,
        "platform" text NOT NULL DEFAULT 'web',
        "device_name" text,
        "explorer_profile_id" uuid,
        "organization_id" uuid,
        "expires_at" timestamptz NOT NULL,
        "revoked_at" timestamptz,
        "last_used_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_refresh_sessions_family" ON "refresh_token_sessions" ("family_id")`);
    await queryRunner.query(`CREATE INDEX "idx_refresh_sessions_user" ON "refresh_token_sessions" ("user_id")`);

    await queryRunner.query(`
      CREATE TABLE "quests" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "quest_key" text NOT NULL,
        "title" text NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "badge_emoji" text NOT NULL DEFAULT '🔬',
        "badge_label" text NOT NULL,
        "category" text,
        "difficulty" text,
        "estimated_minutes" int,
        "tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "safety_note" text,
        "author" text,
        "source" text NOT NULL DEFAULT 'cloud-org',
        "pack_id" text,
        "version" int NOT NULL DEFAULT 1,
        "steps" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "idx_quests_org_key_active" ON "quests" ("organization_id", "quest_key") WHERE "deleted_at" IS NULL`,
    );

    await queryRunner.query(`
      CREATE TABLE "org_quest_configs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL UNIQUE REFERENCES "organizations"("id") ON DELETE CASCADE,
        "hidden_quest_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "pinned_quest_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "custom_order" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "focus_assigned_only" boolean NOT NULL DEFAULT false,
        "allow_manual_checkoff" boolean NOT NULL DEFAULT true,
        "require_photo_for_completion" boolean NOT NULL DEFAULT false,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "quest_step_progress" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "quest_id" text NOT NULL,
        "step_id" text NOT NULL,
        "explorer_key" text NOT NULL DEFAULT 'org-shared',
        "completed" boolean NOT NULL DEFAULT false,
        "completed_at" timestamptz,
        "specimen_id" text,
        "verified_by_ai" boolean NOT NULL DEFAULT false,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("organization_id", "quest_id", "step_id", "explorer_key")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "quest_share_links" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "code" text NOT NULL UNIQUE,
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "quest_id" text NOT NULL,
        "quest_snapshot" jsonb NOT NULL,
        "expires_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "media_objects" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "kind" text NOT NULL,
        "status" text NOT NULL DEFAULT 'pending',
        "object_key" text NOT NULL,
        "mime_type" text NOT NULL,
        "size_bytes" bigint NOT NULL,
        "sha256" text NOT NULL,
        "width" int,
        "height" int,
        "duration_ms" int,
        "exif_stripped" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_media_objects_org" ON "media_objects" ("organization_id")`);

    await queryRunner.query(`
      CREATE TABLE "specimens" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "explorer_profile_id" uuid,
        "type" text NOT NULL,
        "media_object_id" uuid REFERENCES "media_objects"("id") ON DELETE SET NULL,
        "thumbnail_media_object_id" uuid REFERENCES "media_objects"("id") ON DELETE SET NULL,
        "mime_type" text NOT NULL,
        "width" int NOT NULL DEFAULT 0,
        "height" int NOT NULL DEFAULT 0,
        "duration_ms" int,
        "title" text NOT NULL DEFAULT '',
        "notes" text NOT NULL DEFAULT '',
        "ai_analysis" jsonb,
        "chat_history" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "quest_links" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        "deleted_at" timestamptz
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_specimens_org_updated" ON "specimens" ("organization_id", "updated_at")`);

    await queryRunner.query(`
      CREATE TABLE "billing_customers" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "provider" text NOT NULL,
        "external_customer_id" text NOT NULL UNIQUE,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        UNIQUE ("organization_id", "provider")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "subscriptions" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "provider" text NOT NULL,
        "external_subscription_id" text NOT NULL UNIQUE,
        "plan_tier" text NOT NULL,
        "status" text NOT NULL,
        "current_period_end" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "billing_webhook_events" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "event_key" text NOT NULL UNIQUE,
        "provider" text NOT NULL,
        "event_type" text NOT NULL,
        "processed_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "credit_ledger_entries" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "delta_micro" bigint NOT NULL,
        "reason" text NOT NULL,
        "idempotency_key" text,
        "metadata" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "idx_credit_ledger_idem" ON "credit_ledger_entries" ("idempotency_key") WHERE "idempotency_key" IS NOT NULL`,
    );
    await queryRunner.query(`CREATE INDEX "idx_credit_ledger_org" ON "credit_ledger_entries" ("organization_id")`);

    await queryRunner.query(`
      CREATE TABLE "ai_request_logs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
        "explorer_profile_id" uuid,
        "operation" text NOT NULL,
        "tier" text NOT NULL,
        "provider" text NOT NULL,
        "model" text NOT NULL,
        "credits_charged_micro" bigint NOT NULL DEFAULT 0,
        "input_tokens" int NOT NULL DEFAULT 0,
        "output_tokens" int NOT NULL DEFAULT 0,
        "latency_ms" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`CREATE INDEX "idx_ai_request_logs_org_date" ON "ai_request_logs" ("organization_id", "created_at")`);

    await queryRunner.query(`
      CREATE TABLE "mcp_audit_logs" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "organization_id" uuid,
        "actor_user_id" uuid,
        "tool_name" text NOT NULL,
        "args" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "ok" boolean NOT NULL DEFAULT true,
        "error_message" text,
        "latency_ms" int NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const tables = [
      'mcp_audit_logs',
      'ai_request_logs',
      'credit_ledger_entries',
      'billing_webhook_events',
      'subscriptions',
      'billing_customers',
      'specimens',
      'media_objects',
      'quest_share_links',
      'quest_step_progress',
      'org_quest_configs',
      'quests',
      'refresh_token_sessions',
      'classroom_join_codes',
      'explorer_profiles',
      'organization_memberships',
      'organizations',
      'roles',
      'user_identities',
      'users',
    ];
    for (const table of tables) {
      await queryRunner.query(`DROP TABLE IF EXISTS "${table}" CASCADE`);
    }
  }
}
