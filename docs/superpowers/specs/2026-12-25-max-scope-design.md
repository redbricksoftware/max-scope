# Max-Scope — Design Document

**Date:** 2026-12-25
**Status:** Approved
**Platforms:** macOS & Windows (Desktop)

---

## 1. Intent & Why

Max-Scope is a friendly desktop microscope application for **kids ages 6–16 and teachers** using USB microscopes. It serves two core purposes:

1. **Spark curiosity and help kids see through science** — provide a clean, welcoming microscope experience without the dense industrial/metrology clutter of lab tools like G-Scope.
2. **AI-powered discovery (BYOK)** — let users supply their own API key for **Anthropic (Claude)**, **Google (Gemini)**, or **OpenAI** to send microscope snapshots to AI for specimen identification, age-appropriate explanations, interactive follow-up Q&A, and quest verification.

Everything in v1 runs **100% locally** on the user's computer (no accounts, no cloud server). Storage and AI live behind clean TypeScript provider interfaces with stubbed cloud implementations so a future paid offering (cloud storage and/or hosted AI) can plug in later without rewriting the app.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Simple USB microscope workflow**: pick any connected USB camera, refresh/auto-detect hot-plugged cameras, choose resolution, view a smooth live feed.
- **Framing & Centering**: zoom (`+`, `-`, `100%`, `Fit`), drag-to-pan when zoomed, toggleable crosshair/reticle overlay, and **Set Center** (click anywhere on the live feed to place the crosshair center and anchor zoom to that point, plus one-click Reset Center).
- **Local Capture**: take full-resolution photos and record videos directly into a user-chosen local folder.
- **BYOK AI Discovery**: support Anthropic (Claude), Google (Gemini), and OpenAI with OS-encrypted local key storage, sensible default vision models, and user-editable model overrides.
- **Age/Depth Adaptation**: global switcher (`Explorer 6–9`, `Investigator 10–13`, `Scientist 14+`) that adjusts AI explanations, vocabulary, and follow-up responses.
- **Field Notebook**: every photo and video becomes a specimen entry storing its AI discovery card, follow-up chat history, editable title, kid/teacher notes, and quest links.
- **"Guess First" / Teacher Mode**: optional toggle where students enter a hypothesis before the AI gives encouraging feedback/hints or reveals the answer.
- **Science Quests**: 4 built-in themed scavenger hunt packs with checklists and badges, AI photo verification against the active quest step (plus manual check-off when offline), and a custom quest creator for teachers.
- **Classroom Safety**: optional 4-digit Parent/Teacher PIN to lock Settings (protecting API keys and configuration from accidental edits by kids).
- **Cloud-Ready Seams**: `StorageProvider` and `AIProvider` interfaces with working local implementations and clearly stubbed cloud implementations.

### Non-Goals (Out of Scope for v1)
- Industrial/lab metrology features from G-Scope: micron/mm calibration, EDOF capture, focus stacking, panorama stitching, lab report generation, Wi-Fi camera discovery, and time-lapse capture.
- User accounts, login, billing, cloud sync, or a live backend server.
- Browser/Chromebook/mobile deployment (v1 targets macOS & Windows desktop).
- Native OS camera hardware tuning (e.g., DirectShow/AVFoundation exposure/gain sliders beyond standard Chromium `MediaTrackConstraints`).

### Anti-Goals
- Feeling like a dense industrial engineering tool OR feeling too babyish for 14–16 year olds and teachers.
- Breaking or blocking microscope viewing, photo/video capture, Field Notebook, or manual Quests when no API key is configured (must work 100% offline).
- Exposing API keys to the renderer process, plaintext files, or logs.
- Losing media files or notebook data when restarting or switching workspace folders.

---

## 3. Approaches Considered

We evaluated three desktop architectures for macOS & Windows:

