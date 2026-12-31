# Max-Scope Hosted Services (`services/`)

Isolated backend monorepo folder for Max-Scope's optional paid cloud service. It is **intentionally excluded** from the root `pnpm-workspace.yaml` (`packages/*`, `apps/*`) so Desktop/Mobile builds and tests stay completely independent.

Modeled after `~/dev/kineticflux` (`svc`, `token-svc`, `shared-dto`).

## Packages

| Directory | Package | Role |
|---|---|---|
| `services/shared-dto/` | `@max-scope/shared-dto` | Native ESM enums (`*ENUM`), Zod quest-pack/CSV schemas, v2 starter quests catalog (12 packs / 48 steps), and DTOs |
| `services/svc/` | `@max-scope/svc` | NestJS 11 + TypeORM + PostgreSQL + Redis + R2/S3 + Vercel AI SDK + Stripe + RevenueCat + MCP REST API (`:3000`) |
| `services/docker-compose.yml` | — | Local Postgres 16 (`:5433`), Redis 7 (`:6380`), MinIO S3/R2 (`:9000` / `:9001`), Mailpit (`:1025` / `:8025`), optional `token-svc` profile (`:3001`) |

## Quickstart

```bash
# 1. Start local infrastructure (ports offset from kineticflux defaults)
docker compose -f services/docker-compose.yml up -d

# 2. Build & test shared-dto
cd services/shared-dto
npm install
npm run typecheck && npm run build && npm test

# 3. Install, migrate, build, test, and run svc
cd ../svc
cp .env.example .env
npm install
npm run typecheck && npm run build && npm test
npm run migration:run
npm run start:dev
```

## Key Environment Modes

- **`TOKEN_SVC_MODE=embedded` (default in dev/test):** Uses the built-in `CreditLedgerEntryEntity` / in-memory ledger with exact `bigint` micro-unit precision (`1 = 1_000_000n`) and `429 METER_HARD_CAP_EXCEEDED` enforcement.
- **`TOKEN_SVC_MODE=remote` (production):** Connects to standalone `@redbricksoftware/token-svc` at `TOKEN_SVC_URL` using `TOKEN_SVC_ADMIN_KEY`.
- **Object Storage:** Works with Cloudflare R2 (recommended, \$0 egress), AWS S3, or local MinIO via `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.

## Architecture Docs

- Design Spec: [2026-12-26-quests-and-hosted-service-design.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/specs/2026-12-26-quests-and-hosted-service-design.md)
- Backend Plan: [2026-12-26-hosted-service-plan.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/plans/2026-12-26-hosted-service-plan.md)
- Client Plan: [2026-12-26-quests-and-import-client-plan.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/plans/2026-12-26-quests-and-import-client-plan.md)
