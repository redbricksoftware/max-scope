import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildIdentifyUserPrompt as prodBuildIdentifyUserPrompt,
  buildSystemPrompt as prodBuildSystemPrompt
} from '../../src/main/ai/prompts';
import { EvalSvcClient, EvalSvcHttpError } from '../../scripts/eval/client.mjs';
import { loadLabeledSlides, makeTestCaseName } from '../../scripts/eval/dataset.mjs';
import { parseEnvFileContent, readEnvFile } from '../../scripts/eval/env.mjs';
import {
  buildIdentifyUserPrompt as evalBuildIdentifyUserPrompt,
  buildSystemPrompt as evalBuildSystemPrompt
} from '../../scripts/eval/prompts.mjs';
import {
  buildTestCasePayload,
  checkPassThreshold,
  formatSummaryTable,
  parseModelsArg,
  parseSingleModelArg,
  runSuite,
  syncSlides
} from '../../scripts/eval/runner.mjs';

const tempDirs: string[] = [];

function createTempWorkspace(specimens: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'max-scope-eval-test-'));
  tempDirs.push(dir);
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(
    join(dir, 'max-scope-data.json'),
    JSON.stringify({ version: 1, specimens }),
    'utf8'
  );
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('prompt parity with production Max-Scope', () => {
  it.each(['6-9', '10-13', '14+'] as const)(
    'matches buildSystemPrompt byte-for-byte for %s',
    (ageLevel) => {
      expect(evalBuildSystemPrompt(ageLevel)).toBe(prodBuildSystemPrompt(ageLevel));
    }
  );

  it.each(['6-9', '10-13', '14+'] as const)(
    'matches buildIdentifyUserPrompt byte-for-byte for %s (without guess)',
    (ageLevel) => {
      expect(evalBuildIdentifyUserPrompt({ ageLevel })).toBe(
        prodBuildIdentifyUserPrompt({ ageLevel })
      );
    }
  );

  it.each(['6-9', '10-13', '14+'] as const)(
    'matches buildIdentifyUserPrompt byte-for-byte for %s (with guess)',
    (ageLevel) => {
      expect(evalBuildIdentifyUserPrompt({ ageLevel, userGuess: 'fish gill' })).toBe(
        prodBuildIdentifyUserPrompt({ ageLevel, userGuess: 'fish gill' })
      );
    }
  );
});

describe('model arg parsing', () => {
  it('normalizes providers to uppercase and deduplicates preserving order', () => {
    expect(
      parseModelsArg('gemini:gemini-2.5-flash, ANTHROPIC:claude-sonnet-4-20250514, GEMINI:gemini-2.5-flash, openai:gpt-4o-mini')
    ).toEqual([
      { provider: 'GEMINI', modelId: 'gemini-2.5-flash' },
      { provider: 'ANTHROPIC', modelId: 'claude-sonnet-4-20250514' },
      { provider: 'OPENAI', modelId: 'gpt-4o-mini' }
    ]);
  });

  it('supports model IDs containing colons (e.g. Ollama tags)', () => {
    expect(parseSingleModelArg('ollama:llama3.2-vision:11b')).toEqual({
      provider: 'OLLAMA',
      modelId: 'llama3.2-vision:11b'
    });
  });

  it('throws on invalid or unknown provider', () => {
    expect(() => parseModelsArg('')).toThrow(/Missing --models/);
    expect(() => parseModelsArg('gemini')).toThrow(/Expected PROVIDER:modelId/);
    expect(() => parseSingleModelArg('cohere:command')).toThrow(/Unknown provider "COHERE"/);
  });
});

