#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EvalSvcClient, EvalSvcHttpError } from './client.mjs';
import { DEFAULT_WORKSPACE_DIR, loadLabeledSlides } from './dataset.mjs';
import { readEnvFile } from './env.mjs';
import { VALID_AGE_LEVELS } from './prompts.mjs';
import {
  checkPassThreshold,
  formatSummaryTable,
  normalizeEnforcement,
  parseModelsArg,
  parseSingleModelArg,
  runSuite,
  syncSlides
} from './runner.mjs';

const HELP_TEXT = `Max-Scope Headless Eval Runner (targets @redbricksoftware/eval-svc)

Usage:
  node scripts/eval/cli.mjs <command> [options]

Commands:
  models    List configured providers and available models from eval-svc
  sync      Upload labeled slides as attachments and upsert test cases
  run       Sync slides (unless --no-sync), run evals, and print leaderboard
  summary   Print the latest suite summary table for --tag

Options:
  --url <url>            eval-svc base URL (env: EVAL_SVC_URL, default: http://localhost:3002)
  --token <token>        Bearer token (env: EVAL_INTERNAL_TOKEN or EVAL_SVC_TOKEN)
  --env-file <path>      Load eval env vars from file (env: EVAL_ENV_FILE; auto-loads ./.env.eval)
  --user-id <uuid>       Optional X-Kf-User-Id header (env: EVAL_USER_ID)
  --workspace <dir>      Max-Scope workspace (env: MAX_SCOPE_WORKSPACE, default: ~/Documents/Max-Scope)
  --tag <tag>            Suite tag (default: max-scope)
  --age-level <band>     Age prompt band: 6-9 | 10-13 | 14+ (default: 10-13)
  --models <list>        Comma-separated PROVIDER:modelId list (env: EVAL_MODELS)
  --judge <spec>         Per-case judge override: PROVIDER:modelId
  --enforcement <mode>   Output enforcement: none | prompt | native (default: none)
  --blind-only           Exclude slides that already have an aiAnalysis
  --no-sync              (run only) Run existing enabled test cases for --tag
  --dry-run              (sync/run) Print planned actions without uploading/creating
  --filter <substr>      Only include slides matching title or notes
  --limit <n>            Max slides/test cases to include
  --concurrency <n>      Concurrent slide runs (default: 3)
  --timeout-ms <n>       Per-run wait timeout in ms (default: 600000)
  --fail-under <0-100>   Exit code 2 if any model pass rate (%) is below threshold
  --json                 Print JSON output to stdout
  --out <file>           Write JSON report to file
  -h, --help             Show this help message
`;

function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '-h' || arg === '--help') {
      flags.help = true;
      continue;
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      flags[key] = arg.slice(eqIdx + 1);
      continue;
    }
    const key = arg.slice(2);
    const booleanFlags = new Set(['blind-only', 'no-sync', 'dry-run', 'json']);
    if (booleanFlags.has(key)) {
      flags[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for flag --${key}`);
    }
    flags[key] = next;
    i++;
  }

  return { command: positionals[0] ?? '', flags };
}

function parsePositiveInt(raw, flagName, fallback) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid ${flagName} value "${raw}". Expected a positive integer.`);
  }
  return n;
}

function parseFailUnder(raw) {
  if (raw === undefined) return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    throw new Error(`Invalid --fail-under value "${raw}". Expected a number from 0 to 100.`);
  }
  return n;
}

function formatCatalog(catalog) {
  const providers = Array.isArray(catalog?.providers) ? catalog.providers : [];
  if (providers.length === 0) return 'No providers returned by eval-svc.';
  const lines = ['Available models in eval-svc:'];
  for (const p of providers) {
    lines.push(`\n  ${p.provider} (${p.configured ? 'configured' : 'not configured'})`);
    const models = Array.isArray(p.models) ? p.models : [];
    if (models.length === 0) {
      lines.push('    (no models)');
      continue;
    }
    for (const m of models) {
      lines.push(`    - ${p.provider}:${m.modelId}${m.label && m.label !== m.modelId ? `  (${m.label})` : ''}`);
    }
  }
  return lines.join('\n');
}

