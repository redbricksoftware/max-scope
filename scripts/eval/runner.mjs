import { readFileSync } from 'node:fs';
import {
  MAX_SCOPE_OUTPUT_SCHEMA,
  VALID_AGE_LEVELS,
  buildExpectedJson,
  buildIdentifyUserPrompt,
  buildJudgeRubric,
  buildSystemPrompt
} from './prompts.mjs';

export const VALID_PROVIDERS = ['ANTHROPIC', 'OPENAI', 'GEMINI', 'OLLAMA'];
export const VALID_ENFORCEMENTS = ['NONE', 'PROMPT', 'NATIVE'];

export function parseSingleModelArg(raw, flagName = '--judge') {
  const value = String(raw ?? '').trim();
  const colonIdx = value.indexOf(':');
  if (colonIdx <= 0 || colonIdx === value.length - 1) {
    throw new Error(
      `Invalid ${flagName} value "${raw}". Expected PROVIDER:modelId (e.g. ANTHROPIC:claude-sonnet-4-20250514).`
    );
  }
  const provider = value.slice(0, colonIdx).trim().toUpperCase();
  const modelId = value.slice(colonIdx + 1).trim();
  if (!VALID_PROVIDERS.includes(provider)) {
    throw new Error(
      `Unknown provider "${provider}" in ${flagName} "${raw}". Valid providers: ${VALID_PROVIDERS.join(', ')}.`
    );
  }
  if (!modelId) {
    throw new Error(`Missing modelId in ${flagName} "${raw}".`);
  }
  return { provider, modelId };
}

export function parseModelsArg(raw) {
  const parts = String(raw ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    throw new Error(
      'Missing --models list. Example: --models GEMINI:gemini-2.5-flash,ANTHROPIC:claude-sonnet-4-20250514'
    );
  }
  const seen = new Set();
  const models = [];
  for (const part of parts) {
    const parsed = parseSingleModelArg(part, '--models');
    const key = `${parsed.provider}:${parsed.modelId}`;
    if (!seen.has(key)) {
      seen.add(key);
      models.push(parsed);
    }
  }
  return models;
}

export function normalizeEnforcement(raw = 'none') {
  const upper = String(raw ?? 'none').trim().toUpperCase();
  if (!VALID_ENFORCEMENTS.includes(upper)) {
    throw new Error(
      `Invalid --enforcement "${raw}". Expected one of: none, prompt, native.`
    );
  }
  return upper;
}

export function buildTestCasePayload({
  slide,
  attachmentRef,
  models,
  tag = 'max-scope',
  ageLevel = '10-13',
  enforcement = 'NONE',
  judge = null
}) {
  if (!VALID_AGE_LEVELS.includes(ageLevel)) {
    throw new Error(
      `Invalid --age-level "${ageLevel}". Expected one of: ${VALID_AGE_LEVELS.join(', ')}.`
    );
  }

  const descParts = [`Label: ${slide.title}`, `Specimen ID: ${slide.id}`];
  if (slide.notes) descParts.splice(1, 0, `Notes: ${slide.notes}`);

  const tags = [...new Set([tag, `age-${ageLevel}`])];

  // Keep payload strictly to eval-svc's whitelisted DTO fields (forbidNonWhitelisted: true).
  const payload = {
    name: slide.name,
    description: descParts.join(' | '),
    systemPrompt: buildSystemPrompt(ageLevel),
    userPrompt: buildIdentifyUserPrompt({ ageLevel }),
    inputData: '',
    evalType: 'JSON_REQUIRED_CLOSE',
    outputFormat: 'JSON',
    outputSchema: MAX_SCOPE_OUTPUT_SCHEMA,
    outputEnforcement: normalizeEnforcement(enforcement),
    expectedJson: buildExpectedJson(slide.title),
    evalPrompt: buildJudgeRubric(slide.title, slide.notes, ageLevel),
    models,
    tags,
    attachments: [
      {
        id: attachmentRef.id,
        sha256: attachmentRef.sha256,
        mimeType: attachmentRef.mimeType,
        filename: slide.fileName
      }
    ],
    enabled: true
  };

  if (judge) {
    payload.judgeModelProvider = judge.provider;
    payload.judgeModelId = judge.modelId;
  }

  return payload;
}