1. **Electron + React + TypeScript (+ Vite)** — **Selected**
   - *How it works*: React/TypeScript UI inside Electron, packaged for macOS (`.dmg`) and Windows (`NSIS` installer). Chromium's `getUserMedia` and `MediaRecorder` handle USB UVC cameras identically across macOS and Windows. The Node.js main process handles local folder I/O, OS keychain encryption (`safeStorage`), and direct HTTPS calls to Anthropic, Gemini, and OpenAI (avoiding browser CORS limits).
   - *Trade-offs*: Larger installer (~100–150 MB) and higher idle memory than native/Tauri, but zero extra compilers needed (Node/pnpm already installed), identical cross-OS camera behavior, and fastest path to a joyful UI.
2. **Tauri v2 (Rust) + React + TypeScript** — *Rejected*
   - *Trade-offs*: Much smaller binary (~15 MB), but Rust isn't installed on the dev machine and macOS `WKWebView` vs. Windows `WebView2` have divergent USB camera permission and `MediaRecorder` codec quirks.
3. **Python (PySide6 / Qt + OpenCV)** — *Rejected*
   - *Trade-offs*: Strong for future CV pipelines, but noticeably slower and stiffer for building a lively kid/teacher UI (markdown AI cards, chat, quest badges), and OpenCV lacks friendly cross-OS camera names without extra native glue.

---

## 4. User Experience & Screen Architecture

### Visual Direction *(Design call)*
- Clean, bright "modern discovery lab" chrome (light neutral surfaces, crisp readable typography, playful teal/indigo/amber accents) paired with a dark charcoal viewport around the live feed so specimens pop.
- Minimum desktop window size: `1024×680` (default `1280×800`).

### Top Navigation Bar
- **Left**: Max-Scope logo + three view tabs: **Live Scope**, **Field Notebook**, **Science Quests**.
- **Right**:
  - **Age/Depth Switcher** (`Explorer 6–9` | `Investigator 10–13` | `Scientist 14+`) — persisted in app settings.
  - **Folder Badge** showing active workspace folder name (clicking opens folder picker; prompts for Parent/Teacher PIN if the PIN lock is enabled *(Design call)*).
  - **Settings** button (shows lock indicator if Parent/Teacher PIN is enabled).

### View 1: Live Scope
- **Camera Control Strip**:
  - Camera dropdown (lists `videoinput` devices; auto-updates on USB plug/unplug) + manual Refresh button.
  - Resolution dropdown (`1920×1080`, `1280×720`, `640×480`, plus active actual resolution readout if the camera negotiates a closest match).
  - `Guess First` toggle switch.
- **Left Slim Viewport Toolbar**:
  - `+` Zoom in (100% to 500%, 25% steps; also supports mouse-wheel zoom on viewport).
  - Current zoom readout (e.g., `100%`).
  - `-` Zoom out.
  - `Fit` Reset zoom to 100% and clear pan offset.
  - `⊕` Toggle crosshair/reticle overlay.
  - `◎` **Set Center** mode toggle: when active, clicking anywhere on the live feed sets the normalized center coordinate `(cx, cy)` in `[0..1]`, moves the crosshair there, and anchors zoom transforms around `(cx, cy)`. Shows a quick **Reset Center** action whenever `(cx, cy) !== (0.5, 0.5)`.
  - Drag-to-pan on viewport when zoom > 100% (disabled while in Set Center click mode).
- **Center Live Viewport**:
  - Live `<video>` feed with smooth CSS transform for zoom/pan/center-anchor + crisp SVG crosshair overlay when enabled.
  - Compact **Active Quest Banner** at top of viewport when a quest step is active (e.g., `🎯 Kitchen Lab — Find salt or sugar crystals` + `Clear` button).
  - Red pulsing **Recording** pill with elapsed `MM:SS` timer while recording video.
  - Helpful empty/error overlays: no USB camera detected, camera permission denied (with macOS/Windows guidance), or camera in use by another app.
