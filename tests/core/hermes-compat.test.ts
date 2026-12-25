import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AIProviderError,
  CloudStorageProvider,
  CloudStorageStub,
  DEFAULT_MODELS as CORE_DEFAULT_MODELS,
  FALLBACK_MODELS as CORE_FALLBACK_MODELS,
  HostedAIProvider,
  HostedAIStub,
  RECOMMENDED_MODEL_IDS as CORE_RECOMMENDED_MODEL_IDS,
  getSpecimenDisplayTitle as coreGetSpecimenDisplayTitle,
  postJson
} from '@max-scope/core';
import { getSpecimenDisplayTitle as desktopGetSpecimenDisplayTitle } from '@main/local-storage';
import { RECOMMENDED_MODEL_IDS as SHARED_RECOMMENDED_MODEL_IDS } from '@shared/model-catalog';
import {
  DEFAULT_MODELS as SHARED_DEFAULT_MODELS,
  FALLBACK_MODELS as SHARED_FALLBACK_MODELS,
  type Specimen
} from '@shared/types';

const CORE_SRC_DIR = resolve('packages/core/src');

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    if (statSync(fullPath).isDirectory()) {
      results.push(...listTsFiles(fullPath));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      results.push(fullPath);
    }
  }
  return results;
}

const originalTimeoutDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
const originalAnyDescriptor = Object.getOwnPropertyDescriptor(AbortSignal, 'any');

afterEach(() => {
  vi.useRealTimers();
  if (originalTimeoutDescriptor) {
    Object.defineProperty(AbortSignal, 'timeout', originalTimeoutDescriptor);
  } else {
    delete (AbortSignal as { timeout?: unknown }).timeout;
  }
  if (originalAnyDescriptor) {
    Object.defineProperty(AbortSignal, 'any', originalAnyDescriptor);
  } else {
    delete (AbortSignal as { any?: unknown }).any;
  }
});

describe('@max-scope/core Hermes compatibility', () => {
  it('contains zero node:* imports, process.env, or Buffer references in packages/core/src', () => {
    const files = listTsFiles(CORE_SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      if (
        /from\s+['"]node:/.test(content) ||
        /\bimport\s+['"]node:/.test(content) ||
        /require\s*\(\s*['"]node:/.test(content) ||
        /import\s*\(\s*['"]node:/.test(content)
      ) {
        violations.push(`${file}: contains node:* import`);
      }
      if (/\bprocess\.env\b/.test(content)) {
        violations.push(`${file}: references process.env`);
      }
      if (/\bBuffer\b/.test(content)) {
        violations.push(`${file}: references Buffer`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('times out postJson after 45s using AbortController even when AbortSignal.timeout is undefined', async () => {
    vi.useFakeTimers();
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true
    });
    Object.defineProperty(AbortSignal, 'any', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          },
          { once: true }
        );
      });
    }) as unknown as typeof fetch;

    const promise = postJson(
      fetchMock,
      'https://example.test/api',
      { body: '{}' },
      { apiKey: 'sk-test-1234', providerLabel: 'Test Provider', model: 'test-model' }
    );
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AIProviderError',
      code: 'NETWORK_ERROR'
    });

    await vi.advanceTimersByTimeAsync(45_000);
    await assertion;
    await expect(promise).rejects.toBeInstanceOf(AIProviderError);
  });

  it('forwards external init.signal aborts without AbortSignal.any', async () => {
    vi.useFakeTimers();
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true
    });
    Object.defineProperty(AbortSignal, 'any', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const externalController = new AbortController();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(Object.assign(new Error('External abort'), { name: 'AbortError' }));
          },
          { once: true }
        );
      });
    }) as unknown as typeof fetch;

    const promise = postJson(
      fetchMock,
      'https://example.test/api',
      { body: '{}', signal: externalController.signal },
      { apiKey: 'sk-test-1234', providerLabel: 'Test Provider', model: 'test-model' }
    );
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AIProviderError',
      code: 'NETWORK_ERROR'
    });

    externalController.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out postJson when response.json() stalls after headers arrive', async () => {
    vi.useFakeTimers();
    Object.defineProperty(AbortSignal, 'timeout', {
      value: undefined,
      configurable: true,
      writable: true
    });
    Object.defineProperty(AbortSignal, 'any', {
      value: undefined,
      configurable: true,
      writable: true
    });

    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      const signal = init?.signal;
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          new Promise<unknown>((_resolve, reject) => {
            signal?.addEventListener(
              'abort',
              () => {
                reject(Object.assign(new Error('Body aborted'), { name: 'AbortError' }));
              },
              { once: true }
            );
          }),
        text: () => Promise.resolve('')
      } as unknown as Response);
    }) as unknown as typeof fetch;

    const promise = postJson(
      fetchMock,
      'https://example.test/api',
      { body: '{}' },
      { apiKey: 'sk-test-1234', providerLabel: 'Test Provider', model: 'test-model' }
    );
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AIProviderError',
      code: 'NETWORK_ERROR'
    });

    await vi.advanceTimersByTimeAsync(45_000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('re-exports matching constants, stubs, and specimen helpers with desktop modules', () => {
    expect(CORE_DEFAULT_MODELS).toEqual(SHARED_DEFAULT_MODELS);
    expect(CORE_FALLBACK_MODELS).toEqual(SHARED_FALLBACK_MODELS);
    expect(CORE_RECOMMENDED_MODEL_IDS).toEqual(SHARED_RECOMMENDED_MODEL_IDS);

    expect(CloudStorageStub).toBe(CloudStorageProvider);
    expect(HostedAIStub).toBe(HostedAIProvider);
    expect(desktopGetSpecimenDisplayTitle).toBe(coreGetSpecimenDisplayTitle);

    const hiddenSpecimen: Specimen = {
      id: 'spec-1',
      type: 'photo',
      fileName: 'a.jpg',
      mimeType: 'image/jpeg',
      width: 640,
      height: 480,
      createdAt: '2026-12-25T00:00:00.000Z',
      title: 'Mystery Slide',
      notes: '',
      chatHistory: [],
      questLinks: [],
      aiAnalysis: {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        ageLevel: '6-9',
        title: 'Table Salt',
        identification: 'Sodium chloride',
        confidence: 'high',
        summary: 'Shiny cubes',
        coolFacts: [],
        lookCloser: [],
        revealed: false,
        analyzedAt: '2026-12-25T00:00:00.000Z'
      }
    };
    expect(coreGetSpecimenDisplayTitle(hiddenSpecimen)).toBe('Mystery Specimen');
  });
});
