// Open a path in VS Code, reveal it in Explorer, or open it with its default app. From
// Project Hub's open-native.mjs (MIT, see LICENSE beside this file), with Houston's rules for
// a child process: Windows PowerShell by its full path, never a bare name looked up in the
// current folder first, and an environment without the app's own secrets (childEnv).
// The path is always one the scanner resolved from a node id (worker.js `open`).

import { execFile } from 'node:child_process';
import path from 'node:path';

/** The fixed scripts. The path travels as data in the child's environment, never as command text. */
export const OPEN_SCRIPTS = {
  code: "& code --goto $env:HUB_OPEN_PATH; if ($LASTEXITCODE) { exit $LASTEXITCODE }",
  reveal: "Start-Process -FilePath explorer.exe -ArgumentList ('/select,\"' + $env:HUB_OPEN_PATH + '\"') -ErrorAction Stop",
  default: 'Start-Process -FilePath $env:HUB_OPEN_PATH -ErrorAction Stop',
};

/**
 * @param {string} file the resolved path
 * @param {'code' | 'reveal' | 'default'} mode
 * @param {{ powershell: string, env: Record<string, string | undefined>, execute?: typeof execFile }} opts
 *   powershell: Windows PowerShell's full path; env: the child's environment (childEnv)
 * @returns {Promise<void>}
 */
export function launchNative(file, mode, { powershell, env, execute = execFile }) {
  if (!Object.hasOwn(OPEN_SCRIPTS, mode)) return Promise.reject(new Error('unsupported destination'));
  const command = "$ErrorActionPreference = 'Stop'; " + OPEN_SCRIPTS[mode];
  return new Promise((resolve, reject) => {
    execute(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
      // Hub ids are posix; `explorer /select,` ignores a forward-slash path and opens Documents.
      { windowsHide: true, timeout: 30000, env: { ...env, HUB_OPEN_PATH: path.win32.normalize(file) } },
      (err) => (err ? reject(new Error('The launch request failed. Check the file association or that VS Code is installed on PATH.')) : resolve()));
  });
}
