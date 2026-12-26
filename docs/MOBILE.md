# Max-Scope Mobile Guide

Max-Scope Mobile (`apps/mobile`) is the React Native + Expo SDK 52 app for iOS (iPhone + iPad) and Android. It shares pure, Hermes-safe domain logic, AI providers, prompts, curated model catalog, and starter quests with the Electron desktop app via [`packages/core`](../packages/core/src/index.ts) (`@max-scope/core`).

- **App Identifier:** `com.redbricksoftware.maxscope`
- **Display Name:** `Max-Scope`
- **Architecture:** 100% local-first offline capture and storage (`expo-file-system`), Keychain/Keystore API key encryption (`expo-secure-store`), salted 4-digit Parent/Teacher PIN lock, and a 4-tab touch UI (`Live Scope`, `Notebook`, `Quests`, `Settings`).
- **Stubbed Future Services:** `CloudStorageStub` and `HostedAIStub` remain disabled placeholders inside `@max-scope/core`.

---

## Why USB UVC Microscopes Require Expo Prebuild / Dev Client (Not Expo Go)

**Expo Go cannot load custom native modules.** Max-Scope Mobile discovers and talks to USB UVC microscopes through the local native Expo module at [`apps/mobile/modules/usb-microscope`](../apps/mobile/modules/usb-microscope/index.ts):

- **iPadOS:** [`UsbMicroscopeModule.swift`](../apps/mobile/modules/usb-microscope/ios/UsbMicroscopeModule.swift) uses `AVFoundation` (`AVCaptureDevice.DiscoverySession` with `.external`) plus connect/disconnect notifications.
- **Android:** [`UsbMicroscopeModule.kt`](../apps/mobile/modules/usb-microscope/android/src/main/java/com/redbricksoftware/maxscope/usbmicroscope/UsbMicroscopeModule.kt) uses `UsbManager` to filter USB Video Class (`0x0E` / `USB_CLASS_VIDEO`) devices, manage runtime USB permission prompts via `BroadcastReceiver`, and emit attach/detach events.

Because those bindings require compiled native Swift/Kotlin code, manifest USB host features, and custom runtime permissions, you must build an **Expo Dev Client / Prebuild** binary (`npx expo run:ios` or `npx expo run:android`). In Expo Go, web, or environments without native linking, `UsbMicroscopeNative` safely falls back to no-ops and the app continues to work with built-in cameras and Photo Library Import.

> **Prebuild Wiring Note:** The Swift and Kotlin native module sources, `expo-module.config.json`, `ios/UsbMicroscope.podspec`, and `android/build.gradle` are wired for Expo Prebuild autolinking (`npx expo prebuild`, `npx expo run:ios`, `npx expo run:android`). Live native USB UVC video frame streaming (`AVCaptureVideoPreviewLayer` / Android UVC stream view) remains the hardware-streaming follow-up; while a `usb-uvc` device is selected, `LiveScopeScreen` displays an honest fallback notice pill over the built-in camera preview.

---

## Platform Hardware Matrix

| Platform | USB UVC Microscope Support | Built-In Camera | Photo Library Import | Notes |
| --- | --- | --- | --- | --- |
| **iPadOS 17+** | Native via `AVCaptureDevice.DeviceType.external` | Yes | Yes | Plug in via USB-C or adapter; prompts for camera permission and supports hot-plug connect/disconnect events. |
| **iPadOS < 17** | Not supported | Yes | Yes | Shows guidance to use built-in camera (or clip-on lens), import photos, or update to iPadOS 17+. |
| **Android (USB Host / OTG)** | Native discovery via `UsbManager` (UVC class `0x0E`) | Yes | Yes | Requires `android.hardware.usb.host` / OTG support; prompts for per-device USB permission. Devices without USB host fall back gracefully. |
| **iPhone** | Not supported by Apple platform restrictions | Yes (including clip-on lenses) | Yes | Apple restricts raw USB UVC access on iPhone. Max-Scope explains this cleanly and defaults to built-in camera or Photo Library Import. |

---

## Local Development Commands

### Install Dependencies

From the repository root:

```bash
pnpm install
```

### Run Mobile Dev Builds

From `apps/mobile`:

```bash
# iOS (requires Xcode on macOS)
npx expo run:ios

# Android (requires Android Studio / Android SDK + JDK installed)
npx expo run:android

# Start Metro bundler for an already-built Dev Client
npx expo start --dev-client
```

### Desktop, Core & Mobile Logic Verification

From the repository root (note: desktop verification commands can run directly without invoking pnpm's store check):

```bash
./node_modules/.bin/tsc --noEmit -p tsconfig.node.json
./node_modules/.bin/tsc --noEmit -p tsconfig.web.json
./node_modules/.bin/vitest run
./node_modules/.bin/electron-vite build
```

Mobile pure-logic tests under `tests/mobile/` run inside the same Vitest suite with zero native or `node:*` imports required in logic modules.

---

## Security, Privacy & Code Signing Notes

- **API Keys (BYOK):** Encrypted in iOS Keychain / Android Keystore via `expo-secure-store`. Keys are never written to `config.json` in plaintext and never logged. `config.json` stores only `{ configured: true, last4 }`.
- **Parent/Teacher 4-Digit PIN:** Hashed with a random 16-byte salt and SHA-256 (`expo-crypto`). The `Settings` tab fails closed when `pinEnabled` is true and automatically re-locks whenever you leave `Settings` or when `AppState` leaves `'active'`.
- **Forgot PIN Reset:** `resetPinAndClearKeys()` atomically wipes the PIN and all stored API keys from SecureStore and `config.json`, leaving photos, videos, notes, and Science Quests untouched on disk.
- **Guess-First Spoiler Guard:** Unrevealed `aiAnalysis` titles, identifications, and summaries stay hidden in Notebook search, gallery cards, share captions, and exported workspace summaries.
- **Signing & Distribution:**
  - **iOS:** Use bundle ID `com.redbricksoftware.maxscope` with your Apple Developer Team in Xcode or EAS Build (`eas.json`). Keep provisioning profiles, `.p12` certificates, and App Store Connect keys out of git.
  - **Android:** Use package `com.redbricksoftware.maxscope`. Store upload keystores and passwords in CI secrets or local untracked config — never commit keystores to the repository.
  - **Desktop Unchanged:** Root Electron signing, `electron-builder.yml`, `scripts/release-mac.sh`, and `.github/workflows/release.yml` remain completely independent of `apps/mobile`.
