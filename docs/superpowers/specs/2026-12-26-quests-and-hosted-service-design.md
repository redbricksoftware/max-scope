# Max-Scope — New Quests, Import/Config & Hosted Cloud Service Design

**Date:** 2026-12-26  
**Status:** Approved  
**Platforms:** Desktop (macOS / Windows), Mobile (iOS / iPadOS / Android), Web Portal, Backend (`services/svc`)

---

## 1. Intent & Why

Max-Scope already delivers a local-first, BYOK USB microscope app for kids ages 6–16, parents, and teachers across Desktop (Electron) and Mobile (React Native / Expo). This design expands Max-Scope across three pillars while keeping **local + BYOK mode 100% free forever with zero account required**:

1. **New Quests & Richer Quest Schema (v2):** Expand from 4 starter packs (16 steps) to **12 starter packs (48 steps)** with richer educational metadata (`category`, `difficulty`, `safetyNote`, `sampleObjective`, `magnificationTip`, `lightingTip`, `discussionQuestion`, bonus steps).
2. **Admin / Parent / Teacher Quest Import, Export & Configuration:** Portable `.maxquest.json` and spreadsheet-friendly CSV packs, offline QR/deep-link sharing, conflict resolution preserving student progress, printable lab sheets, workspace-level Focus Mode / hide / pin / ordering, PIN-protected Quest Manager, Fork-to-Customize, and optional AI Quest Drafter.
3. **Optional Paid Hosted Cloud Service (`services/`):** Google, Apple, and Email+Password login, COPPA-safe Classroom Join Codes & Managed Explorer Profiles, Cloudflare R2 media sync (with EXIF/GPS stripping and offline-first sync), hosted multi-provider AI routing with `@redbricksoftware/token-svc` credit metering and hard caps, Stripe (Desktop/Web) + RevenueCat (iOS/Android IAP) unified entitlements, and an educator/admin MCP server (`/v1/mcp`).

---

## 2. Approved Architectural Decisions

| # | Decision | Approved Choice | Rationale |
|---|---|---|---|
| 1 | **Repo layout** | Monorepo inside `max-scope/services/` (`services/shared-dto`, `services/svc`) + future `apps/web-portal`; root Electron untouched | Keeps Desktop, Mobile, Web Portal, and `svc` sharing types/prompts cleanly without breaking signing scripts or CI; `services/` stays isolated from `pnpm-workspace.yaml` globs. |
| 2 | **Object storage** | **Cloudflare R2** via standard `@aws-sdk/client-s3` + presigner (MinIO in local Docker) | \$0 egress fees protect Family (\$7/mo) and Classroom (\$24/mo) margins on photo/video sync while maintaining 100% S3 API portability. |
| 3 | **Free cloud starter allowance** | **15 one-time hosted AI discoveries** (non-renewing, hard-capped via `token-svc`, no credit card) + **250 MB storage** | Tiny acquisition cost (~\$0.02–\$0.04 on Gemini Flash) lets parents/teachers experience zero-config AI before subscribing; hard cap blocks abuse. |
| 4 | **Mobile billing** | **RevenueCat** (iOS StoreKit 2 + Google Play Billing) + **Stripe** (Desktop + Web) | Both webhook streams normalize into one entitlement + credit-grant ledger in `svc` + `token-svc` so purchases unlock cross-platform. |
| 5 | **Delivery sequence** | Build `services/shared-dto`, `services/svc`, and Docker stack now (isolated); apply client-side Phase 1 & 2 (`packages/core`, Desktop, Mobile) after active test builder completes | Delivers isolated backend foundation with zero risk of conflicting with ongoing desktop/mobile test runs. |

---

## 3. Core Guiding Principles