export async function syncSlides({
  client,
  slides,
  models,
  tag = 'max-scope',
  ageLevel = '10-13',
  enforcement = 'NONE',
  judge = null,
  dryRun = false,
  log = console.log,
  readFileImpl = readFileSync
}) {
  if (dryRun) {
    let existingByName = new Map();
    if (client) {
      const existing = await client.listAllTestCases({ tags: [tag] });
      existingByName = new Map(existing.map((tc) => [tc.name, tc]));
    }
    const actions = slides.map((slide) => ({
      action: existingByName.has(slide.name) ? 'wouldUpdate' : 'wouldCreate',
      name: slide.name,
      title: slide.title,
      fileName: slide.fileName
    }));
    const created = actions.filter((a) => a.action === 'wouldCreate').length;
    const updated = actions.filter((a) => a.action === 'wouldUpdate').length;
    log(`[dry-run] Would create ${created}, update ${updated} test case(s) tagged "${tag}".`);
    return { created, updated, dryRun: true, actions, testCases: [] };
  }

  const existing = await client.listAllTestCases({ tags: [tag] });
  const existingByName = new Map(existing.map((tc) => [tc.name, tc]));

  let created = 0;
  let updated = 0;
  const testCases = [];

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    const bytes = readFileImpl(slide.filePath);
    const dataBase64 = Buffer.from(bytes).toString('base64');
    const attachment = await client.uploadAttachment({
      filename: slide.fileName,
      mimeType: slide.mimeType,
      dataBase64
    });

    const dto = buildTestCasePayload({
      slide,
      attachmentRef: {
        id: attachment.id,
        sha256: attachment.sha256,
        mimeType: attachment.mimeType
      },
      models,
      tag,
      ageLevel,
      enforcement,
      judge
    });

    const prior = existingByName.get(slide.name);
    let saved;
    if (prior) {
      saved = await client.updateTestCase(prior.id, dto);
      updated++;
      log(`[sync ${i + 1}/${slides.length}] Updated ${slide.name}`);
    } else {
      saved = await client.createTestCase(dto);
      created++;
      log(`[sync ${i + 1}/${slides.length}] Created ${slide.name}`);
    }
    testCases.push(saved);
  }

  return { created, updated, dryRun: false, testCases };
}

export async function runSuite({
  client,
  testCases,
  tag = 'max-scope',
  concurrency = 3,
  pollIntervalMs = 1500,
  timeoutMs = 600_000,
  log = console.log
}) {
  const limit = Math.max(1, Math.min(concurrency, testCases.length || 1));
  const runs = new Array(testCases.length);
  const failures = [];
  let nextIdx = 0;
  let doneCount = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= testCases.length) return;
      const tc = testCases[idx];
      const { runId } = await client.triggerRun(tc.id);
      const { run, cells } = await client.waitForRun(runId, {
        pollIntervalMs,
        timeoutMs
      });

      const expectedLabel =
        tc.expectedJson && typeof tc.expectedJson === 'object'
          ? String(tc.expectedJson.identification ?? tc.expectedJson.title ?? tc.name)
          : tc.name;

      const cellRecords = cells.map((cell) => {
        const identification =
          cell.capturedJson && typeof cell.capturedJson === 'object'
            ? cell.capturedJson.identification ?? cell.capturedJson.title ?? null
            : null;
        const judgeReasoning =
          cell.judgeVerdict && typeof cell.judgeVerdict === 'object'
            ? cell.judgeVerdict.reasoning ?? null
            : null;
        const record = {
          provider: cell.provider,
          modelId: cell.modelId,
          status: cell.status,
          latencyMs: cell.latencyMs ?? 0,
          costUsd: cell.costUsd ?? null,
          errorCode: cell.errorCode ?? null,
          errorMessage: cell.errorMessage ?? null,
          identification,
          judgeReasoning
        };
        if (cell.status !== 'PASSED') {
          failures.push({
            testCaseId: tc.id,
            testCaseName: tc.name,
            expectedLabel,
            ...record
          });
        }
        return record;
      });

      runs[idx] = {
        testCaseId: tc.id,
        testCaseName: tc.name,
        expectedLabel,
        runId: run.id,
        status: run.status,
        passedCells: run.passedCells,
        failedCells: run.failedCells,
        erroredCells: run.erroredCells,
        totalCostUsd: run.totalCostUsd,
        cells: cellRecords
      };

      doneCount++;
      log(
        `[${doneCount}/${testCases.length}] ${tc.name} — ${run.passedCells} passed, ${run.failedCells} failed, ${run.erroredCells} errored`
      );
    }
  }

  await Promise.all(Array.from({ length: limit }, () => worker()));
  const summary = await client.getSuiteSummary(tag);
  return { summary, runs, failures };
}