- **Right Action & Discovery Panel**:
  - **Capture Controls**:
    - **Take Photo**: captures full native-resolution frame from the video stream *(Design call: clean raw frame without crosshair/UI overlay, saved as JPEG @ 92% quality)*, flashes a brief shutter indicator, saves to `<workspace>/media/`, and creates a Field Notebook entry.
    - **Record Video / Stop Recording**: records **video-only** stream *(Design call: no microphone capture to avoid unnecessary mic permissions and classroom audio privacy concerns; v1 saves `.webm` via standard Electron `MediaRecorder`—preferring `video/webm;codecs=vp9` with fallback to `video/webm` or native `video/mp4` if available—avoiding bundled `ffmpeg` in v1)*, saves to `<workspace>/media/`, and creates a Field Notebook entry with thumbnail and duration.
    - **Ask AI**: captures the current live frame, saves it as a new Field Notebook specimen *(Design call: always saves the full uncropped raw frame to `<workspace>/media/` so no resolution is lost and discoveries are never lost; when zoom > 100%, sends the visible zoomed/panned viewport crop—resized to max 1280px JPEG—to the AI so it identifies the exact detail the student centered on)*, and switches the lower panel to **AI Discovery** for that specimen. If no API key is set, displays a friendly prompt with a button to open Settings.
  - **Lower Panel Tabs**:
    - **AI Discovery**:
      - When `Guess First` is enabled and no guess has been submitted yet for the specimen: prompts *"What do you think this is?"* with a text box, **Submit Guess**, and **Skip & Identify**. *(Design call: **Submit Guess** makes a single AI call returning both `guessFeedback` / `guessCorrect` and the full structured discovery card—avoiding a second round-trip and extra tokens. If the guess is incorrect or partial, the card remains hidden behind `revealed: false` and the specimen displays as `"Mystery Specimen"` across Recent Media and Field Notebook until the student clicks **Reveal Answer**; if `guessCorrect` is true, it celebrates and reveals immediately.)*
      - Structured Discovery Card:
        - **What is it?** (title + honest note if blurry/out of focus)
        - **Cool Facts** (2–4 age-tuned bullets)
        - **Look Closer** (1–2 observation prompts encouraging kids to refocus, zoom, or inspect details)
        - If an Active Quest step is set: **Check Quest Step** button asking AI whether the specimen satisfies the active quest goal; on match, marks the step complete, links the specimen, and celebrates!
      - **Follow-up Chat**: message list + input box to ask follow-up questions about the current specimen. All turns save directly to the specimen's Field Notebook record.
    - **Recent Media**: compact filterable thumbnail grid (`All` | `Photos` | `Videos`) of specimens in the active folder. Clicking an item opens it in Field Notebook detail view (with quick `Ask AI` action for photos).

### View 2: Field Notebook
- Search bar (matches title, notes, AI identification/summary, quest tags) + filter pills (`All`, `Photos`, `Videos`, `AI Identified`).
- Responsive card grid showing thumbnail, media type / video duration badge, specimen title (auto-populated from AI identification when untitled; always editable), capture timestamp, and AI / Quest badges.
- **Specimen Detail View**:
  - Large photo preview (with zoom) or HTML5 video player with seeking.
  - Editable **Title** and **Notes / Observations** field (auto-saved with debounce).
  - Saved **AI Discovery Card** + **Follow-up Chat** (for photos: run `Ask AI` if not yet analyzed, re-explain at the currently selected Age/Depth level, or continue chatting).
  - Actions: **Show in Folder** (Finder / Windows Explorer) and **Delete** (with confirmation; deletes media file + thumbnail + index entry).

### View 3: Science Quests
- Progress header showing completed steps, completed packs, and earned discovery badges.
- **Starter Quest Packs** (4 built-in packs, 4–5 safe everyday steps each):
  1. **Kitchen Lab** (e.g., salt/sugar crystals, bread/sponge pores, pepper/spice grains, fruit peel)
  2. **Backyard & Plants** (e.g., leaf veins, flower petal/pollen, bark texture, sand/soil grains)
  3. **Everyday Materials** (e.g., woven fabric threads, paper fibers, coin ridges/engraving, Velcro hooks)
  4. **Print & Craft** (e.g., printed ink dots, pencil graphite on paper, thread/yarn twist, cardboard layers)