1. **Local + BYOK stays free forever:** No account, subscription, or internet connection required for Live Scope, Field Notebook, built-in/custom/imported quests, or BYOK AI (Anthropic, Gemini, OpenAI).
2. **Offline-first even when signed in:** Cloud users write locally first and sync via an outbox queue + delta cursor feed. Users can always export cloud data back to a local folder.
3. **Reuse RedBrick Software patterns (`~/dev/kineticflux`):** Native ESM NestJS 11, TypeORM (`synchronize: false`, forward-only migrations, writer + read replica), Redis, Pino structured redaction, dev-only `missingOrgFilterGuard`, `fetchPinned` SSRF protection, `bigint` micro-unit precision (`1 = 1_000_000n`), `@modelcontextprotocol/sdk` MCP server with role filtering + audit logging, and standalone `@redbricksoftware/token-svc` integration.
4. **COPPA / FERPA / App Store compliance by design:** Zero ads, no public kid social feeds, EXIF/GPS stripped on upload, managed Explorer profiles and classroom join codes (zero student emails required), Sign in with Apple, and full account deletion (`DELETE /v1/auth/account` + Apple token revocation).

---

## 4. Pillar 1 — New Quests & Rich Quest Schema (v2)

### 4.1 Additive Backward-Compatible Schema
All new fields are optional so existing `max-scope-data.json` v1 files load with zero migration breakage:

- **`Quest` additions:** `category`, `difficulty` (`'all' | '6-9' | '10-13' | '14+'`), `estimatedMinutes`, `tags`, `safetyNote`, `author`, `source` (`'built-in' | 'local-custom' | 'imported' | 'cloud-org' | 'cloud-library'`), `packId`, `version`, `updatedAt`.
- **`QuestStep` additions:** `sampleObjective` (concise rubric hint passed to AI verifier), `magnificationTip`, `lightingTip`, `discussionQuestion`, `referenceImageUrl`, `required` (defaults to `true`; `false` marks a **Bonus Challenge** step).
- **Prompt improvement:** `buildQuestVerifyPrompt` includes `sampleObjective` when present for higher grading precision without exposing rubric language to kids.

### 4.2 Complete Catalog: 12 Built-In Starter Packs (48 Steps)

Existing packs 1–4 (`kitchen-lab`, `backyard-plants`, `everyday-materials`, `print-craft`) remain untouched with enriched metadata. Eight new packs expand coverage:

| # | ID | Title | Badge | Category | Difficulty | Safety Note |
|---|---|---|---|---|---|---|
| 5 | `water-drop-lab` | Water & Pond Lab | 💧 Water Watcher | `water` | `10-13` | Wash hands after handling pond water; keep microscope dry. |
| 6 | `rocks-minerals` | Rocks & Minerals | 💎 Rock Hound | `earth` | `all` | — |
| 7 | `feathers-shells` | Feathers, Fur & Shells | 🪶 Micro Zoologist | `biology` | `all` | Only use naturally shed feathers, fur, or empty shells. |
| 8 | `tech-pixels` | Tech & Pixels Up Close | 📱 Pixel Detective | `tech` | `6-9` | Turn screen brightness low; never open powered electronics. |
| 9 | `secret-codes` | Micro-Security & Forensics | 🔍 Forensic Scout | `forensics` | `10-13` | — |
| 10 | `kitchen-chemistry` | Kitchen Chemistry | 🧪 Lab Chemist | `kitchen` | `10-13` | Do not eat lab samples after placing them on workspace surfaces. |
| 11 | `seeds-cells` | Seeds, Spores & Plant Armor | 🌻 Botany Pro | `biology` | `6-9` | Wash hands after touching outdoor plants or mushrooms. |
| 12 | `light-optics` | Light & Optics Challenge | 🌈 Optics Master | `optics` | `14+` | Never aim microscope LEDs directly into eyes. |

