import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Builds the Content Security Policy header for the Electron renderer.
 * Production disallows inline scripts and external network connections.
 * Dev permits localhost/127.0.0.1 HTTP + WebSocket connections for Vite HMR.
 */
export function buildCspHeader(isDev: boolean): string {
  if (isDev) {
    return [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' http://localhost:* http://127.0.0.1:*",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' maxscope-media: data: blob:",
      "media-src 'self' maxscope-media: blob:",
      "font-src 'self' data:",
      "connect-src 'self' http://localhost:* ws://localhost:* http://127.0.0.1:* ws://127.0.0.1:*",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'"
    ].join('; ');
  }

  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' maxscope-media: data: blob:",
    "media-src 'self' maxscope-media: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

/**
 * Returns whether an in-window navigation to `targetUrl` is permitted.
 * In dev mode, only navigations matching `devServerUrl`'s origin are allowed.
 * In production, only `file:` URLs targeting `prodIndexPath` are allowed.
 */
export function isAllowedAppNavigation(
  targetUrl: string,
  options: { devServerUrl?: string; prodIndexPath?: string } = {}
): boolean {
  let parsedTarget: URL;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {
    return false;
  }

  if (options.devServerUrl) {
    try {
      const parsedDev = new URL(options.devServerUrl);
      return parsedTarget.origin === parsedDev.origin;
    } catch {
      return false;
    }
  }

  if (parsedTarget.protocol !== 'file:') {
    return false;
  }

  if (!options.prodIndexPath) {
    return true;
  }

  try {
    return resolve(fileURLToPath(parsedTarget)) === resolve(options.prodIndexPath);
  } catch {
    return false;
  }
}

/**
 * Creates a window-open handler that denies all child Electron windows and only
 * forwards valid `http:` / `https:` URLs to the system browser.
 */
export function createWindowOpenHandler(
  openExternal: (url: string) => void
): (details: { url: string }) => { action: 'deny' } {
  return ({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        openExternal(parsed.toString());
      }
    } catch {
      // Ignore malformed URLs and keep popup denied.
    }
    return { action: 'deny' };
  };
}

/**
 * Creates a session permission handler that grants only video-only media access
 * (no microphone or non-media permissions).
 */
export function createMediaPermissionHandler(): (
  _webContents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
  details?: unknown
) => void {
  return (_webContents, permission, callback, details) => {
    if (permission !== 'media') {
      callback(false);
      return;
    }
    const mediaTypes =
      typeof details === 'object' &&
      details !== null &&
      'mediaTypes' in details &&
      Array.isArray((details as { mediaTypes?: unknown }).mediaTypes)
        ? (details as { mediaTypes: unknown[] }).mediaTypes
        : [];
    if (mediaTypes.includes('audio')) {
      callback(false);
      return;
    }
    callback(mediaTypes.length === 0 || mediaTypes.every((type) => type === 'video'));
  };
}