describe('loadLabeledSlides', () => {
  it('filters unlabeled and video entries, respects blindOnly/filter/limit, and reports missing media', () => {
    const dir = createTempWorkspace([
      {
        id: '11111111-1111-1111-1111-111111111111',
        type: 'photo',
        fileName: 'gill.jpg',
        mimeType: 'image/jpeg',
        title: 'Fish Gill',
        notes: 'Stained slide'
      },
      {
        id: '22222222-2222-2222-2222-222222222222',
        type: 'photo',
        fileName: 'stem.jpg',
        mimeType: 'image/jpeg',
        title: 'Woody Stem',
        aiAnalysis: { identification: 'stem' }
      },
      {
        id: '33333333-3333-3333-3333-333333333333',
        type: 'photo',
        fileName: 'blank.jpg',
        mimeType: 'image/jpeg',
        title: '   '
      },
      {
        id: '44444444-4444-4444-4444-444444444444',
        type: 'video',
        fileName: 'clip.webm',
        mimeType: 'video/webm',
        title: 'Moving Daphnia'
      },
      {
        id: '55555555-5555-5555-5555-555555555555',
        type: 'photo',
        fileName: 'missing.jpg',
        mimeType: 'image/jpeg',
        title: 'Missing Slide'
      }
    ]);
    writeFileSync(join(dir, 'media', 'gill.jpg'), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, 'media', 'stem.jpg'), Buffer.from([4, 5, 6]));

    const all = loadLabeledSlides({ workspaceDir: dir });
    expect(all.slides.map((s) => s.title)).toEqual(['Fish Gill', 'Woody Stem']);
    expect(all.skipped).toHaveLength(3);

    const blind = loadLabeledSlides({ workspaceDir: dir, blindOnly: true });
    expect(blind.slides.map((s) => s.title)).toEqual(['Fish Gill']);

    const filtered = loadLabeledSlides({ workspaceDir: dir, filter: 'stained' });
    expect(filtered.slides.map((s) => s.title)).toEqual(['Fish Gill']);

    const limited = loadLabeledSlides({ workspaceDir: dir, limit: 1 });
    expect(limited.slides).toHaveLength(1);
  });

  it('caps generated test case names at 200 characters', () => {
    const name = makeTestCaseName('A'.repeat(250), 'abcdef12-3456-7890');
    expect(name.length).toBeLessThanOrEqual(200);
    expect(name.endsWith(' [abcdef12]')).toBe(true);
  });
});

describe('EvalSvcClient', () => {
  it('sends auth headers, whitelisted attachment payloads, paginates, polls, and throws EvalSvcHttpError', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let runPolls = 0;

    const fetchImpl = vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const parsed = new URL(url);
      if (parsed.pathname === '/attachments') {
        return new Response(
          JSON.stringify({ id: 'att-1', sha256: 'a'.repeat(64), mimeType: 'image/jpeg', byteSize: 3, width: 10, height: 10 }),
          { status: 201 }
        );
      }
      if (parsed.pathname === '/test-cases' && init.method === 'GET') {
        const cursor = parsed.searchParams.get('cursor');
        if (!cursor) {
          return new Response(JSON.stringify({ items: [{ id: 'tc-1' }], nextCursor: 'page-2' }), { status: 200 });
        }
        return new Response(JSON.stringify({ items: [{ id: 'tc-2' }], nextCursor: null }), { status: 200 });
      }
      if (parsed.pathname === '/runs/run-1' && init.method === 'GET') {
        runPolls++;
        return new Response(
          JSON.stringify({ id: 'run-1', status: runPolls < 2 ? 'RUNNING' : 'COMPLETED' }),
          { status: 200 }
        );
      }
      if (parsed.pathname === '/runs/run-1/cells') {
        return new Response(JSON.stringify({ items: [{ id: 'cell-1', status: 'PASSED' }], nextCursor: null }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: ['bad field'] }), { status: 400 });
    }) as unknown as typeof globalThis.fetch;

    const client = new EvalSvcClient({
      baseUrl: 'http://localhost:3002/',
      token: 'secret-token',
      userId: '11111111-1111-1111-1111-111111111111',
      fetchImpl
    });

    await client.uploadAttachment({
      filename: 'gill.jpg',
      mimeType: 'image/jpeg',
      dataBase64: 'AQID'
    });
    const attCall = calls[0];
    expect(attCall.url).toBe('http://localhost:3002/attachments');
    expect((attCall.init.headers as Record<string, string>).Authorization).toBe('Bearer secret-token');
    expect((attCall.init.headers as Record<string, string>)['X-Kf-User-Id']).toBe(
      '11111111-1111-1111-1111-111111111111'
    );
    expect(Object.keys(JSON.parse(String(attCall.init.body))).sort()).toEqual([
      'dataBase64',
      'filename',
      'mimeType'
    ]);

    const all = await client.listAllTestCases({ tags: ['max-scope'] });
    expect(all.map((t) => t.id)).toEqual(['tc-1', 'tc-2']);

    const waited = await client.waitForRun('run-1', {
      pollIntervalMs: 0,
      sleepImpl: async () => {}
    });
    expect(waited.run.status).toBe('COMPLETED');
    expect(waited.cells).toHaveLength(1);

    await expect(client.getSettings()).rejects.toThrow(EvalSvcHttpError);
  });
});