- Each quest step shows: prompt, hint, status (incomplete / complete), linked specimen thumbnail if completed, **Start in Live Scope** button (pins step as Active Quest and navigates to Live Scope), and **Mark Complete / Undo** manual toggle *(Design call: ensures quests work 100% offline without an API key)*.
- **Custom Quests (Teachers)**: **+ New Quest** button opens a modal to create/edit/delete custom quests (title, description, badge icon/emoji, ordered step list), persisted locally in the workspace.

### Settings Modal (Optional Parent/Teacher PIN)
- **AI Provider**:
  - Select active provider: `Anthropic (Claude)`, `Google (Gemini)`, `OpenAI`, or disabled `Max-Scope Cloud (Coming Soon)` stub badge.
  - Per-provider API key input (masked; displays `Saved securely` + last 4 chars when set; **Save**, **Test Connection**, **Clear Key**).
  - Per-provider Model Override input with sensible defaults:
    - Anthropic: `claude-sonnet-4-20250514`
    - Google Gemini: `gemini-2.5-flash`
    - OpenAI: `gpt-4o-mini`
- **Storage**:
  - Active local folder path + **Choose Folder** button (defaults on first run to `<OS Documents>/Max-Scope`).
  - Backend status: `Local Folder (Active)` + disabled `Max-Scope Cloud Sync (Coming Soon)` stub badge.
- **Parent / Teacher Lock**:
  - Enable/disable 4-digit PIN. When enabled, opening Settings (or clicking the top-bar Folder Badge to switch workspaces *(Design call)*) prompts for the PIN. `Guess First`, Field Notebook, and Science Quests stay unlocked for smooth classroom use.
  - Forgot-PIN recovery: **Reset PIN & Clear Saved API Keys** (prevents kids from bypassing PIN to view/use saved keys while never permanently locking out a parent/teacher).

---

## 5. Technical Architecture & Cloud-Ready Seams

### Electron Process Security
- `BrowserWindow` configured with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- `preload` exposes a strictly typed `window.maxScope` API via `contextBridge`.
- **Main process owns**: all filesystem access, native OS dialogs, API key encryption (`electron.safeStorage`), PIN hashing (`crypto.scryptSync` with random salt), and all outbound HTTPS requests to AI APIs.
- **API keys never cross back into the renderer**; renderer only receives `{ configured: boolean, last4?: string }`.
- **Local media serving**: custom `maxscope-media://` protocol registered in main process that resolves strictly within `<activeWorkspace>/media/` (rejecting path traversal) and supports HTTP `Range` requests for smooth HTML5 `<video>` playback and seeking.

### Data Separation: Global vs. Workspace
- **App-global config** (`app.getPath('userData')/config.json` + encrypted key blobs): active workspace path, age level, active AI provider, per-provider model names, encrypted API keys, PIN hash/salt.
- **Per-workspace data** (`<workspaceFolder>/`):
  - `media/` — human-readable saved photos (`YYYY-MM-DD_HH-mm-ss_<shortid>.jpg`), videos (`.webm` / `.mp4`), and video poster thumbnails (`_thumb.jpg`) so kids/teachers can also grab raw files directly from Finder/Explorer.
  - `max-scope-data.json` — schema-versioned (`version: 1`) JSON index storing specimen records (metadata, title, notes, AI analysis, chat turns, quest links), custom quests, and quest progress. Written atomically via temp file + rename to prevent corruption.
  - Switching workspace folders smoothly loads that folder's specimens, custom quests, and quest progress without touching global settings/API keys.

### Provider Interfaces (Local + Stubbed Cloud)

