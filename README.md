# Max-Scope

A friendly desktop USB microscope app for kids (ages 6–16) and teachers on **macOS** and **Windows**, built with Electron, React, TypeScript, Vite (`electron-vite`), and Tailwind CSS.

Max-Scope runs **100% locally** with no accounts or cloud backend required. Optionally connect your own API key (BYOK) for **Anthropic (Claude)**, **Google (Gemini)**, or **OpenAI** to turn microscope snapshots into age-appropriate science discoveries, interactive Q&A, and quest verification.

## Features

- **Live Scope**: Auto-detects hot-plugged USB UVC cameras with persisted camera and resolution selection. Includes zoom (`100%–500%`), drag-to-pan, toggleable crosshair reticle, **Set Center / Reset Center** zoom anchoring, full-resolution JPEG photo capture, and video-only recording (no microphone permissions required).
- **BYOK AI Discovery (Optional — works 100% offline)**: Bring your own API key for Anthropic (Claude), Google (Gemini), or OpenAI, with live model listing and custom model overrides (defaults: `claude-sonnet-4-20250514`, `gemini-2.5-flash`, `gpt-4o-mini`). Generates structured Discovery Cards (*What is it?*, *Cool Facts*, *Look Closer*) and supports persistent follow-up chat. When zoomed in, the visible viewport crop is sent to AI while the full uncropped frame is saved locally.
- **Age / Depth Adaptation**: Global switcher for **Explorer (`6–9`)**, **Investigator (`10–13`)**, and **Scientist (`14+`)** modes that tailors AI vocabulary, explanations, and follow-up answers.
- **Guess First (Teacher Mode)**: Optional toggle where students submit a hypothesis before revealing the AI analysis. Incorrect or partial guesses stay hidden as `"Mystery Specimen"` until revealed.
- **Field Notebook**: Every photo and video is saved to a local workspace folder as a specimen record with editable titles, notes, thumbnails, AI Discovery Cards, follow-up chat history, search/filtering, and quest links.
- **Science Quests**: 4 built-in scavenger hunt packs (**Kitchen Lab**, **Backyard & Plants**, **Everyday Materials**, and **Print & Craft**) with AI verification or offline manual completion, plus a custom quest creator for teachers.
- **Classroom Safety & Privacy**: Optional 4-digit Parent/Teacher PIN lock protecting Settings and workspace switching (with forgot-PIN recovery that clears stored keys). API keys are encrypted via Electron `safeStorage` and never exposed to the renderer process (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).

## Getting Started

### Prerequisites

- [Node.js](https://nodejs.org/) **22+**
- [pnpm](https://pnpm.io/) **11+**

### Install & Run

```bash
pnpm install
pnpm dev
```

> **Note:** In development (`pnpm dev`), macOS displays `Electron` in the top-left menu bar because it runs inside the generic Electron binary. Packaged builds display **Max-Scope** and the custom icon everywhere.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start the Electron + Vite app in development mode |
| `pnpm build` | Build main, preload, and renderer bundles into `out/` |
| `pnpm typecheck` | Run TypeScript checks for both Node (`tsconfig.node.json`) and web (`tsconfig.web.json`) |
| `pnpm test` | Run the Vitest test suite once |
| `pnpm run package:mac:unsigned` | Build an unsigned macOS `.dmg` locally |
| `pnpm run package:win:unsigned` | Build an unsigned Windows NSIS installer locally |
| `pnpm run release:mac` | Build, sign, notarize, and verify the macOS `.dmg` (see [docs/SIGNING.md](docs/SIGNING.md)) |
| `pnpm run icons:build` | Regenerate `build/icon.icns` and `build/icon.ico` from `build/icon.png` |

## Architecture & Local Storage

```text
src/
  main/       Electron main process, IPC handlers, safeStorage config store,
              local workspace storage, maxscope-media:// protocol, and AI providers
  preload/    Strictly typed contextBridge API (window.maxScope)
  renderer/   React UI (Live Scope, Field Notebook, Science Quests, Settings)
  shared/     Shared types, starter quests, errors, and provider interfaces/stubs
```

### Data Layout

- **App-global config** (`<userData>/config.json`): active workspace path, age level, active AI provider, per-provider model overrides, OS-encrypted API keys, and optional salted `scrypt` PIN hash.
- **Per-workspace folder** (defaults to `<Documents>/Max-Scope`):
  - `media/` — raw photos (`.jpg`), videos (`.webm` / `.mp4`), and video thumbnails (`_thumb.jpg`), served safely to the renderer via `maxscope-media://`.
  - `max-scope-data.json` — schema-versioned index written atomically (temp file + rename) containing specimen metadata, AI analyses, chat history, custom quests, and quest progress.

### Cloud-Ready Provider Seams

Storage and AI sit behind interfaces in `src/shared/providers/`:

- `StorageProvider` — implemented by `LocalStorageProvider`, with `CloudStorageProvider` stubbed for future cloud sync.
- `AIProvider` — implemented by `AnthropicAIProvider`, `GeminiAIProvider`, and `OpenAIAIProvider`, with `HostedAIProvider` stubbed for future hosted AI.

## Packaging & Code Signing

See [docs/SIGNING.md](docs/SIGNING.md) for macOS notarization and Windows Azure Artifact Signing setup, as well as manual verification commands. Automated builds run via [.github/workflows/release.yml](.github/workflows/release.yml) on `v*` tags and manual workflow dispatches.

## License

MIT © RedBrick Software, Inc.
