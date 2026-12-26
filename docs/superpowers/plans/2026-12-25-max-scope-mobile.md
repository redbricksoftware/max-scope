# Max-Scope Mobile (React Native / Expo) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the single React Native (Expo + TypeScript) mobile app for iOS (iPhone + iPad) and Android in `apps/mobile`, sharing pure domain/AI/prompt/catalog/quest logic with desktop via `packages/core` (`@max-scope/core`) while keeping desktop v0.2.0 builds and tests 100% intact.

**Architecture:** Root Electron desktop stays in place and consumes `@max-scope/core` through re-exports/aliases so zero desktop signing or CI paths move. `packages/core` holds Hermes-safe, zero-`node:*` TypeScript modules. `apps/mobile` is an Expo SDK 52 Prebuild app with a local `modules/usb-microscope` native module for iPadOS 17+ `.external` UVC and Android `UsbManager` UVC discovery, `expo-secure-store` Keychain/Keystore encryption, `expo-file-system` local storage, and a 4-tab touch UI (`Live Scope`, `Notebook`, `Quests`, `Settings`).

**Tech Stack:** pnpm workspaces, TypeScript 5.7, Vitest 2.1, Expo SDK 52, React Native 0.76, `expo-camera`, `expo-image-picker`, `expo-file-system`, `expo-secure-store`, `expo-crypto`, `expo-sharing`, Swift (iPadOS 17+ AVFoundation), Kotlin (Android `UsbManager`), `lucide-react-native` / vector icons.

