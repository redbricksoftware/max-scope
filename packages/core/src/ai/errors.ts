import { AIProviderError } from '../errors';

const REQUEST_TIMEOUT_MS = 45_000;

const MODEL_NOT_FOUND_PATTERN =
  /model\b.*(?:not found|does not exist|unavailable|not supported)|unknown model|invalid model/i;

const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH'
]);

export interface RequestContext {
  apiKey: string;
  providerLabel: string;
  model: string;
}

export function scrubSecret(text: string, apiKey: string): string {
  if (!text) return '';
  let result = text;
  const variants = new Set<string>();
  const trimmed = apiKey.trim();
  if (apiKey.length >= 4) variants.add(apiKey);
  if (trimmed.length >= 4) {
    variants.add(trimmed);
    variants.add(encodeURIComponent(trimmed));
  }
  for (const secret of variants) {
    result = result.split(secret).join('[REDACTED]');
  }
  return result;
}

function extractErrorDetail(bodyText: string, apiKey: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';

  let message = trimmed;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      if (record.error && typeof record.error === 'object') {
        const inner = record.error as Record<string, unknown>;
        if (typeof inner.message === 'string') message = inner.message;
      } else if (typeof record.error === 'string') {
        message = record.error;
      } else if (typeof record.message === 'string') {
        message = record.message;
      }
    }
  } catch {
    // Plain-text error body; keep as-is before scrubbing.
  }

  const scrubbed = scrubSecret(message, apiKey).replace(/\s+/g, ' ').trim();
  return scrubbed.length > 200 ? `${scrubbed.slice(0, 197)}...` : scrubbed;
}

export function mapHttpError(
  status: number,
  bodyText: string,
  ctx: RequestContext
): AIProviderError {
  const detail = extractErrorDetail(bodyText, ctx.apiKey);
  const safeModel = scrubSecret(ctx.model, ctx.apiKey);

  if (status === 401 || status === 403) {
    return new AIProviderError(
      `${ctx.providerLabel} rejected your API key. Please check your key in Settings.`,
      { code: 'INVALID_KEY', status }
    );
  }

  if (status === 429) {
    return new AIProviderError(
      `${ctx.providerLabel} rate limit reached. Please wait a moment and try again.`,
      { code: 'RATE_LIMITED', status }
    );
  }

  if (status === 404 || (status === 400 && MODEL_NOT_FOUND_PATTERN.test(detail))) {
    return new AIProviderError(
      `${ctx.providerLabel} could not find the model "${safeModel}". Check your model name in Settings.`,
      { code: 'INVALID_MODEL', status }
    );
  }

  const message = detail
    ? `${ctx.providerLabel} request failed (${status}): ${detail}`
    : `${ctx.providerLabel} request failed (${status}). Please try again.`;

  return new AIProviderError(message, { code: 'PROVIDER_ERROR', status });
}

function isNetworkFailure(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; cause?: unknown; message?: unknown };
    if (typeof record.code === 'string' && NETWORK_ERROR_CODES.has(record.code)) {
      return true;
    }
    if (
      typeof record.message === 'string' &&
      /fetch failed|network|offline|enotfound|econnrefused|econnreset|etimedout/i.test(
        record.message
      )
    ) {
      return true;
    }
    if (record.cause && record.cause !== error) {
      return isNetworkFailure(record.cause);
    }
  }
  return false;
}

function isTimeoutFailure(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const name = (error as { name?: unknown }).name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      return true;
    }
  }
  return false;
}

export function mapRequestError(error: unknown, ctx: RequestContext): AIProviderError {
  if (error instanceof AIProviderError) {
    const scrubbed = scrubSecret(error.message, ctx.apiKey);
    if (scrubbed === error.message) return error;
    return new AIProviderError(scrubbed, { code: error.code, status: error.status });
  }

  if (isTimeoutFailure(error)) {
    return new AIProviderError(
      'The AI request timed out. Check your internet connection and try again.',
      { code: 'NETWORK_ERROR' }
    );
  }

  if (isNetworkFailure(error)) {
    return new AIProviderError(
      `Could not reach ${ctx.providerLabel}. Check your internet connection and try again.`,
      { code: 'NETWORK_ERROR' }
    );
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const scrubbed = scrubSecret(rawMessage, ctx.apiKey).trim();
  return new AIProviderError(
    scrubbed
      ? `${ctx.providerLabel} error: ${scrubbed}`
      : `${ctx.providerLabel} encountered an unexpected error.`,
    { code: 'PROVIDER_ERROR' }
  );
}

export function assertApiKey(apiKey: string, providerLabel: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    throw new AIProviderError(
      `No ${providerLabel} API key is configured. Add one in Settings to use AI discovery.`,
      { code: 'MISSING_KEY' }
    );
  }
  return trimmed;
}

async function requestJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  ctx: RequestContext
): Promise<unknown> {
  assertApiKey(ctx.apiKey, ctx.providerLabel);

  // Hermes-safe timeout using AbortController + setTimeout (avoids AbortSignal.timeout/any).
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  const externalSignal = init.signal;
  const abortFromExternal = (): void => {
    if (externalSignal && externalSignal.reason !== undefined) {
      controller.abort(externalSignal.reason);
    } else {
      controller.abort();
    }
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      abortFromExternal();
    } else {
      externalSignal.addEventListener('abort', abortFromExternal, { once: true });
    }
  }

  try {
    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      throw mapRequestError(error, ctx);
    }

    if (!response.ok) {
      let bodyText = '';
      try {
        bodyText = await response.text();
      } catch (error) {
        if (controller.signal.aborted) {
          throw mapRequestError(error, ctx);
        }
        bodyText = '';
      }
      throw mapHttpError(response.status, bodyText, ctx);
    }

    try {
      return await response.json();
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof Error && error.name === 'AbortError')
      ) {
        throw mapRequestError(error, ctx);
      }
      const detail = error instanceof Error ? scrubSecret(error.message, ctx.apiKey) : 'Invalid JSON';
      throw new AIProviderError(
        `${ctx.providerLabel} returned an unreadable response (${detail}).`,
        { code: 'PROVIDER_ERROR', status: response.status }
      );
    }
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', abortFromExternal);
  }
}

export async function postJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  ctx: RequestContext
): Promise<unknown> {
  return requestJson(fetchImpl, url, { ...init, method: init.method ?? 'POST' }, ctx);
}

export async function getJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  ctx: RequestContext
): Promise<unknown> {
  return requestJson(fetchImpl, url, { ...init, method: 'GET' }, ctx);
}

export async function runConnectionCheck(
  action: () => Promise<void>,
  ctx: RequestContext
): Promise<{ ok: boolean; error?: string }> {
  try {
    await action();
    return { ok: true };
  } catch (error) {
    const mapped = mapRequestError(error, ctx);
    return { ok: false, error: scrubSecret(mapped.message, ctx.apiKey) };
  }
}