export function formatSummaryTable(summary, failures = []) {
  const models = Array.isArray(summary?.models) ? summary.models : [];
  const header = [
    `Suite Summary: tag="${summary?.tag ?? ''}" | ${summary?.testCaseCount ?? 0} test case(s) | ${summary?.latestRunCount ?? 0} latest run(s)`
  ];

  if (models.length === 0) {
    header.push('No run results found for this tag yet.');
    return header.join('\n');
  }

  const rows = models
    .slice()
    .sort((a, b) => (b.passRate ?? 0) - (a.passRate ?? 0))
    .map((m) => ({
      model: `${m.provider}:${m.modelId}`,
      passRate: `${((m.passRate ?? 0) * 100).toFixed(1)}%`,
      passed: String(m.passedCells ?? 0),
      failed: String(m.failedCells ?? 0),
      errored: String(m.erroredCells ?? 0),
      avgLatency: `${((m.avgLatencyMs ?? 0) / 1000).toFixed(2)}s`,
      totalCost: `$${Number(m.totalCostUsd ?? 0).toFixed(4)}`
    }));

  const cols = [
    { key: 'model', label: 'Model', align: 'left' },
    { key: 'passRate', label: 'Pass Rate', align: 'right' },
    { key: 'passed', label: 'Passed', align: 'right' },
    { key: 'failed', label: 'Failed', align: 'right' },
    { key: 'errored', label: 'Errored', align: 'right' },
    { key: 'avgLatency', label: 'Avg Latency', align: 'right' },
    { key: 'totalCost', label: 'Total Cost', align: 'right' }
  ];

  const widths = Object.fromEntries(
    cols.map((c) => [c.key, Math.max(c.label.length, ...rows.map((r) => r[c.key].length))])
  );

  const fmtCell = (text, width, align) =>
    align === 'right' ? text.padStart(width) : text.padEnd(width);

  const line = (vals) =>
    cols.map((c) => fmtCell(vals[c.key], widths[c.key], c.align)).join(' | ');
  const sep = cols.map((c) => '-'.repeat(widths[c.key])).join('-+-');

  const lines = [
    ...header,
    '',
    line(Object.fromEntries(cols.map((c) => [c.key, c.label]))),
    sep,
    ...rows.map((r) => line(r))
  ];

  if (failures.length > 0) {
    lines.push('', 'Failures & Errors:');
    const byModel = new Map();
    for (const f of failures) {
      const key = `${f.provider}:${f.modelId}`;
      if (!byModel.has(key)) byModel.set(key, []);
      byModel.get(key).push(f);
    }
    for (const [modelKey, items] of byModel.entries()) {
      lines.push(`  ${modelKey} (${items.length}):`);
      for (const item of items) {
        const detail =
          item.status === 'ERRORED'
            ? item.errorMessage || item.errorCode || 'unknown error'
            : `got "${item.identification ?? '(none)'}"${item.judgeReasoning ? ` — ${item.judgeReasoning}` : ''}`;
        lines.push(`    - [${item.status}] ${item.expectedLabel}: ${detail}`);
      }
    }
  }

  return lines.join('\n');
}

export function checkPassThreshold(summary, failUnder) {
  if (failUnder === null || failUnder === undefined) {
    return { ok: true, failingModels: [] };
  }
  const models = Array.isArray(summary?.models) ? summary.models : [];
  const failingModels = models
    .filter((m) => (m.passRate ?? 0) * 100 < failUnder)
    .map((m) => ({
      provider: m.provider,
      modelId: m.modelId,
      passRatePct: Number(((m.passRate ?? 0) * 100).toFixed(1)),
      thresholdPct: failUnder
    }));
  return { ok: failingModels.length === 0, failingModels };
}
