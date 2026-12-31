# Max-Scope — Hosted Backend Service Implementation Plan (`services/`)

> **Status:** In Progress (built in isolated `services/` directory while active client test builder runs)  
> **Spec:** [2026-12-26-quests-and-hosted-service-design.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/specs/2026-12-26-quests-and-hosted-service-design.md)  
> **Reference Repo:** `~/dev/kineticflux` (`svc`, `token-svc`, `shared-dto`)

## Global Constraints

- **Isolation:** Work exclusively inside `services/` and `docs/superpowers/`. Zero modifications to root `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `src/`, `packages/`, `apps/`, `tests/`, `scripts/`.
- **Native ESM:** `"type": "module"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`, explicit `.js` extensions on relative imports.
- **Database safety:** TypeORM `synchronize: false`, writer + `'read'` replica repos, forward-only migrations in `services/svc/src/migrations/`, dev-only `installMissingOrgFilterGuard`.
- **Precision:** All credit/usage/storage accounting uses `bigint` micro-units (`1 = 1_000_000n`) matching `@redbricksoftware/token-svc`.
- **Security:** Default-deny `PermissionsRESTGuard`, startup `AuthRouteAuditService`, Argon2id + `zxcvbn` password checks, rotating refresh sessions with `familyId` replay detection, verified-email OAuth linking guard, Pino deep secret redaction, `fetchPinned` SSRF protection, fail-closed production assertions.

---

## Tasks

### Task 1 — Local Docker Stack & Docs (`services/docker-compose.yml`, `services/README.md`)
- Postgres 16 (`5433:5432`, auto-init `max_scope_svc` & `max_scope_svc_test`), Redis 7 (`6380:6379`), MinIO S3/R2-compatible (`9000`/`9001`, auto-bucket `max-scope-media`), Mailpit (`1025`/`8025`).

### Task 2 — `@max-scope/shared-dto` (`services/shared-dto/`)
- Uppercase `XxxENUM` enums (`AgeLevelENUM`, `AuthProviderENUM`, `PlatformENUM`, `OrganizationTypeENUM`, `PlanTierENUM`, `RoleENUM`, `PermissionENUM`, `QuestCategoryENUM`, `QuestDifficultyENUM`, `QuestSourceENUM`, `MediaKindENUM`, `MediaStatusENUM`, `HostedAiTierENUM`, `BillingProviderENUM`, `SubscriptionStatusENUM`, `SyncOperationENUM`).
- All 12 built-in starter quests (48 steps) with v2 metadata (`starter-quests.ts`).
- Zod quest-pack schema (`max-scope.quest-pack.v1`), `parseQuestPackJson`, `parseQuestsCsv`, `exportQuestsToCsv` (OWASP formula escaping), `isBuiltInQuestId`.
- DTO interfaces/classes for `auth`, `organization`, `quest`, `specimen`, `media`, `ai`, `billing`, `sync`.
- Unit tests (`tests/quest-pack.spec.ts`).

### Task 3 — `services/svc` Core Infrastructure
- `src/shared/`: `env-assertions.ts`, `app-logger.ts`, `domain-event-emitter.ts`, `missing-org-filter.guard.ts`, `fetch-pinned.ts`, `micro-units.ts`, `global-exception.filter.ts`.
- `src/entities/`: 26 TypeORM entities registered in `src/entities/index.ts`.
- `src/migrations/1735200000000-initial-schema.ts` + `src/data-source.ts` + `src/db/migrate.ts`.
- `src/health/health.controller.ts` (`/healthz`, `/readyz`).
- `src/app.module.ts`, `src/main.ts` (split raw-body parsers, `helmet`, `cookie-parser`, strict CORS, `ValidationPipe`, conditional Swagger).

### Task 4 — `services/svc` Feature Modules
1. **`auth/`:** `AuthService`, `OAuthService` (Google + Apple web/desktop PKCE & mobile JWKS), `ClassroomAuthService`, `RbacSeedService`, guards, decorators, `AuthRouteAuditService`, `AuthController`.
2. **`organizations/`:** Org CRUD, memberships, COPPA-safe `ExplorerProfile` CRUD, `ClassroomJoinCode` CRUD.
3. **`quests/`:** Public library, org CRUD, JSON/CSV bulk import (`update | copy | skip`) preserving progress, export, workspace config, step progress, short share codes (`MSQ-XXXX`).
4. **`specimens/`:** CRUD with Guess-First spoiler guard in search, cursor delta sync + push with deterministic conflict merges & tombstones.
5. **`media/`:** `S3MediaStore` (R2/S3/MinIO), presigned PUT/GET, MIME/size/quota guards, magic-byte validation, EXIF-strip hook, storage metering.
6. **`token-svc/`:** `TokenSvcClientService` supporting `remote` (`@redbricksoftware/token-svc` HTTP API) and `embedded` (`CreditLedgerEntryEntity` / in-memory `bigint` micro-unit fallback with `429 METER_HARD_CAP_EXCEEDED`).
7. **`ai/`:** `AiModelFactory` (Vercel AI SDK + `FAST`/`DEEP` failover), `HostedAiPrompts`, `HostedAiParser`, `HostedAiService` (quota + per-Explorer cap + dedup cache + `bigint` settlement), `HostedAiController`.
8. **`billing/`:** `EntitlementSyncService` (incl. idempotent 15-credit Free Starter trial grant), `StripeBillingService` + `StripeWebhookController` (`rawBody` HMAC + idempotency), `RevenueCatWebhookController`, `BillingController`.
9. **`mcp/`:** `McpToolRegistry`, `McpService`, `McpAuditService`, `McpController` (`POST /v1/mcp`, role-filtered Educator & Platform Admin tools via `@modelcontextprotocol/sdk`).

### Task 5 — Verification Gate
- `services/shared-dto`: `npm run typecheck && npm run build && npm test`
- `services/svc`: `npm run typecheck && npm run build && npm test`
- Isolation check from repo root: `git status -s` confirms zero touches outside `docs/superpowers/` and `services/`.