describe('syncSlides, runSuite, formatting, and threshold gate', () => {
  const sampleSlide = {
    id: 'aaaa1111-0000-0000-0000-000000000000',
    name: 'Max-Scope: Fish Gill [aaaa1111]',
    title: 'Fish Gill',
    notes: 'Prepared slide',
    fileName: 'gill.jpg',
    filePath: '/tmp/gill.jpg',
    mimeType: 'image/jpeg'
  };

  it('builds strictly whitelisted attachment refs without byteSize/width/height', () => {
    const dto = buildTestCasePayload({
      slide: sampleSlide,
      attachmentRef: { id: 'att-1', sha256: 'b'.repeat(64), mimeType: 'image/jpeg' },
      models: [{ provider: 'GEMINI', modelId: 'gemini-2.5-flash' }],
      tag: 'max-scope',
      ageLevel: '10-13',
      enforcement: 'prompt',
      judge: { provider: 'ANTHROPIC', modelId: 'claude-sonnet-4-20250514' }
    });
    expect(dto.outputEnforcement).toBe('PROMPT');
    expect(dto.judgeModelProvider).toBe('ANTHROPIC');
    expect(Object.keys(dto.attachments[0]).sort()).toEqual([
      'filename',
      'id',
      'mimeType',
      'sha256'
    ]);
  });

  it('creates new test cases, updates existing by name, and skips writes on dryRun', async () => {
    const existingSlide = { ...sampleSlide, id: 'bbbb2222-0000-0000-0000-000000000000', name: 'Max-Scope: Leaf [bbbb2222]', title: 'Leaf' };
    const client = {
      listAllTestCases: vi.fn().mockResolvedValue([{ id: 'existing-id', name: existingSlide.name }]),
      uploadAttachment: vi.fn().mockResolvedValue({
        id: 'att-1',
        sha256: 'c'.repeat(64),
        mimeType: 'image/jpeg',
        byteSize: 3,
        width: 100,
        height: 100
      }),
      createTestCase: vi.fn(async (dto) => ({ id: 'new-id', ...dto })),
      updateTestCase: vi.fn(async (id, dto) => ({ id, ...dto }))
    };

    const dry = await syncSlides({
      client,
      slides: [sampleSlide, existingSlide],
      models: [{ provider: 'GEMINI', modelId: 'gemini-2.5-flash' }],
      dryRun: true,
      log: () => {},
      readFileImpl: () => Buffer.from([1, 2, 3])
    });
    expect(dry.created).toBe(1);
    expect(dry.updated).toBe(1);
    expect(client.uploadAttachment).not.toHaveBeenCalled();
    expect(client.createTestCase).not.toHaveBeenCalled();
    expect(client.updateTestCase).not.toHaveBeenCalled();

    const real = await syncSlides({
      client,
      slides: [sampleSlide, existingSlide],
      models: [{ provider: 'GEMINI', modelId: 'gemini-2.5-flash' }],
      dryRun: false,
      log: () => {},
      readFileImpl: () => Buffer.from([1, 2, 3])
    });
    expect(real.created).toBe(1);
    expect(real.updated).toBe(1);
    expect(client.createTestCase).toHaveBeenCalledTimes(1);
    expect(client.updateTestCase).toHaveBeenCalledWith('existing-id', expect.any(Object));
  });

  it('runs suite, collects failures, formats leaderboard, and enforces pass threshold', async () => {
    const summary = {
      tag: 'max-scope',
      testCaseCount: 2,
      latestRunCount: 2,
      models: [
        {
          provider: 'GEMINI',
          modelId: 'gemini-2.5-flash',
          totalCells: 2,
          passedCells: 2,
          failedCells: 0,
          erroredCells: 0,
          passRate: 1,
          errorRate: 0,
          avgLatencyMs: 1200,
          totalCostUsd: 0.0042
        },
        {
          provider: 'OPENAI',
          modelId: 'gpt-4o-mini',
          totalCells: 2,
          passedCells: 1,
          failedCells: 1,
          erroredCells: 0,
          passRate: 0.5,
          errorRate: 0,
          avgLatencyMs: 900,
          totalCostUsd: 0.0015
        }
      ]
    };

    const client = {
      triggerRun: vi.fn(async (id: string) => ({ runId: `run-${id}` })),
      waitForRun: vi.fn(async (runId: string) => ({
        run: {
          id: runId,
          status: 'COMPLETED',
          passedCells: runId === 'run-tc-1' ? 2 : 1,
          failedCells: runId === 'run-tc-1' ? 0 : 1,
          erroredCells: 0,
          totalCostUsd: 0.002
        },
        cells: [
          {
            provider: 'GEMINI',
            modelId: 'gemini-2.5-flash',
            status: 'PASSED',
            latencyMs: 1200,
            costUsd: 0.002,
            capturedJson: { identification: 'Fish Gill' },
            judgeVerdict: { reasoning: 'Exact match' }
          },
          {
            provider: 'OPENAI',
            modelId: 'gpt-4o-mini',
            status: runId === 'run-tc-1' ? 'PASSED' : 'FAILED',
            latencyMs: 900,
            costUsd: 0.001,
            capturedJson: { identification: runId === 'run-tc-1' ? 'Fish Gill' : 'Plant Stem' },
            judgeVerdict: { reasoning: runId === 'run-tc-1' ? 'Exact match' : 'Wrong kingdom' }
          }
        ]
      })),
      getSuiteSummary: vi.fn().mockResolvedValue(summary)
    };

    const result = await runSuite({
      client,
      testCases: [
        { id: 'tc-1', name: 'Max-Scope: Fish Gill [1]', expectedJson: { identification: 'Fish Gill' } },
        { id: 'tc-2', name: 'Max-Scope: Honey Bee Wing [2]', expectedJson: { identification: 'Honey Bee Wing' } }
      ],
      tag: 'max-scope',
      concurrency: 2,
      pollIntervalMs: 0,
      log: () => {}
    });

    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].identification).toBe('Plant Stem');

    const table = formatSummaryTable(result.summary, result.failures);
    expect(table).toContain('GEMINI:gemini-2.5-flash');
    expect(table).toContain('100.0%');
    expect(table).toContain('Wrong kingdom');

    const gate = checkPassThreshold(result.summary, 80);
    expect(gate.ok).toBe(false);
    expect(gate.failingModels).toEqual([
      {
        provider: 'OPENAI',
        modelId: 'gpt-4o-mini',
        passRatePct: 50,
        thresholdPct: 80
      }
    ]);
    expect(checkPassThreshold(result.summary, null).ok).toBe(true);
  });
});

