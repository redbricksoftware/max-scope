import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  createSignHandler,
  isWindowsSigningEnabled
} = require('../../build/win-sign.cjs') as {
  createSignHandler: (options?: {
    spawnSync?: (
      cmd: string,
      args: string[],
      opts: { stdio: string; env: NodeJS.ProcessEnv }
    ) => { status?: number | null; error?: NodeJS.ErrnoException };
    env?: NodeJS.ProcessEnv;
    scriptPath?: string;
    logger?: { log: (msg: string) => void };
  }) => (configuration: { path?: string }) => Promise<void>;
  isWindowsSigningEnabled: (env?: NodeJS.ProcessEnv) => boolean;
};

describe('win-sign helper', () => {
  describe('isWindowsSigningEnabled', () => {
    it('returns true for WINDOWS_SIGNING=on', () => {
      expect(isWindowsSigningEnabled({ WINDOWS_SIGNING: 'on' })).toBe(true);
    });

    it('returns true for BK_WINDOWS_SIGNING=on', () => {
      expect(isWindowsSigningEnabled({ BK_WINDOWS_SIGNING: 'on' })).toBe(true);
    });

    it('returns false when unset or off', () => {
      expect(isWindowsSigningEnabled({})).toBe(false);
      expect(isWindowsSigningEnabled({ WINDOWS_SIGNING: 'off' })).toBe(false);
      expect(isWindowsSigningEnabled({ BK_WINDOWS_SIGNING: 'false' })).toBe(false);
      expect(isWindowsSigningEnabled({ WINDOWS_SIGNING: 'true' })).toBe(false);
    });
  });

  describe('createSignHandler', () => {
    it('skips signing and does not spawn when disabled', async () => {
      const spawnSync = vi.fn();
      const logger = { log: vi.fn() };
      const sign = createSignHandler({ spawnSync, env: {}, logger });

      await sign({ path: 'C:\\dist\\Max-Scope.exe' });

      expect(spawnSync).not.toHaveBeenCalled();
      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('skipping C:\\dist\\Max-Scope.exe')
      );
    });

    it('invokes pwsh with sign-windows.ps1 when enabled', async () => {
      const spawnSync = vi.fn().mockReturnValue({ status: 0 });
      const env = { WINDOWS_SIGNING: 'on' };
      const sign = createSignHandler({
        spawnSync,
        env,
        scriptPath: 'C:\\repo\\scripts\\sign-windows.ps1'
      });

      await sign({ path: 'C:\\dist\\Max-Scope-0.1.0-Setup.exe' });

      expect(spawnSync).toHaveBeenCalledTimes(1);
      expect(spawnSync).toHaveBeenCalledWith(
        'pwsh',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          'C:\\repo\\scripts\\sign-windows.ps1',
          '-Mode',
          'sign',
          '-Path',
          'C:\\dist\\Max-Scope-0.1.0-Setup.exe'
        ],
        { stdio: 'inherit', env }
      );
    });

    it('falls back to powershell.exe when pwsh is missing (ENOENT)', async () => {
      const enoent = Object.assign(new Error('spawn pwsh ENOENT'), { code: 'ENOENT' });
      const spawnSync = vi
        .fn()
        .mockReturnValueOnce({ error: enoent })
        .mockReturnValueOnce({ status: 0 });

      const sign = createSignHandler({
        spawnSync,
        env: { BK_WINDOWS_SIGNING: 'on' },
        scriptPath: 'C:\\repo\\scripts\\sign-windows.ps1'
      });

      await sign({ path: 'C:\\dist\\Max-Scope.exe' });

      expect(spawnSync).toHaveBeenCalledTimes(2);
      expect(spawnSync.mock.calls[0][0]).toBe('pwsh');
      expect(spawnSync.mock.calls[1][0]).toBe('powershell.exe');
    });

    it('throws when signing exits with a non-zero status', async () => {
      const spawnSync = vi.fn().mockReturnValue({ status: 1 });
      const sign = createSignHandler({
        spawnSync,
        env: { WINDOWS_SIGNING: 'on' },
        scriptPath: 'C:\\repo\\scripts\\sign-windows.ps1'
      });

      await expect(sign({ path: 'C:\\dist\\Max-Scope.exe' })).rejects.toThrow(
        /exit code 1/
      );
    });

    it('throws when spawn fails with a non-ENOENT error', async () => {
      const spawnSync = vi
        .fn()
        .mockReturnValue({ error: Object.assign(new Error('permission denied'), { code: 'EACCES' }) });
      const sign = createSignHandler({
        spawnSync,
        env: { WINDOWS_SIGNING: 'on' },
        scriptPath: 'C:\\repo\\scripts\\sign-windows.ps1'
      });

      await expect(sign({ path: 'C:\\dist\\Max-Scope.exe' })).rejects.toThrow(
        /Failed to run pwsh: permission denied/
      );
    });

    it('throws when configuration.path is missing', async () => {
      const sign = createSignHandler({ env: {} });
      await expect(sign({})).rejects.toThrow(/Missing configuration\.path/);
    });
  });
});
