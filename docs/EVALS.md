# Running Microscope Slide Evals (Headless Runner)

Max-Scope includes a zero-dependency headless eval CLI in [scripts/eval/](file:///Users/brycedeneen/dev/max-scope/scripts/eval/cli.mjs) that syncs your labeled microscope slides from `~/Documents/Max-Scope/max-scope-data.json` into `@redbricksoftware/eval-svc`, runs candidate vision models using Max-Scope's exact production prompts, and prints a leaderboard summary table.

## Prerequisites

- A running `eval-svc` instance (default: `http://localhost:3002`, override via `--url` or `EVAL_SVC_URL`) with provider API keys configured in its settings.
- If auth is enabled, pass `--token` or set `EVAL_INTERNAL_TOKEN` / `EVAL_SVC_TOKEN`.
- Labeled microscope photos inside `~/Documents/Max-Scope` (or override with `--workspace` / `MAX_SCOPE_WORKSPACE`).

## Quick Start

### 1. Discover available models

```bash
pnpm run eval:models
```

### 2. Preview what will be synced (dry run)

```bash
pnpm run eval:sync -- --dry-run --models GEMINI:gemini-2.5-flash,ANTHROPIC:claude-sonnet-4-20250514
```

Add `--blind-only` to skip slides that already have a saved `aiAnalysis` from earlier in-app testing.

### 3. Sync slides and run the eval suite

```bash
pnpm run eval:run -- --models GEMINI:gemini-2.5-flash,GEMINI:gemini-pro-latest,ANTHROPIC:claude-sonnet-4-20250514,OPENAI:gpt-4o-mini
```

Useful options:

- `--age-level 6-9|10-13|14+` — match one of Max-Scope's exact prompt bands (default: `10-13`).
- `--judge ANTHROPIC:claude-sonnet-4-20250514` — override the judge model per test case.
- `--enforcement none|prompt|native` — control JSON output enforcement (default: `none`).
- `--no-sync` — re-run existing enabled test cases for `--tag` without re-uploading photos.
- `--filter "Fish Gill"` / `--limit 5` — run a quick subset.
- `--concurrency 3` — bound concurrent slide runs.

### 4. Re-check the latest leaderboard anytime

```bash
pnpm run eval:summary
```

### 5. Headless CI Gating

```bash
pnpm run eval:run -- \
  --models GEMINI:gemini-2.5-flash,ANTHROPIC:claude-sonnet-4-20250514 \
  --fail-under 80 \
  --out eval-report.json
```

Exits with code `2` if any model's pass rate falls below `--fail-under` (vs. `1` on runtime/config errors), and writes the full JSON report (summary, runs, failures, gate status) to `--out`.

## How It Matches Production Max-Scope

- `scripts/eval/prompts.mjs` mirrors `src/main/ai/prompts.ts` byte-for-byte (enforced by [eval-runner.test.ts](file:///Users/brycedeneen/dev/max-scope/tests/eval/eval-runner.test.ts)).
- Images are uploaded to `POST /attachments` (deduplicated by SHA-256 on `eval-svc`).
- Test cases use `evalType: "JSON_REQUIRED_CLOSE"` with Max-Scope's 6-field JSON schema (`title`, `identification`, `confidence`, `summary`, `coolFacts`, `lookCloser`) and an LLM-judge rubric focused on scientific identification accuracy (accepting common/scientific synonyms and minor slide-label spelling variants).

## Promoting This to a Generic `@redbricksoftware/eval-svc-sdk` Runner

The modules under `scripts/eval/` intentionally separate generic orchestration from Max-Scope specifics:

- **Generic (ready to extract):** [client.mjs](file:///Users/brycedeneen/dev/max-scope/scripts/eval/client.mjs) (HTTP client, pagination, polling), `syncSlides` / `runSuite` / `formatSummaryTable` / `checkPassThreshold` in [runner.mjs](file:///Users/brycedeneen/dev/max-scope/scripts/eval/runner.mjs), and CLI flag/report handling in [cli.mjs](file:///Users/brycedeneen/dev/max-scope/scripts/eval/cli.mjs).
- **App-specific (stays in Max-Scope):** [dataset.mjs](file:///Users/brycedeneen/dev/max-scope/scripts/eval/dataset.mjs) (`max-scope-data.json` loader) and [prompts.mjs](file:///Users/brycedeneen/dev/max-scope/scripts/eval/prompts.mjs).

If this workflow proves useful, extracting the generic pieces into `eval-svc-sdk` (e.g., an `eval-svc-runner` bin reading a generic JSON/JSONL manifest) would let any repo reuse the same headless sync, run, leaderboard, and CI threshold gate.
