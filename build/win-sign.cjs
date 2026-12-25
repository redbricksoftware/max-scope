'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

/**
 * Returns true when Windows code signing is explicitly enabled.
 * Accepts WINDOWS_SIGNING=on (preferred) or BK_WINDOWS_SIGNING=on (Barkhausen convention).
 */
function isWindowsSigningEnabled(env = process.env) {
  return env.WINDOWS_SIGNING === 'on' || env.BK_WINDOWS_SIGNING === 'on';
}

function defaultScriptPath() {
  return path.resolve(__dirname, '../scripts/sign-windows.ps1');
}

/**
 * Creates an electron-builder custom Windows `sign` handler backed by scripts/sign-windows.ps1
 * (Azure Artifact Signing / Microsoft Trusted Signing via Azure CLI OIDC).
 */
function createSignHandler(options = {}) {
  const spawnImpl = options.spawnSync || spawnSync;
  const env = options.env || process.env;
  const scriptPath = options.scriptPath || defaultScriptPath();
  const logger = options.logger || console;

  return async function signWindowsFile(configuration) {
    const filePath = configuration && configuration.path;
    if (!filePath) {
      throw new Error('[win-sign] Missing configuration.path');
    }

    if (!isWindowsSigningEnabled(env)) {
      logger.log(
        `[win-sign] Windows signing disabled (set WINDOWS_SIGNING=on to enable); skipping ${filePath}`
      );
      return;
    }

    const args = [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      scriptPath,
      '-Mode',
      'sign',
      '-Path',
      filePath
    ];

    const shells = ['pwsh', 'powershell.exe'];
    let lastError = null;

    for (let i = 0; i < shells.length; i++) {
      const shell = shells[i];
      const result = spawnImpl(shell, args, {
        stdio: 'inherit',
        env
      });

      if (result.error) {
        if (result.error.code === 'ENOENT' && i < shells.length - 1) {
          lastError = result.error;
          continue;
        }
        throw new Error(`[win-sign] Failed to run ${shell}: ${result.error.message}`);
      }

      if (result.status !== 0) {
        throw new Error(
          `[win-sign] ${shell} signing failed for ${filePath} (exit code ${result.status ?? 'unknown'})`
        );
      }

      return;
    }

    throw new Error(
      `[win-sign] Could not find PowerShell (pwsh or powershell.exe): ${lastError ? lastError.message : 'unknown error'}`
    );
  };
}

const sign = createSignHandler();

module.exports = sign;
module.exports.default = sign;
module.exports.sign = sign;
module.exports.isWindowsSigningEnabled = isWindowsSigningEnabled;
module.exports.createSignHandler = createSignHandler;
