# Max-Scope Mobile Design

**Status:** Approved  
**Date:** 2026-12-25  
**Targets:** iOS (iPhone + iPad) and Android via a single React Native (Expo + TypeScript) app

## Intent & Why

Bring the full **Max-Scope** kids (ages 6–16) and teachers science microscope experience to the tablets and phones classrooms and families already carry, while sharing the desktop app's core AI, prompt, model catalog, and quest logic from a single source of truth.

## Goals

- Full feature parity with desktop Max-Scope v0.2.0:
  - **Live Scope:** camera switcher, pinch-to-zoom & drag-to-pan, tap-to-set crosshair center, photo & video capture, offline-first operation.
  - **Field Notebook:** local specimen gallery, search & filters, detail modal, spoiler-safe Guess-First mode, follow-up AI Q&A, share/export sheet, delete.
  - **Discovery Quests:** 4 built-in starter quests + custom quests + AI photo verification + progress badges.
  - **Settings (3 tabs):** 3-step AI Provider setup (`1. Pick a provider` → `2. API key` → `3. Choose model`) with curated top-6 models per provider and `★ Recommended for Microscope` tags (`claude-opus-5-6`, `claude-sonnet-5-6`, `gemini-3.8-flash`, `gemini-pro-latest`), Local Storage info & export, and 4-digit Parent/Teacher PIN lock.
- Capture sources unified behind one camera switcher:
  - Built-in device camera (macro / clip-on lens) + photo library import on every iPhone, iPad, and Android device.
  - Native **iPadOS 17+ USB-C UVC** discovery (`AVCaptureDevice.DeviceType.external`).
  - Native **Android USB-C OTG UVC** discovery & permission (`UsbManager` + UVC class `0x0E`).
  - Clear, friendly guidance on **iPhone** explaining Apple's restriction against raw USB UVC cameras while keeping built-in camera and photo import one tap away.
- 100% local-first privacy: API keys encrypted in iOS Keychain / Android Keystore (`expo-secure-store`), media & JSON index stored in app documents (`expo-file-system`), cloud storage & hosted AI remain stubbed seams.

## Non-Goals

- Hosted cloud backend, user accounts, or managed AI billing.
- Automated App Store / Play Store submission pipelines in v1.
- Supporting USB UVC microscopes inside Expo Go (USB UVC requires Expo Prebuild / custom dev client).

## Anti-Goals

- Breaking or relocating the existing Electron desktop app, signing scripts, CI workflows, eval runner, or 189 passing tests.
- Storing plaintext API keys or leaking secrets in errors/logs.
- Showing raw 30–50+ model dropdown walls or spoiling unrevealed Guess-First specimen names in search, lists, or share captions.

## Constraints

- **Desktop compatibility:** existing root-level Electron build, `release-mac.sh`, `.github/workflows/release.yml`, `scripts/eval/`, and all 15 desktop test files must continue passing with zero regressions.
- **Hermes runtime safety:** `@max-scope/core` must contain zero `node:*` imports and use `AbortController` + `setTimeout` instead of `AbortSignal.timeout`.
- **Identity & branding:** bundle/application ID `com.redbricksoftware.maxscope`, display name `Max-Scope`, reuse `build/icon.png` (Option 4 minimal geometric discovery icon).
- **Model curation:** `MAX_CURATED_MODELS_PER_PROVIDER = 6`, `DEFAULT_MODELS` = `claude-opus-5-6` / `gemini-3.8-flash` / `gpt-6.3-astra`.
- **Security:** 4-digit PIN hashed with random salt; `resetPinAndClearKeys` wipes PIN and all stored API keys atomically; `disablePin` and `setPin` serialized.
- **Local tooling note:** Xcode and CocoaPods are installed locally; Android SDK is not yet installed, so Android native builds run once Android Studio/SDK or EAS Build is configured.

## Approaches Considered

1. **Root Desktop + Shared `packages/core` + `apps/mobile` (Selected)**
   - Keeps the existing Electron desktop app, signing scripts, CI workflows, and eval runner at repo root untouched.
   - Extracts pure TypeScript domain, prompts, model catalog, parser, quests, stubs, and `fetch`-based AI providers into `packages/core` (`@max-scope/core`), consumed by both desktop (via Vite/Vitest/tsconfig aliases) and mobile (via Expo/Metro).
   - *Trade-off:* asymmetric folder layout compared to `apps/desktop` + `apps/mobile`, in exchange for minimal diff and zero risk to signed desktop releases.
2. **Full Monorepo Move (`apps/desktop` + `apps/mobile` + `packages/core`)**
   - Cleaner symmetry long-term, but requires rewriting paths across `electron-builder.yml`, `release-mac.sh`, `.github/workflows/release.yml`, `scripts/eval/`, and 15 test files right after shipping v0.2.0.
3. **Separate Mobile Repository**
   - Zero desktop churn, but duplicates prompts, curated model catalog, AI providers, parser, and starter quests — guaranteed drift.

## Architecture & Decisions

- **Workspace:** `pnpm-workspace.yaml` updated with `packages: ['packages/*', 'apps/*']` while keeping root `allowBuilds`.
- **Shared Core (`packages/core`):** zero-Node, Hermes-safe TypeScript package re-exporting types, errors, provider interfaces, cloud/hosted stubs, starter quests, curated model catalog, prompts, response parser, error mapping (using `AbortController` + `setTimeout`), and the 3 `fetch` AI providers (`AnthropicAIProvider`, `GeminiAIProvider`, `OpenAIAIProvider`). Desktop `src/shared/*` and `src/main/ai/*` re-export cleanly from `@max-scope/core` so zero import churn is needed across existing desktop files.
- **Mobile App (`apps/mobile`):** Expo SDK 52 + React Native 0.76 + TypeScript with Prebuild / custom dev client, state-driven 4-tab bottom navigation (`Live Scope`, `Notebook`, `Quests`, `Settings`), light science-lab palette matching desktop (`#F8FAFC` background, `#0D9488` teal, `#0F172A` slate).
- **Local Persistence & Security:**
  - `MobileStorageProvider` implements `StorageProvider` over an injected file-system adapter (`expo-file-system` in app, in-memory fake in Vitest), backing up corrupted `max-scope-data.json` to `.corrupt.bak` and updating the index before unlinking media on delete.
  - `MobileConfigStore` implements key encryption via `expo-secure-store` (Keychain/Keystore), salted PIN hashing via injectable crypto adapter (`expo-crypto` SHA-256 in app), and mutex-serialized PIN mutations.
- **Camera & USB UVC Module (`apps/mobile/modules/usb-microscope`):**
  - Local Expo native module with Swift (`AVCaptureDevice.DiscoverySession` for `.external` on iPadOS 17+, returning `usbSupported: false` on iPhone) and Kotlin (`UsbManager` UVC interface class `0x0E` enumeration + permission request + attach/detach events on Android).
  - Pure `viewport-math` and `CameraSourceManager` handle zoom/pan/crosshair clamping, preferred camera persistence, source switching teardown, and graceful iPhone guidance.
- **Test Strategy:** All business logic, core parity, storage, config/PIN security, camera state transitions, viewport math, and UI state helpers are tested deterministically in Vitest with zero device required; Expo TypeScript (`tsc --noEmit`) and Prebuild config checks verify mobile wiring.

## Left to the Builder

- Exact Expo patch versions compatible with SDK 52 and React Native 0.76.
- Android libuvc native frame renderer integration details beyond `UsbManager` discovery/permission hooks (abstracted cleanly behind `CameraSourceManager` so swapping the preview surface never touches UI state).
- Fine visual spacing/typography adjustments for phone vs. iPad split layouts.