function writeReport(outPath, payload) {
  if (!outPath) return;
  const resolved = resolve(outPath);
  writeFileSync(resolved, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.error(`Wrote report to ${resolved}`);
}

async function resolveModelsOrHint(client, rawModels) {
  if (rawModels) return parseModelsArg(rawModels);
  let hint = '';
  try {
    const catalog = await client.getCatalogModels();
    hint = `\n\n${formatCatalog(catalog)}`;
  } catch {
    // Ignore hint fetch failures and show usage error directly.
  }
  throw new Error(
    `Missing --models list (or EVAL_MODELS env var). Example: --models GEMINI:gemini-2.5-flash,ANTHROPIC:claude-sonnet-4-20250514${hint}`
  );
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (flags.help || !command) {
    console.log(HELP_TEXT);
    process.exit(flags.help ? 0 : 1);
  }

  const explicitEnvFile = flags['env-file'] ?? process.env.EVAL_ENV_FILE;
  const envFromFile = explicitEnvFile
    ? readEnvFile(explicitEnvFile, { required: true })
    : readEnvFile(resolve(process.cwd(), '.env.eval'), { required: false });

  const pick = (flagVal, ...envKeys) => {
    if (flagVal !== undefined) return flagVal;
    for (const k of envKeys) {
      if (process.env[k]) return process.env[k];
    }
    for (const k of envKeys) {
      if (envFromFile[k]) return envFromFile[k];
    }
    return undefined;
  };

  const baseUrl = pick(flags.url, 'EVAL_SVC_URL') ?? 'http://localhost:3002';
  const token = pick(flags.token, 'EVAL_INTERNAL_TOKEN', 'EVAL_SVC_TOKEN');
  const userId = pick(flags['user-id'], 'EVAL_USER_ID');
  const workspaceDir = pick(flags.workspace, 'MAX_SCOPE_WORKSPACE') ?? DEFAULT_WORKSPACE_DIR;
  const tag = flags.tag ?? 'max-scope';
  const ageLevel = flags['age-level'] ?? '10-13';
  const enforcement = normalizeEnforcement(flags.enforcement ?? 'none');
  const blindOnly = Boolean(flags['blind-only']);
  const noSync = Boolean(flags['no-sync']);
  const dryRun = Boolean(flags['dry-run']);
  const filter = flags.filter ?? '';
  const limit = flags.limit !== undefined ? parsePositiveInt(flags.limit, '--limit', 0) : 0;
  const concurrency = parsePositiveInt(flags.concurrency, '--concurrency', 3);
  const timeoutMs = parsePositiveInt(flags['timeout-ms'], '--timeout-ms', 600_000);
  const failUnder = parseFailUnder(flags['fail-under']);
  const asJson = Boolean(flags.json);
  const outPath = flags.out;
  const rawModels = pick(flags.models, 'EVAL_MODELS');
  const judge = flags.judge ? parseSingleModelArg(flags.judge, '--judge') : null;
  const progressLog = asJson ? console.error : console.log;

  hasConfiguredToken = Boolean(token);

  if (!VALID_AGE_LEVELS.includes(ageLevel)) {
    throw new Error(
      `Invalid --age-level "${ageLevel}". Expected one of: ${VALID_AGE_LEVELS.join(', ')}.`
    );
  }

  const client = new EvalSvcClient({ baseUrl, token, userId });

  if (command === 'models') {
    const catalog = await client.getCatalogModels();
    writeReport(outPath, catalog);
    console.log(asJson ? JSON.stringify(catalog, null, 2) : formatCatalog(catalog));
    return;
  }

  if (command === 'summary') {
    const summary = await client.getSuiteSummary(tag);
    const gate = checkPassThreshold(summary, failUnder);
    const report = { summary, gate };
    writeReport(outPath, report);
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatSummaryTable(summary));
      if (!gate.ok) {
        console.error(
          `\nTHRESHOLD FAILED (--fail-under ${failUnder}%): ${gate.failingModels
            .map((m) => `${m.provider}:${m.modelId} (${m.passRatePct}%)`)
            .join(', ')}`
        );
      }
    }
    if (!gate.ok) process.exit(2);
    return;
  }

  if (command === 'sync') {
    const models = await resolveModelsOrHint(client, rawModels);
    const { slides, skipped } = loadLabeledSlides({ workspaceDir, blindOnly, filter, limit });
    if (skipped.length > 0) {
      progressLog(`Skipped ${skipped.length} specimen(s) from ${workspaceDir}.`);
    }
    if (slides.length === 0) {
      throw new Error(`No matching labeled photo slides found in ${workspaceDir}.`);
    }
    const result = await syncSlides({
      client: dryRun ? client : client,
      slides,
      models,
      tag,
      ageLevel,
      enforcement,
      judge,
      dryRun,
      log: progressLog
    });
    const report = { tag, ageLevel, models, skippedCount: skipped.length, ...result };
    writeReport(outPath, report);
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else if (dryRun) {
      for (const action of result.actions ?? []) {
        console.log(`  [${action.action}] ${action.name} (${action.fileName})`);
      }
    } else {
      console.log(
        `Sync complete for tag "${tag}": ${result.created} created, ${result.updated} updated.`
      );
    }
    return;
  }

  if (command === 'run') {
    let testCases;
    let syncResult = null;
    let skippedCount = 0;

    if (noSync) {
      let existing = await client.listAllTestCases({ tags: [tag], enabledOnly: true });
      const filterLower = String(filter).trim().toLowerCase();
      if (filterLower) {
        existing = existing.filter(
          (tc) =>
            tc.name.toLowerCase().includes(filterLower) ||
            String(tc.description ?? '').toLowerCase().includes(filterLower)
        );
      }
      if (limit > 0) existing = existing.slice(0, limit);
      if (existing.length === 0) {
        throw new Error(`No enabled test cases found for tag "${tag}".`);
      }
      testCases = existing;
      progressLog(`Running ${testCases.length} existing test case(s) tagged "${tag}" (--no-sync).`);
    } else {
      const models = await resolveModelsOrHint(client, rawModels);
      const { slides, skipped } = loadLabeledSlides({ workspaceDir, blindOnly, filter, limit });
      skippedCount = skipped.length;
      if (skipped.length > 0) {
        progressLog(`Skipped ${skipped.length} specimen(s) from ${workspaceDir}.`);
      }
      if (slides.length === 0) {
        throw new Error(`No matching labeled photo slides found in ${workspaceDir}.`);
      }
      syncResult = await syncSlides({
        client,
        slides,
        models,
        tag,
        ageLevel,
        enforcement,
        judge,
        dryRun,
        log: progressLog
      });
      if (dryRun) {
        const report = { tag, ageLevel, models, skippedCount, ...syncResult };
        writeReport(outPath, report);
        if (asJson) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          for (const action of syncResult.actions ?? []) {
            console.log(`  [${action.action}] ${action.name} (${action.fileName})`);
          }
        }
        return;
      }
      testCases = syncResult.testCases;
    }

    const suiteResult = await runSuite({
      client,
      testCases,
      tag,
      concurrency,
      timeoutMs,
      log: progressLog
    });
    const gate = checkPassThreshold(suiteResult.summary, failUnder);
    const report = {
      tag,
      ageLevel,
      skippedCount,
      sync: syncResult
        ? { created: syncResult.created, updated: syncResult.updated }
        : null,
      ...suiteResult,
      gate
    };

    writeReport(outPath, report);
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log('');
      console.log(formatSummaryTable(suiteResult.summary, suiteResult.failures));
      if (!gate.ok) {
        console.error(
          `\nTHRESHOLD FAILED (--fail-under ${failUnder}%): ${gate.failingModels
            .map((m) => `${m.provider}:${m.modelId} (${m.passRatePct}%)`)
            .join(', ')}`
        );
      }
    }
    if (!gate.ok) process.exit(2);
    return;
  }

  throw new Error(`Unknown command "${command}". Run with --help for usage.`);
}

let hasConfiguredToken = false;

main().catch((err) => {
  console.error(`eval: ${err?.message ?? err}`);
  if (err instanceof EvalSvcHttpError && err.status === 401) {
    if (!hasConfiguredToken) {
      console.error(
        'Hint: no bearer token was set. Export EVAL_INTERNAL_TOKEN, pass --token, or pass --env-file ~/dev/kineticflux/eval-svc/.env.'
      );
    } else {
      console.error(
        'Hint: your bearer token was rejected by eval-svc; verify EVAL_INTERNAL_TOKEN matches the running eval-svc process.'
      );
    }
  }
  process.exit(1);
});
