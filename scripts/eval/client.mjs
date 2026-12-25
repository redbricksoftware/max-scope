const TERMINAL_RUN_STATUSES = new Set(['COMPLETED', 'FAILED', 'ABORTED']);

export class EvalSvcHttpError extends Error {
  constructor(message, { status, method, path, body } = {}) {
    super(message);
    this.name = 'EvalSvcHttpError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.body = body;
  }
}

async function parseErrorBody(res) {
  const text = await res.text().catch(() => '');
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function formatErrorMessage(method, path, status, body) {
  if (body && typeof body === 'object') {
    const raw = body.message ?? body.error;
    if (Array.isArray(raw)) {
      return `${method} ${path} failed (${status}): ${raw.join('; ')}`;
    }
    if (typeof raw === 'string' && raw.trim()) {
      return `${method} ${path} failed (${status}): ${raw}`;
    }
  }
  if (typeof body === 'string' && body.trim()) {
    return `${method} ${path} failed (${status}): ${body.slice(0, 300)}`;
  }
  return `${method} ${path} failed (${status})`;
}

/**
 * Zero-dependency ESM client matching the @redbricksoftware/eval-svc-sdk v0.1.0 wire contract.
 */
export class EvalSvcClient {
  constructor({
    baseUrl = 'http://localhost:3002',
    token,
    userId,
    timeoutMs = 30_000,
    fetchImpl = globalThis.fetch
  } = {}) {
    if (!baseUrl || typeof baseUrl !== 'string') {
      throw new Error('EvalSvcClient requires a non-empty baseUrl');
    }
    if (typeof fetchImpl !== 'function') {
      throw new Error('EvalSvcClient requires a fetch implementation');
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token || undefined;
    this.userId = userId || undefined;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  buildUrl(path, query) {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, String(v));
        }
      }
    }
    return url.toString();
  }

  buildHeaders({ skipAuth = false, hasBody = false } = {}) {
    const headers = { Accept: 'application/json' };
    if (hasBody) headers['Content-Type'] = 'application/json';
    if (!skipAuth && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (!skipAuth && this.userId) {
      headers['X-Kf-User-Id'] = this.userId;
    }
    return headers;
  }

  async request(method, path, { query, body, skipAuth = false } = {}) {
    const url = this.buildUrl(path, query);
    const hasBody = body !== undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    let res;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers: this.buildHeaders({ skipAuth, hasBody }),
        ...(hasBody ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) {
      const errBody = await parseErrorBody(res);
      throw new EvalSvcHttpError(formatErrorMessage(method, path, res.status, errBody), {
        status: res.status,
        method,
        path,
        body: errBody
      });
    }

    if (res.status === 204) return undefined;
    const text = await res.text();
    if (!text) return undefined;
    return JSON.parse(text);
  }

  health() {
    return this.request('GET', '/healthz', { skipAuth: true });
  }

  getCatalogModels() {
    return this.request('GET', '/catalog/models');
  }

  getSettings() {
    return this.request('GET', '/settings');
  }

  uploadAttachment({ filename, mimeType, dataBase64 }) {
    const payload = {
      mimeType,
      dataBase64
    };
    if (filename) {
      payload.filename = filename;
    }
    return this.request('POST', '/attachments', { body: payload });
  }

  listTestCases({ tags, search, evalType, enabledOnly, limit, cursor } = {}) {
    return this.request('GET', '/test-cases', {
      query: {
        tags: Array.isArray(tags) && tags.length > 0 ? tags.join(',') : undefined,
        search,
        evalType,
        enabledOnly: enabledOnly ? 'true' : undefined,
        limit,
        cursor
      }
    });
  }

  async listAllTestCases({ tags, enabledOnly, limit = 100 } = {}) {
    const items = [];
    let cursor;
    do {
      const page = await this.listTestCases({ tags, enabledOnly, limit, cursor });
      items.push(...(page.items ?? []));
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return items;
  }

  createTestCase(dto) {
    return this.request('POST', '/test-cases', { body: dto });
  }

  updateTestCase(id, dto) {
    return this.request('PATCH', `/test-cases/${encodeURIComponent(id)}`, { body: dto });
  }

  triggerRun(testCaseId) {
    return this.request('POST', `/test-cases/${encodeURIComponent(testCaseId)}/run`);
  }

  getRun(runId) {
    return this.request('GET', `/runs/${encodeURIComponent(runId)}`);
  }

  listRunCells(runId) {
    return this.request('GET', `/runs/${encodeURIComponent(runId)}/cells`);
  }

  async waitForRun(
    runId,
    { pollIntervalMs = 1500, timeoutMs = 600_000, onPoll, sleepImpl } = {}
  ) {
    const sleep = sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const run = await this.getRun(runId);
      if (onPoll) onPoll(run);
      if (TERMINAL_RUN_STATUSES.has(run.status)) {
        const page = await this.listRunCells(runId);
        return { run, cells: page.items ?? [] };
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for run ${runId} after ${timeoutMs}ms (last status: ${run.status})`);
      }
      await sleep(pollIntervalMs);
    }
  }

  getSuiteSummary(tag) {
    return this.request('GET', '/suites/summary', { query: { tag } });
  }
}
