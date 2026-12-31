import type { LoggerService } from '@nestjs/common';
import pino, { type Logger } from 'pino';

const SENSITIVE_KEY_RE =
  /(password|secret|token|apikey|api_key|authorization|cookie|privatekey|private_key|refresh|idtoken|id_token|signature)/i;

/**
 * Deeply redacts credentials and secrets from structured log payloads,
 * mirroring `@kineticflux/logger`'s key-based credential scrubbing.
 */
export function redactSecrets(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      ...(process.env.NODE_ENV !== 'production' ? { stack: value.stack } : {}),
    };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_RE.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactSecrets(v, seen);
    }
  }
  return out;
}

export class AppLogger implements LoggerService {
  private readonly logger: Logger;

  constructor(service = 'max-scope-svc') {
    const isDev = process.env.NODE_ENV === 'development';
    this.logger = pino({
      level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
      base: { service },
      ...(isDev
        ? {
            transport: {
              target: 'pino-pretty',
              options: { colorize: true, translateTime: 'SYS:standard' },
            },
          }
        : {}),
    });
  }

  log(message: unknown, context?: string): void {
    this.logger.info({ context }, String(redactSecrets(message)));
  }

  error(message: unknown, trace?: string, context?: string): void {
    this.logger.error(
      { context, ...(trace ? { trace } : {}) },
      String(redactSecrets(message)),
    );
  }

  warn(message: unknown, context?: string): void {
    this.logger.warn({ context }, String(redactSecrets(message)));
  }

  debug(message: unknown, context?: string): void {
    this.logger.debug({ context }, String(redactSecrets(message)));
  }

  verbose(message: unknown, context?: string): void {
    this.logger.trace({ context }, String(redactSecrets(message)));
  }
}