Full step lists (prompts, hints, `sampleObjective`, `magnificationTip`, `lightingTip`, `discussionQuestion`) live in [starter-quests.ts](file:///Users/brycedeneen/dev/max-scope/services/shared-dto/src/starter-quests.ts).

### 4.3 UI Upgrades (Desktop & Mobile)
- Search by title, tag, or step prompt; filter chips (`All | In Progress | Completed | Assigned`), category pills, difficulty badge matching global `AgeLevel`.
- Prominent `safetyNote` banner on applicable packs; expandable step tips (`magnificationTip`, `lightingTip`, `discussionQuestion`).
- Bonus steps (`required: false`) do not block the pack badge and unlock a gold `"★ Mastered"` ribbon when completed.

---

## 5. Pillar 2 — Admin / Parent / Teacher Quest Import, Export & Configuration

### 5.1 Portable Formats
1. **Canonical JSON Pack (`.maxquest.json`):** `schema: "max-scope.quest-pack.v1"`, Zod-validated in `@max-scope/shared-dto` (and mirrored into `@max-scope/core/quest-io.ts`).
2. **Spreadsheet CSV Import / Export:** Columns `quest_id, quest_title, quest_description, badge_emoji, badge_label, category, difficulty, safety_note, step_prompt, step_hint, sample_objective, discussion_question, required`. Groups rows by `quest_id` / `quest_title` with exact row + column validation errors. Export applies OWASP CSV formula escaping (`=`, `+`, `-`, `@`, `\t`, `\r` prefixed with `'`).
3. **Quick Sharing:**
   - Offline QR / deep-link (`maxscope://quest/import?p=<deflate-base64url>`).
   - Hosted short code (`MSQ-XXXX`, e.g., `https://maxscope.app/q/MSQ-XXXX`) for multi-quest packs + reference images.
   - Printable lab handout (steps, hints, QR code).

### 5.2 Conflict Resolution & Built-In Protection
- Built-in starter quest IDs cannot be overwritten or deleted (automatically rejected or remapped).
- Import Preview Modal lets admins choose:
  - **Update matching quests** (preserves student `questProgress` for matching step IDs).
  - **Import as new copies** (mints fresh quest/step IDs).
  - **Skip duplicates**.

### 5.3 Workspace Quest Configuration (`QuestWorkspaceConfig`)
- `hiddenQuestIds`: hide irrelevant quests.
- `pinnedQuestIds`: pin assigned labs to the top with an `"Assigned"` badge.
- `customOrder`: explicit curriculum ordering.
- `focusAssignedOnly`: "Lab Focus Mode" showing only pinned quests.
- `allowManualCheckoff`: default `true`; teachers can require AI photo verification.
- `requirePhotoForCompletion`: optional linked-specimen gate.
- `pinLocksQuests`: optional 4-digit Parent/Teacher PIN gate for Quest Manager, import/export, edit/delete, and Focus Mode.
- **Fork & Customize** built-in packs + **AI Quest Drafter** (BYOK or Hosted AI).

---

## 6. Pillar 3 — Optional Paid Hosted Service (`services/`)

### 6.1 Pricing & Entitlement Tiers

| Tier | Login Required? | Price | Hosted AI Allowance | Cloud Storage | Quests & Profiles |
|---|---|---|---|---|---|
| **Local + BYOK** | No | \$0 forever | BYOK (Anthropic / Gemini / OpenAI) or offline manual | Local disk/device | All 12 built-in + unlimited local custom/imported |
| **Cloud Starter** | Yes | \$0 | 15 one-time trial discoveries (hard-capped, no card) + BYOK | 250 MB | Cloud sync + public starter library |
| **Family / Explorer** | Yes | ~\$7/mo or \$69/yr | ~250 discoveries/mo + top-up packs | 15 GB | Private packs, share codes, up to 5 managed kid profiles |
| **Classroom / Educator** | Yes | ~\$24/mo or \$220/yr | Pooled class credit budget + per-Explorer daily caps | 100 GB | Teacher Web Portal, join codes (up to 30 seats), focus mode |
| **School / District** | Yes | Custom annual PO | Pooled credits + custom rate cards via `token-svc` | Pooled + retention | Multi-classroom RBAC, shared catalog, MCP automation |

Canceling or hitting a credit cap **never locks out** specimens or quests: users can top up, switch to BYOK, or export back to a local folder.

### 6.2 Service Architecture (`services/`)
- **`services/shared-dto`** (`@max-scope/shared-dto`): native ESM enums (`XxxENUM`), Zod quest-pack/CSV schemas, v2 starter quests catalog, DTO classes/interfaces.
- **`services/svc`** (`@max-scope/svc`): NestJS 11 REST API on `:3000`:
  - `auth/`: Argon2id + `zxcvbn` email/password, Google OIDC (PKCE + native JWKS), Apple Sign-In (`form_post` + native JWKS + Private Relay + account revocation hook), rotating refresh sessions with `familyId` replay detection, Classroom Join Codes (zero-PII Explorer JWT), default-deny `PermissionsRESTGuard` + startup `AuthRouteAuditService`.
  - `organizations/`: Personal/Family/Classroom/School orgs, memberships, COPPA-safe Explorer profiles, join code lifecycle.
  - `quests/`: Public library (`GET /v1/quests/library`), org CRUD, JSON/CSV import (`update | copy | skip`) & export, workspace config, step progress, short share codes (`MSQ-XXXX`).
  - `specimens/`: CRUD with Guess-First spoiler guard in search, cursor-paginated delta sync + push with deterministic LWW / chat-ID merge / monotonic completion / tombstones.
  - `media/`: Cloudflare R2 / S3 / MinIO presigned PUT (5 min) & GET (15 min), MIME & size enforcement (15 MB photo, 150 MB video), magic-byte validation, EXIF/GPS strip hook, storage metering.
  - `token-svc/`: Adapter to standalone `@redbricksoftware/token-svc` (`TOKEN_SVC_MODE=remote`) plus identical `bigint` micro-unit embedded ledger (`TOKEN_SVC_MODE=embedded`) enforcing `429 METER_HARD_CAP_EXCEEDED`.
  - `ai/`: Vercel AI SDK (`@ai-sdk/google`, `@ai-sdk/anthropic`, `@ai-sdk/openai`), `FAST` (1 credit) & `DEEP` (3 credits) tiers with primary→fallback failover, Redis/in-memory dedup cache, per-Explorer daily cap, pre-flight check → execute → `bigint` settlement, Guess-First & `sampleObjective` prompts, `generate-quest` endpoint.
  - `billing/`: Stripe Checkout/Portal/Webhooks (`rawBody` HMAC + idempotency) + RevenueCat webhook ingress normalizing into `EntitlementSyncService` + idempotent 15-credit Free Starter trial provisioning.
  - `mcp/`: `@modelcontextprotocol/sdk` server at `POST /v1/mcp` with role-filtered Educator & Platform Admin toolsets and `McpAuditLogEntity` recording.
- **Database:** PostgreSQL 16 (`synchronize: false`), writer + `'read'` replica, forward-only migrations in `services/svc/src/migrations/`.
- **Observability & Security:** Pino deep credential redaction, `helmet`, strict `CORS_ALLOWED_ORIGINS`, fail-closed production secret assertions, dev-only `installMissingOrgFilterGuard`, `fetchPinned` single-resolution SSRF guard.

### 6.3 Offline-First Client Sync (`HybridSyncStorageProvider`)
- Wraps `LocalStorageProvider` (Desktop) / `MobileStorageProvider` (Mobile) + `CloudStorageProvider`.
- Local writes commit immediately; persistent `sync-outbox.json` uploads media and pushes mutations with exponential backoff.
- `GET /v1/organizations/:orgId/sync?cursor=<opaque>` pulls delta updates & tombstones.
- Conflict merge: field-level LWW for `title`/`notes`/`questConfig`; message-ID union sorted by `createdAt` for `chatHistory`; monotonic merge preferring `completed: true` + `verifiedByAI: true` unless explicitly undone with newer timestamp.
- Mobile caches thumbnails locally and supports "Wi-Fi Only Video Sync".