#### `StorageProvider` (`src/shared/providers/storage.ts`)
```ts
export interface StorageProvider {
  readonly kind: 'local' | 'cloud';
  getWorkspaceInfo(): Promise<WorkspaceInfo>;
  setWorkspaceFolder(folderPath: string): Promise<WorkspaceInfo>;
  savePhoto(input: SavePhotoInput): Promise<Specimen>;
  saveVideo(input: SaveVideoInput): Promise<Specimen>;
  listSpecimens(filter?: SpecimenFilter): Promise<Specimen[]>;
  getSpecimen(id: string): Promise<Specimen | null>;
  updateSpecimen(id: string, patch: SpecimenPatch): Promise<Specimen>;
  deleteSpecimen(id: string): Promise<void>;
  listQuests(): Promise<QuestWithProgress[]>;
  saveCustomQuest(quest: CustomQuestInput): Promise<Quest>;
  deleteCustomQuest(questId: string): Promise<void>;
  setQuestStepCompletion(input: QuestCompletionInput): Promise<QuestWithProgress>;
}
```
- **`LocalStorageProvider`**: full local implementation using `<workspaceFolder>/media/` and atomic `max-scope-data.json`.
- **`CloudStorageProvider`**: stubbed implementation throwing typed `NotImplementedError('CloudStorageProvider is reserved for a future hosted offering')`.

#### `AIProvider` (`src/shared/providers/ai.ts`)
```ts
export interface AIProvider {
  readonly kind: 'anthropic' | 'gemini' | 'openai' | 'hosted';
  identifySpecimen(req: IdentifyRequest): Promise<IdentifyResponse>;
  followUpChat(req: FollowUpRequest): Promise<FollowUpResponse>;
  verifyQuestStep(req: QuestVerifyRequest): Promise<QuestVerifyResponse>;
  testConnection(): Promise<{ ok: boolean; error?: string }>;
}
```
- **`AnthropicAIProvider`**, **`GeminiAIProvider`**, **`OpenAIAIProvider`**: implemented in main process using Node's built-in `fetch` (zero SDK bloat, easy to unit-test with mocked `fetch`):
  - **Anthropic**: `POST https://api.anthropic.com/v1/messages` with `x-api-key`, `anthropic-version: 2023-06-01`, and `image` base64 content block.
  - **Gemini**: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` with `x-goog-api-key` header and `inlineData`.
  - **OpenAI**: `POST https://api.openai.com/v1/chat/completions` with `Authorization: Bearer` and `image_url` data URI.
- **`HostedAIProvider`**: stubbed implementation throwing typed `NotImplementedError('HostedAIProvider is reserved for a future hosted offering')`.

### AI Prompting, Image Optimization & Resilience
- Before sending to any AI provider, the renderer (or main) resizes/compresses the image copy to max `1280px` longest edge JPEG (~85% quality) to reduce latency and token cost while keeping the full-resolution photo saved locally.
- System prompt instructs the AI to be warm, curious, scientifically accurate, kid-safe, honest when an image is blurry/unclear ("Try turning the focus dial or adding more light!"), and calibrated to the requested age band (`6–9`, `10–13`, `14+`).
- Responses request structured JSON (`{ title, identification, confidence, summary, coolFacts, lookCloser, guessFeedback, guessCorrect }`) with a resilient parser that strips markdown code fences and falls back cleanly to plain-text display if a model returns non-JSON prose.
- Clear user-friendly error messages for invalid API key (401/403), rate limit / quota exceeded (429), network offline, or invalid model name.

### Packaging & OS Permissions
- `electron-builder` configured for macOS (`dmg` / universal or arm64+x64, `NSCameraUsageDescription` in `Info.plist`, and `com.apple.security.device.camera` entitlement *(Design call)*) and Windows (`nsis`). *(Design call: v1 targets unsigned local builds for macOS `.dmg`/dir and Windows `NSIS` installer, with entitlements and `electron-builder` config ready for future code signing & CI.)*
- On macOS, main process checks/requests camera access via `systemPreferences.askForMediaAccess('camera')` when needed so permissions prompt cleanly.

---

## 6. What Is Left to the Builder

- Exact build tooling wrapper (`electron-vite` vs. Vite + TypeScript main/preload build) and renderer state library (React Context or Zustand).
- Exact Tailwind CSS design tokens, color palette hex values, animations, and badge icons/emojis.
- Exact wording of the 4 starter quest packs' steps and hints.
- Unit & integration test setup (Vitest) covering `LocalStorageProvider` atomic read/write/filtering, AI provider request builders and resilient JSON parsing, PIN hashing/verification, and stubbed cloud provider errors.
