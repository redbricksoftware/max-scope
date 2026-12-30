# Max-Scope Top-10 Global Languages (i18n) Design

**Date:** 2026-12-27  
**Status:** Approved (Option A)

## Intent & Why

Make Max-Scope genuinely usable for kids (ages 6+) and teachers worldwide in their own language — across the desktop Electron/React app (`src/`), the mobile React Native / Expo / Web app (`apps/mobile/`), the shared core (`packages/core/`), and the optional hosted backend (`services/shared-dto/` & `services/svc/`).

## Supported Languages (Option A — Top 10 by Total Speakers)

| Code | Language | Native Name | Direction |
| --- | --- | --- | --- |
| `en` | English | English | `ltr` |
| `zh` | Chinese (Simplified) | 中文 | `ltr` |
| `hi` | Hindi | हिन्दी | `ltr` |
| `es` | Spanish | Español | `ltr` |
| `ar` | Arabic | العربية | `rtl` |
| `fr` | French | Français | `ltr` |
| `bn` | Bengali | বাংলা | `ltr` |
| `pt` | Portuguese | Português | `ltr` |
| `ru` | Russian | Русский | `ltr` |
| `ur` | Urdu | اردو | `rtl` |

## Goals

- Translate every screen, tab, button, dialog, empty state, error message, accessibility label, date/number format, and mobile OS permission prompt across desktop, mobile, and web targets.
- Translate all built-in starter quest packs (4 local packs / 16 steps in `@max-scope/core`, and 12 catalog packs / 48 steps in `@max-scope/shared-dto`).
- Instruct both local BYOK AI providers (Anthropic, Gemini, OpenAI) and the hosted AI backend to generate Discovery Cards, guess feedback, follow-up chat answers, quest verification feedback, and generated quests in the active language while preserving age-band guidance (`6-9`, `10-13`, `14+`) and keeping JSON keys / `confidence` enum values in English.
- Support right-to-left (RTL) layout mirroring for Arabic (`ar`) and Urdu (`ur`) without flipping physical camera viewport transforms, pan/zoom math, or crosshair coordinates.
- Auto-detect the device/OS language on first launch (falling back to English if unsupported) and provide a Language selector in Settings on both desktop and mobile that switches immediately and persists across restarts.

## Non-Goals

- Machine-translating previously saved user specimens, notes, chat histories, or teacher-authored custom quests (they remain in the language they were originally written in).
- Adding external i18n or native Expo localization dependencies (keep `@max-scope/core` zero-dependency and Hermes-compatible).
- Introducing a separate marketing website (none exists in this repository).

## Constraints

- **Hermes compatibility:** `packages/core/src/` must contain zero `node:*`, `process.env`, or `Buffer` references.
- **Services isolation:** `services/` remains excluded from the root `pnpm-workspace.yaml` and does not import from `@max-scope/core`.
- **Coverage thresholds:** `vitest.config.ts` thresholds (statements ≥ 90%, lines ≥ 90%, functions ≥ 90%, branches ≥ 85%) must continue to pass.
- **Deterministic defaults:** Store constructors, `getSpecimenDisplayTitle`, and `useI18n()` default to `'en'` when no locale is explicitly supplied; runtime entrypoints pass OS/device detection.
- **Placeholder parity:** Every locale dictionary must define the exact same keys and `{placeholder}` tokens as `en.ts`.
- **Brand/technical tokens preserved:** `Max-Scope`, `Anthropic`, `Claude`, `Google`, `Gemini`, `OpenAI`, `GPT`, `USB`, `UVC`, `API`, `PIN`, `JPEG`, `MP4`, `WebM`, and key prefixes (`sk-ant-...`, `AIza...`, `sk-...`) stay intact.

## Approaches Considered

1. **Option A — Top 10 by total speakers (Selected):** English, Simplified Chinese, Hindi, Spanish, Arabic, French, Bengali, Portuguese, Russian, and Urdu. Covers the largest global speaker base and includes full RTL mirroring for Arabic and Urdu.
2. **Option B — Top 10 LTR languages (Rejected):** Swapping Arabic and Urdu for Indonesian/Japanese/German avoids RTL layout work but omits Arabic (~330M+ speakers).

### Engine Architecture

- Zero-dependency, strictly typed TypeScript dictionary engine in `packages/core/src/i18n/` (`types.ts`, `locale-utils.ts`, `translate.ts`, `starter-quests-i18n.ts`, and `locales/*.ts`) typed against `TranslationDictionary = Record<keyof typeof en, string>`.
- Desktop RTL applies `dir` and `lang` on `document.documentElement` and uses Tailwind logical utilities (`ms-`/`me-`/`ps-`/`pe-`/`start-`/`end-`/`text-start`/`text-end`).
- Mobile RTL applies reactive Yoga `direction: isRTL ? 'rtl' : 'ltr'` on root/modal containers (and syncs `document.documentElement` on web), keeping camera preview and crosshair overlays physical (`direction: 'ltr'`).
- Hosted backend mirrors `SupportedLocaleENUM` and v2 starter quest translations in `services/shared-dto/src/i18n/`, accepts `?locale=` on quest endpoints, and scopes `HostedAiService.identifySpecimen` dedup cache keys by resolved locale.

## Left to Implementation

- Exact translation key names and dictionary organization.
- Exact UI layout details for the Language tab/section in desktop `SettingsModal` and mobile `SettingsScreen` matching existing lab-theme styling.
