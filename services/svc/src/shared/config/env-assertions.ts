const RECOGNIZED_NODE_ENVS = new Set(['development', 'test', 'staging', 'production']);

/**
 * Mirrors kineticflux SVC-SEC-133: fail fast if NODE_ENV is unrecognized or unset
 * in deployed contexts so security assertions never silently invert.
 */
export function assertRecognizedNodeEnv(env = process.env): string {
  const value = (env.NODE_ENV ?? 'development').trim().toLowerCase();
  if (!RECOGNIZED_NODE_ENVS.has(value)) {
    throw new Error(
      `FATAL: Unrecognized NODE_ENV="${env.NODE_ENV}". Expected one of: ${Array.from(RECOGNIZED_NODE_ENVS).join(', ')}.`,
    );
  }
  return value;
}

export function isProductionLike(env = process.env): boolean {
  const value = (env.NODE_ENV ?? '').trim().toLowerCase();
  return value === 'production' || value === 'staging';
}

export function assertSecretStrength(
  name: string,
  value: string | undefined,
  env = process.env,
): void {
  if (!isProductionLike(env)) return;
  if (!value || value.trim().length < 32) {
    throw new Error(`FATAL: ${name} must be set and at least 32 characters in production/staging.`);
  }
  if (/dev-|change-in-production|placeholder/i.test(value)) {
    throw new Error(`FATAL: ${name} contains an insecure default value in production/staging.`);
  }
}

export function assertProductionSecrets(env = process.env): void {
  if (!isProductionLike(env)) return;
  assertSecretStrength('JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET, env);
  assertSecretStrength('JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET, env);
  assertSecretStrength('OAUTH_STATE_SECRET', env.OAUTH_STATE_SECRET, env);
  if (!env.CORS_ALLOWED_ORIGINS?.trim()) {
    throw new Error('FATAL: CORS_ALLOWED_ORIGINS must be explicitly set in production/staging.');
  }
  if (!env.TRUST_PROXY?.trim()) {
    throw new Error('FATAL: TRUST_PROXY must be explicitly set in production/staging.');
  }
  if (!env.DATABASE_URL?.trim()) {
    throw new Error('FATAL: DATABASE_URL must be explicitly set in production/staging.');
  }
}

export function resolveCorsOrigins(env = process.env): string[] {
  const raw = env.CORS_ALLOWED_ORIGINS?.trim();
  if (raw) {
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (isProductionLike(env)) {
    throw new Error('FATAL: CORS_ALLOWED_ORIGINS must be set in production/staging.');
  }
  return ['http://localhost:5173', 'http://127.0.0.1:5173'];
}

export function resolveTrustProxy(raw: string | undefined, prodLike: boolean): number | boolean {
  if (!raw || !raw.trim()) {
    if (prodLike) {
      throw new Error('FATAL: TRUST_PROXY must be configured in production/staging.');
    }
    return 1;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'false' || normalized === '0') return false;
  if (normalized === 'true') return true;
  const parsed = Number.parseInt(normalized, 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid TRUST_PROXY value: "${raw}".`);
  }
  return parsed;
}