describe('eval env file loading', () => {
  it('parses allowed keys, comments, quotes, export prefix, and values containing =', () => {
    const parsed = parseEnvFileContent(`
# comment
EVAL_INTERNAL_TOKEN="abc=def=="
export EVAL_SVC_URL='http://localhost:3002'
EVAL_MODELS=GEMINI:gemini-2.5-flash,OPENAI:gpt-4o-mini
ANTHROPIC_API_KEY=should-be-ignored
BLANK_VALUE=
`);
    expect(parsed).toEqual({
      EVAL_INTERNAL_TOKEN: 'abc=def==',
      EVAL_SVC_URL: 'http://localhost:3002',
      EVAL_MODELS: 'GEMINI:gemini-2.5-flash,OPENAI:gpt-4o-mini'
    });
  });

  it('returns {} for missing optional env file and throws when required', () => {
    const missing = join(tmpdir(), 'max-scope-does-not-exist-eval.env');
    expect(readEnvFile(missing)).toEqual({});
    expect(() => readEnvFile(missing, { required: true })).toThrow(/Env file not found/);

    const dir = mkdtempSync(join(tmpdir(), 'max-scope-env-test-'));
    tempDirs.push(dir);
    const envPath = join(dir, '.env.eval');
    writeFileSync(envPath, 'EVAL_INTERNAL_TOKEN=tok-123\n', 'utf8');
    expect(readEnvFile(envPath, { required: true })).toEqual({
      EVAL_INTERNAL_TOKEN: 'tok-123'
    });
  });
});