**Spec:** [2026-12-25-max-scope-mobile-design.md](file:///Users/brycedeneen/dev/max-scope/docs/superpowers/specs/2026-12-25-max-scope-mobile-design.md)

## Global Constraints

- Zero regressions across all 15 existing desktop test files (189 tests), `tsc` (node + web), `electron-vite build`, `electron-builder.yml`, `scripts/release-mac.sh`, `.github/workflows/release.yml`, and `scripts/eval/`.
- `@max-scope/core` must contain zero `node:*` imports and use `AbortController` + `setTimeout` instead of `AbortSignal.timeout` for Hermes compatibility.
- App identifier `com.redbricksoftware.maxscope`, display name `Max-Scope`, reuse `build/icon.png` for mobile app icon / adaptive icon / splash.
- `MAX_CURATED_MODELS_PER_PROVIDER = 6`; `DEFAULT_MODELS` = `{ anthropic: 'claude-opus-5-6', gemini: 'gemini-3.8-flash', openai: 'gpt-6.3-astra' }`; `RECOMMENDED_MODEL_IDS` = Anthropic `['claude-opus-5-6', 'claude-sonnet-5-6']`, Gemini `['gemini-3.8-flash', 'gemini-pro-latest']`, OpenAI `[]`.
- API keys encrypted in iOS Keychain / Android Keystore via `expo-secure-store`; never logged or stored in plaintext.
- 4-digit PIN hashed with random salt; `resetPinAndClearKeys` wipes PIN and all API keys atomically; `disablePin` and `setPin` serialized.
- 100% local-first offline capture and storage; cloud storage and hosted AI remain stubbed interfaces.
- Run desktop verification directly via `./node_modules/.bin/vitest run`, `./node_modules/.bin/tsc`, `./node_modules/.bin/electron-vite build` in sandbox (avoid pnpm v11 store check).

## Review Focus

1. **Hermes runtime without `AbortSignal.timeout`** — verify `packages/core/src/ai/errors.ts` times out cleanly using `AbortController` + `setTimeout` even when `globalThis.AbortSignal.timeout` is `undefined` (pinned in Task 1).
2. **Corrupted `max-scope-data.json` backup + index-before-unlink media deletion** — verify corrupted index backs up to `.corrupt.bak` before resetting, and media files stay intact if index persistence fails during `deleteSpecimen` (pinned in Task 3).
3. **Concurrent `disablePin`/`setPin` serialization + atomic `resetPinAndClearKeys` wipe** — verify old PIN cannot wipe a concurrent newly set PIN, and reset clears PIN + every saved key together (pinned in Task 3).
4. **Guess-First spoiler guard in Notebook search, cards, and share captions** — verify unrevealed `aiAnalysis` titles/identifications never appear in search matches, gallery labels, or shared text (pinned in Tasks 3 & 6).
5. **Camera source switching teardown, preferred source persistence, denied permission & iPhone UVC guidance** — verify previous stream stops cleanly on switch, preferred camera persists across tab changes, denied permission shows recovery UI, and iPhone reports USB UVC unsupported with built-in/import fallback (pinned in Tasks 4 & 5).

---

### Task 1: Extract `@max-scope/core` Shared Package & Hermes-Safe Timeout

**Files:**
- Modify: `pnpm-workspace.yaml`
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/src/index.ts`
- Create: `packages/core/src/errors.ts`, `packages/core/src/types.ts`, `packages/core/src/model-catalog.ts`, `packages/core/src/starter-quests.ts`, `packages/core/src/specimen-helpers.ts`
- Create: `packages/core/src/providers/ai.ts`, `packages/core/src/providers/storage.ts`, `packages/core/src/providers/cloud-storage.stub.ts`, `packages/core/src/providers/hosted-ai.stub.ts`
- Create: `packages/core/src/ai/anthropic.ts`, `packages/core/src/ai/gemini.ts`, `packages/core/src/ai/openai.ts`, `packages/core/src/ai/errors.ts`, `packages/core/src/ai/factory.ts`, `packages/core/src/ai/parser.ts`, `packages/core/src/ai/prompts.ts`
- Modify: `src/shared/*`, `src/main/ai/*` (thin re-exports from `@max-scope/core`)
- Modify: `tsconfig.node.json`, `tsconfig.web.json`, `vitest.config.ts`, `electron.vite.config.ts` (map `@max-scope/core` → `packages/core/src`)
- Test: `tests/core/hermes-compat.test.ts`

**Interfaces:**
- Consumes: existing pure modules from `src/shared/*` and `src/main/ai/*`.
- Produces: `@max-scope/core` exporting all shared types, `DEFAULT_MODELS`, `FALLBACK_MODELS`, `curateProviderModels`, `isRecommendedModel`, `STARTER_QUESTS`, `AIProviderError`, `PinRequiredError`, `createAIProvider`, `AnthropicAIProvider`, `GeminiAIProvider`, `OpenAIAIProvider`, `buildSystemPrompt`, `buildIdentifyUserPrompt`, `buildFollowUpSystemPrompt`, `buildQuestVerifyPrompt`, `parseIdentifyResponse`, `parseQuestVerifyResponse`, `CloudStorageStub`, `HostedAIStub`, and `getSpecimenDisplayTitle`.

- [ ] **Step 1: Write the failing test** (`tests/core/hermes-compat.test.ts`)
  - Assert no file under `packages/core/src/` imports `node:` or references `process.env` or `Buffer`.
  - Temporarily delete/undefine `AbortSignal.timeout` (mocking with `vi.stubGlobal` / property descriptor), call `postJson` against a never-resolving `fetchImpl` with fake timers, advance `45_000` ms, and assert rejection with `AIProviderError` (`code: 'NETWORK_ERROR'`).
  - Assert re-exports from `@max-scope/core` equal desktop `@shared/types` (`DEFAULT_MODELS`, `FALLBACK_MODELS`, `RECOMMENDED_MODEL_IDS`).

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/core/hermes-compat.test.ts`
  - Expected: FAIL because `packages/core` does not exist yet.

- [ ] **Step 3: Create `packages/core` and wire desktop re-exports**
  - Add `packages: ['packages/*', 'apps/*']` to `pnpm-workspace.yaml` preserving `allowBuilds`.
  - Move pure shared TypeScript files into `packages/core/src/` (replacing `AbortSignal.timeout` in `packages/core/src/ai/errors.ts` with `new AbortController()` + `setTimeout(..., REQUEST_TIMEOUT_MS)` cleared in `finally`, forwarding external `init.signal` abort events cleanly).
  - Replace desktop `src/shared/*` and `src/main/ai/*` files with thin re-exports pointing at `@max-scope/core/*` (preserving `scripts/eval/prompts.mjs` parity — update `tests/eval/eval-runner.test.ts` only if needed).
  - Add `@max-scope/core` path aliases in `tsconfig.node.json`, `tsconfig.web.json`, `vitest.config.ts`, and `electron.vite.config.ts`.

- [ ] **Step 4: Run verification to verify it passes**
  - Run: `./node_modules/.bin/tsc --noEmit -p tsconfig.node.json && ./node_modules/.bin/tsc --noEmit -p tsconfig.web.json && ./node_modules/.bin/vitest run && ./node_modules/.bin/electron-vite build`
  - Expected: exit 0; all 16 test files pass (189 existing + new Hermes compat tests).

- [ ] **Step 5: Commit**
  - `git add pnpm-workspace.yaml packages/core src/shared src/main/ai tsconfig.node.json tsconfig.web.json vitest.config.ts electron.vite.config.ts tests/core/hermes-compat.test.ts`
  - `git commit -m "refactor: extract Hermes-safe @max-scope/core shared package"`

---

### Task 2: Scaffold Expo React Native App (`apps/mobile`) & Workspace Config

**Files:**
- Create: `apps/mobile/package.json`
- Create: `apps/mobile/app.json`
- Create: `apps/mobile/tsconfig.json`
- Create: `apps/mobile/babel.config.js`
- Create: `apps/mobile/metro.config.js`
- Create: `apps/mobile/assets/icon.png` (copied from `build/icon.png`)
- Create: `apps/mobile/assets/adaptive-icon.png` (copied from `build/icon.png`)
- Create: `apps/mobile/assets/splash-icon.png` (copied from `build/icon.png`)
- Create: `apps/mobile/src/theme.ts` (Max-Scope light science-lab palette tokens)
- Create: `apps/mobile/App.tsx` (minimal smoke entry rendering `Max-Scope` title)
- Test: `tests/mobile/config.test.ts`

**Interfaces:**
- Consumes: `@max-scope/core`, `build/icon.png`.
- Produces: runnable Expo SDK 52 workspace config (`com.redbricksoftware.maxscope`, iOS camera + photo library usage strings, Android `CAMERA` + `android.hardware.usb.host` feature + permissions, Metro monorepo resolution for `packages/core`), and `apps/mobile/src/theme.ts` color/spacing tokens.

- [ ] **Step 1: Write the failing test** (`tests/mobile/config.test.ts`)
  - Assert `apps/mobile/app.json` has `expo.name === 'Max-Scope'`, `expo.ios.bundleIdentifier === 'com.redbricksoftware.maxscope'`, `expo.android.package === 'com.redbricksoftware.maxscope'`, `NSCameraUsageDescription`, `NSPhotoLibraryUsageDescription`, `android.permission.CAMERA`, and `expo-camera` / `expo-image-picker` / `expo-secure-store` plugins.
  - Assert `apps/mobile/assets/icon.png`, `adaptive-icon.png`, and `splash-icon.png` exist.
  - Assert `theme.colors.teal === '#0D9488'`, `theme.colors.background === '#F8FAFC'`, `theme.colors.slate === '#0F172A'`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/mobile/config.test.ts`
  - Expected: FAIL (`apps/mobile/app.json` missing).

- [ ] **Step 3: Create Expo config, assets, theme, and minimal `App.tsx`**
  - Create `apps/mobile/package.json` targeting Expo SDK `~52.0.0`, React Native `0.76.x`, React `18.3.1`, `@max-scope/core: workspace:*`, `expo-camera`, `expo-image-picker`, `expo-file-system`, `expo-secure-store`, `expo-crypto`, `expo-sharing`, `expo-status-bar`, `lucide-react-native`, `react-native-svg`, `react-native-safe-area-context`.
  - Configure `apps/mobile/metro.config.js` with `watchFolders: [path.resolve(__dirname, '../..')]` and `nodeModulesPaths` covering app + root so Metro resolves `@max-scope/core` cleanly.
  - Configure `apps/mobile/tsconfig.json` extending `expo/tsconfig.base` with `@max-scope/core` mapped to `../../packages/core/src`.
  - Copy `build/icon.png` into `apps/mobile/assets/{icon,adaptive-icon,splash-icon}.png`.
  - Create `apps/mobile/src/theme.ts` and minimal `apps/mobile/App.tsx`.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `./node_modules/.bin/vitest run tests/mobile/config.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add apps/mobile tests/mobile/config.test.ts`
  - `git commit -m "feat(mobile): scaffold Expo React Native app with Max-Scope branding"`

---

### Task 3: Mobile Local Storage, SecureStore Config & PIN Lock

**Files:**
- Create: `apps/mobile/src/storage/adapters.ts` (`FileSystemAdapter`, `SecureStoreAdapter`, `CryptoAdapter` interfaces + Expo implementations)
- Create: `apps/mobile/src/storage/mobile-storage.ts` (`MobileStorageProvider` implementing `StorageProvider`)
- Create: `apps/mobile/src/storage/mobile-config-store.ts` (`MobileConfigStore` with SecureStore key storage, salted PIN hashing, mutex serialization)
- Create: `apps/mobile/src/storage/share.ts` (`buildSpecimenShareText(specimen)` spoiler-safe helper + `shareSpecimen` wrapper)
- Test: `tests/mobile/mobile-storage.test.ts`
- Test: `tests/mobile/mobile-config-store.test.ts`

**Interfaces:**
- Consumes: `@max-scope/core` (`StorageProvider`, `Specimen`, `Quest`, `QuestWithProgress`, `DEFAULT_MODELS`, `STARTER_QUESTS`, `BYOKProviderKind`, `AgeLevel`, `AppSettingsView`, `PinRequiredError`, `getSpecimenDisplayTitle`).
- Produces:
  - `MobileStorageProvider(rootDir: string, fs: FileSystemAdapter)` implementing `savePhoto`, `saveVideo`, `listSpecimens`, `updateSpecimen`, `deleteSpecimen`, `listQuests`, `createQuest`, `updateQuest`, `deleteQuest`, `setQuestStepComplete`, `resolveMediaUri`, `exportWorkspaceSummary`.
  - `MobileConfigStore(fs: FileSystemAdapter, secureStore: SecureStoreAdapter, crypto: CryptoAdapter, rootDir: string)` exposing `getSettingsView`, `updateSettings`, `saveApiKey`, `clearApiKey`, `getDecryptedApiKey`, `setPin`, `verifyPin`, `disablePin`, `resetPinAndClearKeys`, `isPinUnlocked`, `lockPin`.
  - `buildSpecimenShareText(specimen: Specimen): string`.

- [ ] **Step 1: Write failing tests** (`tests/mobile/mobile-storage.test.ts` and `tests/mobile/mobile-config-store.test.ts`)
  - Storage: save photo/video to `media/` + atomic index write; list/filter/search specimens; **Guess-First spoiler guard** (unrevealed specimen hides AI title/identification from search and `buildSpecimenShareText`); **corrupted `max-scope-data.json`** backs up to `.corrupt.bak` and resets cleanly; **index-before-unlink** preserves media file if index write throws during `deleteSpecimen`; custom quest CRUD + progress updates + unlink on specimen delete.
  - Config/PIN: fresh defaults (`activeProvider: 'anthropic'`, `models: DEFAULT_MODELS`); auto-activates first configured provider without hijacking existing active key and falls back on clear; API keys stored ONLY in `SecureStoreAdapter` (never written to `config.json`, exposing only `last4` for keys >= 8 chars); 4-digit PIN validation & salted hash; **concurrent `disablePin` + `setPin` serialization** (old PIN cannot wipe concurrent newly set PIN); **`resetPinAndClearKeys` wipes PIN and all SecureStore keys atomically**.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `./node_modules/.bin/vitest run tests/mobile/mobile-storage.test.ts tests/mobile/mobile-config-store.test.ts`
  - Expected: FAIL (`mobile-storage` / `mobile-config-store` missing).

- [ ] **Step 3: Implement `adapters.ts`, `mobile-storage.ts`, `mobile-config-store.ts`, and `share.ts`**
  - Keep core classes pure over the injectable `FileSystemAdapter`, `SecureStoreAdapter`, and `CryptoAdapter` interfaces; export lazy Expo-backed adapter factories (`createExpoFileSystemAdapter`, `createExpoSecureStoreAdapter`, `createExpoCryptoAdapter`) so Vitest never imports native Expo runtime modules.
  - Use promise-chain mutex serialization inside both `MobileStorageProvider` and `MobileConfigStore` matching desktop's concurrency guarantees.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `./node_modules/.bin/vitest run tests/mobile/mobile-storage.test.ts tests/mobile/mobile-config-store.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add apps/mobile/src/storage tests/mobile/mobile-storage.test.ts tests/mobile/mobile-config-store.test.ts`
  - `git commit -m "feat(mobile): add local storage provider, SecureStore config, and PIN lock"`

---

### Task 4: Viewport Math, Camera Source Manager & Native USB Microscope Module

**Files:**
- Create: `apps/mobile/src/camera/viewport-math.ts` (zoom/pan/crosshair clamping, pinch-zoom math)
- Create: `apps/mobile/src/camera/source-manager.ts` (`CameraSourceManager` unifying built-in camera, photo import, iPadOS `.external` UVC, Android `UsbManager` UVC, persistence, iPhone capability detection)
- Create: `apps/mobile/modules/usb-microscope/expo-module.config.json`
- Create: `apps/mobile/modules/usb-microscope/index.ts` (TS bridge with graceful fallback when native module absent)
- Create: `apps/mobile/modules/usb-microscope/ios/UsbMicroscopeModule.swift` (iPadOS 17+ `AVCaptureDevice.DiscoverySession` `.external`, returning `supported: false` on iPhone)
- Create: `apps/mobile/modules/usb-microscope/android/src/main/java/com/maxscope/usbmicroscope/UsbMicroscopeModule.kt` (`UsbManager` UVC class `0x0E` discovery, permission request, attach/detach events)
- Test: `tests/mobile/camera-and-viewport.test.ts`

**Interfaces:**
- Consumes: `UsbMicroscopeDevice` (`{ id, name, source: 'builtin-back' | 'builtin-front' | 'usb-uvc' | 'photo-import', vendorId?, productId?, hasPermission? }`).
- Produces:
  - `clampViewport`, `applyPinchZoom`, `applyPanDelta`, `setNormalizedCenter`, `resetViewport`.
  - `CameraSourceManager` (`refreshSources`, `selectSource`, `requestUsbPermission`, `getState`, `getPlatformGuidance`, `subscribe`, `dispose`).
  - `UsbMicroscopeNative` (`isUsbUvcSupported`, `listUsbDevices`, `requestPermission`, `addDeviceChangeListener`).

- [ ] **Step 1: Write the failing test** (`tests/mobile/camera-and-viewport.test.ts`)
  - Viewport math: zoom clamped `[1, 8]`, pan stays within scaled bounds, crosshair center normalized `[0, 1]`, reset restores defaults.
  - Source manager: enumerates built-in + USB devices; persists preferred `sourceId` (with label fallback) across re-instantiation; **tears down active stream on source switch**; handles denied permission cleanly; **iPhone (`platform: 'ios', isTablet: false`) returns `usbSupported: false` with friendly guidance message mentioning built-in camera & photo import**; **iPad (`isTablet: true`) and Android discover `usb-uvc` devices and request permission**.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/mobile/camera-and-viewport.test.ts`
  - Expected: FAIL (`viewport-math` / `source-manager` missing).

- [ ] **Step 3: Implement `viewport-math.ts`, `source-manager.ts`, and `modules/usb-microscope`**
  - Keep `source-manager.ts` pure over injected `NativeCameraAdapter`, `PreferencesAdapter`, and `PlatformInfo`.
  - Write clean Swift `UsbMicroscopeModule.swift` checking `UIDevice.current.userInterfaceIdiom == .pad` and `#available(iOS 17.0, *)` before querying `AVCaptureDevice.DiscoverySession(deviceTypes: [.external], mediaType: .video, position: .unspecified)`.
  - Write clean Kotlin `UsbMicroscopeModule.kt` filtering `UsbManager.deviceList` for USB Video Class (`USB_CLASS_VIDEO = 14` / `0x0E`), broadcasting attach/detach events, and requesting USB permission via `PendingIntent`.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `./node_modules/.bin/vitest run tests/mobile/camera-and-viewport.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add apps/mobile/src/camera apps/mobile/modules/usb-microscope tests/mobile/camera-and-viewport.test.ts`
  - `git commit -m "feat(mobile): add camera source manager, viewport math, and native USB UVC module"`

---

### Task 5: Live Scope Screen & Capture Flow

**Files:**
- Create: `apps/mobile/src/components/CrosshairOverlay.tsx`
- Create: `apps/mobile/src/components/CameraSourceSheet.tsx`
- Create: `apps/mobile/src/components/DiscoveryBottomSheet.tsx`
- Create: `apps/mobile/src/screens/LiveScopeScreen.tsx`
- Create: `apps/mobile/src/screens/live-scope-logic.ts` (pure helpers for capture permission handling, photo-import normalization, iPhone UVC hint visibility, AI request guard preventing double-taps)
- Test: `tests/mobile/live-scope-logic.test.ts`

**Interfaces:**
- Consumes: `CameraSourceManager`, `viewport-math`, `MobileStorageProvider`, `MobileConfigStore`, `createAIProvider` from `@max-scope/core`.
- Produces: `<LiveScopeScreen />` supporting built-in `expo-camera` live preview (photo + video), USB device picker with iPhone guidance banner, photo library import (`expo-image-picker`), pinch-to-zoom & drag-to-pan (`PanResponder`), tap-to-set crosshair center, active Quest step banner, large shutter/record controls, and instant `<DiscoveryBottomSheet />`.

- [ ] **Step 1: Write the failing test** (`tests/mobile/live-scope-logic.test.ts`)
  - Assert `shouldShowIphoneUsbNotice` is true only on iPhone when user taps USB / views sources.
  - Assert double-tap guard blocks concurrent `identifySpecimen` calls for the same specimen.
  - Assert denied camera permission maps to recovery message + photo import fallback action.
  - Assert `formatRecordingDuration` formats `00:05`, `01:23`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/mobile/live-scope-logic.test.ts`
  - Expected: FAIL (`live-scope-logic` missing).

- [ ] **Step 3: Implement `live-scope-logic.ts`, overlays, bottom sheet, and `LiveScopeScreen.tsx`**
  - Keep touch targets >= 48pt for kids (ages 6–16) and classroom iPads.
  - Reuse `createAIProvider` from `@max-scope/core` directly on-device using the decrypted key from `MobileConfigStore`.
  - Handle recording guard when switching tabs (confirm before discarding an active recording).

- [ ] **Step 4: Run test to verify it passes**
  - Run: `./node_modules/.bin/vitest run tests/mobile/live-scope-logic.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add apps/mobile/src/screens/LiveScopeScreen.tsx apps/mobile/src/screens/live-scope-logic.ts apps/mobile/src/components/CrosshairOverlay.tsx apps/mobile/src/components/CameraSourceSheet.tsx apps/mobile/src/components/DiscoveryBottomSheet.tsx tests/mobile/live-scope-logic.test.ts`
  - `git commit -m "feat(mobile): build Live Scope screen with zoom, crosshair, capture, and AI sheet"`

---

### Task 6: Field Notebook & Discovery Quests Screens

**Files:**
- Create: `apps/mobile/src/components/DiscoveryCard.tsx` (Guess-First mode, reveal answer, age-level re-explain, cool facts, look closer, follow-up Q&A)
- Create: `apps/mobile/src/screens/FieldNotebookScreen.tsx` (gallery grid, search, filter chips, detail modal, share sheet, delete confirmation)
- Create: `apps/mobile/src/screens/QuestsScreen.tsx` (4 starter quests, progress badges, custom quest create/edit/delete, jump-to-capture active step, AI photo verification)
- Create: `apps/mobile/src/screens/notebook-logic.ts` (pure filter/sort/spoiler-safe card label helpers)
- Test: `tests/mobile/notebook-logic.test.ts`

**Interfaces:**
- Consumes: `MobileStorageProvider`, `buildSpecimenShareText`, `createAIProvider`, `@max-scope/core` (`Specimen`, `QuestWithProgress`, `AgeLevel`).
- Produces: `<FieldNotebookScreen />`, `<QuestsScreen />`, `<DiscoveryCard />`.

- [ ] **Step 1: Write the failing test** (`tests/mobile/notebook-logic.test.ts`)
  - Assert `filterNotebookSpecimens` filters by `all | photo | video | ai` and case-insensitive search while **never matching hidden/unrevealed `aiAnalysis` fields**.
  - Assert `getCardSubtitle` hides AI identification until `aiAnalysis.revealed === true`.
  - Assert `computeQuestSummary` returns accurate completed/total counts across starter and custom quests.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/mobile/notebook-logic.test.ts`
  - Expected: FAIL (`notebook-logic` missing).

- [ ] **Step 3: Implement `notebook-logic.ts`, `DiscoveryCard.tsx`, `FieldNotebookScreen.tsx`, and `QuestsScreen.tsx`**
  - Keep Guess-First spoiler protection consistent across gallery cards, search, detail header, and Share button (`expo-sharing`).
  - Allow selecting an existing Notebook photo OR launching Live Scope to verify a quest step via `provider.verifyQuestStep(...)`.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `./node_modules/.bin/vitest run tests/mobile/notebook-logic.test.ts`
  - Expected: PASS.

- [ ] **Step 5: Commit**
  - `git add apps/mobile/src/components/DiscoveryCard.tsx apps/mobile/src/screens/FieldNotebookScreen.tsx apps/mobile/src/screens/QuestsScreen.tsx apps/mobile/src/screens/notebook-logic.ts tests/mobile/notebook-logic.test.ts`
  - `git commit -m "feat(mobile): add Field Notebook, DiscoveryCard, and Quests screens"`

---

### Task 7: 3-Tab Settings Screen, App Shell, Docs & Full Verification

**Files:**
- Create: `apps/mobile/src/components/PinLockModal.tsx` (4-digit keypad, unlock, forgot-PIN reset warning that clears keys)
- Create: `apps/mobile/src/screens/SettingsScreen.tsx` (3 tabs: `AI Provider` with 3-step flow + curated top-6 picker + `★ Recommended for Microscope` badges + OpenAI tip + live Refresh + Test Connection, `Storage` with specimen count/path + export summary, `Parent Lock` with enable/change/disable/reset PIN)
- Modify: `apps/mobile/App.tsx` (wire `MobileStorageProvider`, `MobileConfigStore`, `CameraSourceManager`, 4-tab bottom navigation `Live Scope | Notebook | Quests | Settings`, PIN lock gate on Settings tab & app backgrounding)
- Create: `docs/MOBILE.md` (Expo Dev Client / Prebuild guide, iPadOS vs Android vs iPhone USB microscope matrix, local build commands, signing notes)
- Test: `tests/mobile/settings-logic.test.ts`

**Interfaces:**
- Consumes: all previous tasks + `@max-scope/core` (`DEFAULT_MODELS`, `FALLBACK_MODELS`, `curateProviderModels`, `isRecommendedModel`).
- Produces: complete Max-Scope Mobile app wired in `apps/mobile/App.tsx` + `docs/MOBILE.md`.

- [ ] **Step 1: Write the failing test** (`tests/mobile/settings-logic.test.ts`)
  - Assert `groupModelsForPicker(provider, models)` splits Anthropic & Gemini into `recommended` + `other` capped at 6, and puts zero OpenAI models in `recommended`.
  - Assert `formatActiveProviderBanner(settings)` formats `Using Anthropic · claude-opus-5-6` and handles unconfigured state cleanly.
  - Assert `validatePinEntry('1234')` passes and `'12'`, `'abcd'` fail.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `./node_modules/.bin/vitest run tests/mobile/settings-logic.test.ts`
  - Expected: FAIL (`settings-logic` missing).

- [ ] **Step 3: Implement `settings-logic.ts` (co-located or inside `SettingsScreen`), `PinLockModal.tsx`, `SettingsScreen.tsx`, wire `App.tsx`, and write `docs/MOBILE.md`**
  - Keep `SettingsScreen` mirroring desktop's 3 tabs and 3-step AI setup (`1. Pick a provider` → `2. API key` → `3. Choose model`) with an unmistakable active summary strip.
  - Lock PIN automatically when Settings closes or app moves to background (`AppState`).
  - Document clearly in `docs/MOBILE.md`:
    - Why USB UVC requires Prebuild / Dev Client (not Expo Go)
    - Platform hardware matrix (iPadOS 17+ native `.external`, Android `UsbManager` UVC, iPhone built-in + import)
    - How to install dependencies (`pnpm install`), run iOS (`npx expo run:ios`), and run Android once SDK is installed (`npx expo run:android`).

- [ ] **Step 4: Run full desktop + mobile test/typecheck/build verification**
  - Run: `./node_modules/.bin/tsc --noEmit -p tsconfig.node.json && ./node_modules/.bin/tsc --noEmit -p tsconfig.web.json && ./node_modules/.bin/vitest run && ./node_modules/.bin/electron-vite build`
  - Expected: exit 0; all desktop + core + mobile tests pass (100% green).

- [ ] **Step 5: Commit**
  - `git add apps/mobile docs/MOBILE.md tests/mobile/settings-logic.test.ts`
  - `git commit -m "feat(mobile): add 3-tab Settings, PIN lock, bottom-tab shell, and mobile docs"`

---

## Self-Review Check

- **Spec coverage:** Every requirement in `docs/superpowers/specs/2026-12-25-max-scope-mobile-design.md` maps to Tasks 1–7 (shared core, Expo scaffold, local storage + SecureStore + PIN, native iPadOS/Android UVC + viewport math, Live Scope, Field Notebook + Guess-First + Quests, 3-tab Settings + curated Recommended models + PIN gate + docs).
- **Type consistency:** `MobileStorageProvider`, `MobileConfigStore`, `CameraSourceManager`, `FileSystemAdapter`, `SecureStoreAdapter`, `CryptoAdapter`, and `buildSpecimenShareText` match identically across Interfaces blocks.
- **Review Focus:** All 5 edge cases are explicitly pinned by tests in Tasks 1, 3, 4, 5, and 6.
