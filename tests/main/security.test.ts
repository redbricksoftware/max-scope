import { describe, expect, it, vi } from 'vitest';
import { pathToFileURL } from 'node:url';
import {
  buildCspHeader,
  createMediaPermissionHandler,
  createWindowOpenHandler,
  isAllowedAppNavigation
} from '@main/security';

describe('main/security', () => {
  describe('buildCspHeader', () => {
    it('returns strict production CSP disallowing inline scripts and external connect-src', () => {
      const csp = buildCspHeader(false);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).not.toContain('localhost');
      expect(csp).toContain("img-src 'self' maxscope-media: data: blob:");
      expect(csp).toContain("media-src 'self' maxscope-media: blob:");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
    });

    it('allows Vite HMR localhost/127.0.0.1 HTTP and WS only in dev mode', () => {
      const csp = buildCspHeader(true);
      expect(csp).toContain('http://localhost:*');
      expect(csp).toContain('ws://localhost:*');
      expect(csp).toContain('http://127.0.0.1:*');
      expect(csp).toContain('ws://127.0.0.1:*');
      expect(csp).toContain("object-src 'none'");
    });
  });

  describe('isAllowedAppNavigation', () => {
    it('allows only matching origin in dev mode', () => {
      expect(
        isAllowedAppNavigation('http://localhost:5173/index.html', {
          devServerUrl: 'http://localhost:5173'
        })
      ).toBe(true);
      expect(
        isAllowedAppNavigation('http://localhost:9999/evil', {
          devServerUrl: 'http://localhost:5173'
        })
      ).toBe(false);
      expect(
        isAllowedAppNavigation('https://example.com', {
          devServerUrl: 'http://localhost:5173'
        })
      ).toBe(false);
      expect(
        isAllowedAppNavigation('http://localhost:5173', {
          devServerUrl: 'not-a-url'
        })
      ).toBe(false);
    });

    it('allows only the bundled file URL in production mode', () => {
      const indexPath = '/Applications/Max-Scope/out/renderer/index.html';
      const indexUrl = pathToFileURL(indexPath).toString();
      const otherUrl = pathToFileURL('/etc/passwd').toString();

      expect(isAllowedAppNavigation(indexUrl, { prodIndexPath: indexPath })).toBe(true);
      expect(isAllowedAppNavigation(otherUrl, { prodIndexPath: indexPath })).toBe(false);
      expect(isAllowedAppNavigation('https://example.com', { prodIndexPath: indexPath })).toBe(
        false
      );
      expect(isAllowedAppNavigation('javascript:alert(1)', { prodIndexPath: indexPath })).toBe(
        false
      );
      expect(isAllowedAppNavigation('data:text/html,hi', { prodIndexPath: indexPath })).toBe(false);
      expect(isAllowedAppNavigation('not-a-valid-url', { prodIndexPath: indexPath })).toBe(false);
      expect(isAllowedAppNavigation(indexUrl)).toBe(true);
    });
  });

  describe('createWindowOpenHandler', () => {
    it('opens only http/https externally and always returns deny', () => {
      const openExternal = vi.fn();
      const handler = createWindowOpenHandler(openExternal);

      expect(handler({ url: 'https://example.com/docs' })).toEqual({ action: 'deny' });
      expect(openExternal).toHaveBeenCalledWith('https://example.com/docs');

      expect(handler({ url: 'http://example.com/help' })).toEqual({ action: 'deny' });
      expect(openExternal).toHaveBeenCalledWith('http://example.com/help');

      openExternal.mockClear();
      expect(handler({ url: 'javascript:alert(1)' })).toEqual({ action: 'deny' });
      expect(handler({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' });
      expect(handler({ url: 'maxscope-media://file/a.jpg' })).toEqual({ action: 'deny' });
      expect(handler({ url: 'not a url' })).toEqual({ action: 'deny' });
      expect(openExternal).not.toHaveBeenCalled();
    });
  });

  describe('createMediaPermissionHandler', () => {
    it('permits video-only or unspecified media requests and denies audio and other permissions', () => {
      const handler = createMediaPermissionHandler();
      const check = (permission: string, details?: { mediaTypes?: unknown }): boolean => {
        let granted = false;
        handler({}, permission, (val) => {
          granted = val;
        }, details);
        return granted;
      };

      expect(check('media', { mediaTypes: ['video'] })).toBe(true);
      expect(check('media', { mediaTypes: [] })).toBe(true);
      expect(check('media')).toBe(true);
      expect(check('media', { mediaTypes: ['audio'] })).toBe(false);
      expect(check('media', { mediaTypes: ['video', 'audio'] })).toBe(false);
      expect(check('media', { mediaTypes: ['screen'] })).toBe(false);
      expect(check('notifications')).toBe(false);
      expect(check('geolocation')).toBe(false);
    });
  });
});
