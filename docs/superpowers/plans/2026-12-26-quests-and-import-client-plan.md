# Max-Scope — Client Quests, Import/Config & Cloud Integration Plan

> **Status:** Deferred until active Desktop/Mobile test builder completes.  
> **Spec:** [2026-12-26-quests-and-hosted-service-design.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/specs/2026-12-26-quests-and-hosted-service-design.md)  
> **Backend Plan:** [2026-12-26-hosted-service-plan.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/plans/2026-12-26-hosted-service-plan.md)

## Scope

Covers all client-side changes that touch `packages/core`, Desktop Electron (`src/`), Mobile Expo (`apps/mobile/`), and the new Teacher Web Portal (`apps/web-portal/`). Do **not** begin executing until the concurrent test builder finishes.

---

## Phase 1: New Quests & Schema v2 (`v0.3.0-alpha`)

### Task 1.1 — Extend `@max-scope/core` Quest Types & Starter Catalog
- **Files:** `packages/core/src/types.ts`, `packages/core/src/starter-quests.ts`, `packages/core/src/ai/prompts.ts`, `packages/core/src/providers/ai.ts`
- Add optional v2 fields to `Quest` (`category`, `difficulty`, `estimatedMinutes`, `tags`, `safetyNote`, `author`, `source`, `packId`, `version`, `updatedAt`) and `QuestStep` (`sampleObjective`, `magnificationTip`, `lightingTip`, `discussionQuestion`, `referenceImageUrl`, `required`).
- Port all **12 starter packs (48 steps)** from [starter-quests.ts](file:///Users/brycedeneen/dev/max-scope/services/shared-dto/src/starter-quests.ts).
- Update `QuestVerifyRequest` with optional `sampleObjective?: string` and incorporate it in `buildQuestVerifyPrompt`.
- **Tests:** `tests/shared/starter-quests.test.ts`, `tests/core/hermes-compat.test.ts` (zero `node:*`, unique IDs, v1 `max-scope-data.json` backward-compatibility load test).

### Task 1.2 — Upgrade Desktop & Mobile Quest UI
- **Files:** `src/renderer/src/components/ScienceQuestsView.tsx`, `apps/mobile/src/screens/QuestsScreen.tsx`
- Add search bar, status filter pills (`All | In Progress | Completed | Assigned`), category filter chips, and difficulty badge highlighting current `AgeLevel`.
- Render `safetyNote` callout banner on packs with safety guidance.
- Render expandable `magnificationTip`, `lightingTip`, and `discussionQuestion` per step.
- Support bonus steps (`required: false`): excluded from base badge completion check; show gold `"★ Mastered"` ribbon when all bonus steps are done.
- **Tests:** Extend `tests/renderer/app-views.test.tsx` and mobile quest logic tests.

---

## Phase 2: Admin / Parent / Teacher Quest Import, Export & Configuration (`v0.3.0`)

### Task 2.1 — Hermes-Safe Quest IO Module (`@max-scope/core/quest-io.ts`)
- **Files:** `packages/core/src/quest-io.ts`, `packages/core/src/index.ts`
- Port Zod-free or Hermes-safe validators matching `services/shared-dto/src/schemas/quest-pack.schema.ts`:
  - `parseQuestPackJson(raw)` (`max-scope.quest-pack.v1`)
  - `parseQuestsCsv(csv)` (row/column error reporting, grouping by `quest_id` / `quest_title`)
  - `exportQuestsToCsv(quests)` (OWASP formula escaping)
  - `encodeQuestSharePayload(quest)` / `decodeQuestSharePayload(payload)` (`maxscope://quest/import?p=...`)
- **Tests:** `tests/core/quest-io.test.ts` covering malformed JSON, missing columns, quoted commas/newlines, CSV formula escaping, and built-in ID collision detection.

### Task 2.2 — Workspace Quest Config & PIN Lock
- **Files:** `src/main/local-storage.ts`, `apps/mobile/src/storage/mobile-storage.ts`, `src/main/config-store.ts`, `apps/mobile/src/storage/mobile-config-store.ts`, `src/shared/ipc.ts`, `src/main/ipc-handlers.ts`
- Add optional `questConfig?: QuestWorkspaceConfig` to `PersistedWorkspaceData` (`hiddenQuestIds`, `pinnedQuestIds`, `customOrder`, `focusAssignedOnly`, `allowManualCheckoff`, `requirePhotoForCompletion`).
- Add `importQuests(pack, conflictStrategy)` (`'update' | 'copy' | 'skip'`), preserving step progress when `conflictStrategy === 'update'`.
- Add `pinLocksQuests: boolean` to `ConfigStore` & `MobileConfigStore` (default `false`); enforce PIN on Quest Manager mutations, import/export, and custom quest CRUD when enabled.
- **Tests:** Extend `tests/main/local-storage.test.ts`, `tests/main/config-store.test.ts`, `tests/mobile/mobile-storage.test.ts`, `tests/mobile/mobile-config-store.test.ts`.

### Task 2.3 — Import Preview Modal, Quest Manager, Fork & AI Quest Drafter
- **Files:** Desktop `ScienceQuestsView.tsx` + new `QuestImportModal.tsx` / `QuestManagerPanel.tsx`; Mobile `QuestsScreen.tsx` + document picker / `expo-camera` QR scanner.
- Desktop supports file dialog (`.maxquest.json`, `.csv`), drag-and-drop, and paste share link/code.
- Printable lab sheet (`window.print()` stylesheet on Desktop; shareable PDF/text on Mobile).
- **Fork & Customize** button on built-in quests creates an editable custom copy.
- **AI Quest Drafter** form (topic, age band, step count, supplies) calls active BYOK provider (or Hosted AI once signed in) to draft a `Quest` in the editor for review before saving.
- **Tests:** Component/UI tests for conflict strategy selection, PIN prompt flow, fork copy integrity, and printable view.

---

## Phase 5: Hosted Cloud Client Integration & Teacher Web Portal (`v0.4.0`)

### Task 5.1 — Replace Stubs in `@max-scope/core`
- **Files:** `packages/core/src/providers/hosted-ai.ts`, `packages/core/src/providers/cloud-storage.ts`, `packages/core/src/providers/hybrid-sync.ts`, `packages/core/src/auth/auth-client.ts`, `packages/core/src/types.ts`
- Widen `AppSettingsView.activeProvider` to `AIProviderKind` (`'anthropic' | 'gemini' | 'openai' | 'hosted'`).
- Add `storageMode: 'local' | 'cloud-sync'` and `cloudAccount?: CloudAccountSummary`.
- Implement `HostedAIProvider` against `services/svc` `/v1/organizations/:orgId/ai/*` with `QuotaExceededError` handling (prompting top-up or BYOK switch).
- Implement `CloudStorageProvider` against `/v1/organizations/:orgId/{media,quests,specimens,sync}`.
- Implement `HybridSyncStorageProvider`: immediate local write, persistent `sync-outbox.json`, exponential backoff retry, cursor delta pull, and deterministic merge rules (field LWW, chat-ID union, monotonic quest completion).
- **Tests:** `tests/core/hybrid-sync.test.ts` (offline queue, reconnect replay, conflict merges, tombstone deletion, `429` quota fallback).

### Task 5.2 — Desktop (Electron) Auth, Billing & Sync UI
- Add `auth:*` and `sync:*` IPC channels; store refresh token exclusively in `electron.safeStorage` (access token in main-process RAM).
- Google/Apple OAuth opens OS default browser with PKCE loopback redirect (`http://127.0.0.1:<port>/callback`, fallback `maxscope://auth/callback`) → `POST /v1/auth/oauth/exchange`.
- Email+Password login, Classroom Join Code entry, Account Deletion button, Stripe Checkout/Portal external browser launch, credit/storage gauges.
- Enable the currently-disabled `Max-Scope Cloud` options in `SettingsModal.tsx` while prominently keeping *"Continue Free Locally — no account needed"*.

### Task 5.3 — Mobile (Expo) Native Auth, RevenueCat & Sync UI
- Add `expo-apple-authentication`, `expo-auth-session` (Google PKCE), `react-native-purchases` (RevenueCat StoreKit 2 + Play Billing), and QR Classroom Join Code scanner.
- Refresh token in `expo-secure-store`; in-app **Delete Account** flow calling `DELETE /v1/auth/account` (Apple Guideline 5.1.1(v)).
- Toggle for **Wi-Fi Only Video Sync** and on-demand full-res media caching.

### Task 5.4 — Teacher & Admin Web Portal (`apps/web-portal`)
- Scaffold Vite + React 19 + Tailwind v4 app (mirroring `kineticflux/web` conventions: access token in JS memory only, `HttpOnly; SameSite=Strict` refresh cookie, `withCredentials: true`).
- Pages: Login (Google/Apple/Password), Teacher Quest Studio (visual editor + CSV/JSON import/export + AI Quest Drafter + short share codes), Classroom Dashboard (join codes, focus mode, Explorer profiles, aggregated progress), Specimen Review, Billing (Stripe Checkout/Portal), and Platform Admin Console (embed `@redbricksoftware/token-svc-ui`).
- Verification: Vitest component tests + Playwright e2e flows.
