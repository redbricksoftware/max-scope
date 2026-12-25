import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

export const ALLOWED_ENV_KEYS = new Set([
  'EVAL_SVC_URL',
  'EVAL_INTERNAL_TOKEN',
  'EVAL_SVC_TOKEN',
  'EVAL_USER_ID',
  'MAX_SCOPE_WORKSPACE',
  'EVAL_MODELS'
]);

export function expandTilde(filePath) {
  const value = String(filePath ?? '').trim();
  if (value.startsWith('~/')) {
    return resolve(homedir(), value.slice(2));
  }
  return resolve(value);
}

/**
 * Parses KEY=VALUE lines strictly as data (never sourced/eval'd).
 * Supports blank lines, # comments, optional `export ` prefix, surrounding quotes, and `=` inside values.
 */
export function parseEnvFileContent(text) {
  const out = {};
  const lines = String(text ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const normalized = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eqIdx = normalized.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = normalized.slice(0, eqIdx).trim();
    if (!ALLOWED_ENV_KEYS.has(key)) continue;

    let value = normalized.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    if (value) {
      out[key] = value;
    }
  }

  return out;
}

/**
 * Reads an env file if present. When `required` is true, throws if the file does not exist.
 */
export function readEnvFile(filePath, { required = false } = {}) {
  const resolved = expandTilde(filePath);
  if (!existsSync(resolved)) {
    if (required) {
      throw new Error(`Env file not found: ${resolved}`);
    }
    return {};
  }
  return parseEnvFileContent(readFileSync(resolved, 'utf8'));
}
