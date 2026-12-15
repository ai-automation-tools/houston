// Stop All (SEC-10): end every session the Core runs. The hotkey, the tray and the toolbar button
// all land here, in the main process; the tray needs no page, so it works with the window hung.
// A Core that doesn't answer in STOP_ALL_DEADLINE_MS is ended with its whole process tree, which
// ends every container it runs (HOU-SEC-005). Split from main.js (HOU-ARCH-001).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { dataDir as coreDataDir } from '../../core/client.js';
import { childEnv } from './env.js';
import { STOP_ALL_DEADLINE_MS, isCoreCommandLine, stopAllText } from '../shared/stopall.js';

const execFileAsync = promisify(execFile);
const KILL_TIMEOUT_MS = 10_000;

/** @typedef {import('../shared/stopall.js').StopAllResult} StopAllResult */

/**
 * @param {{
 *   core: { call: (method: string, params?: object, timeoutMs?: number) => Promise<any> },
 *   send: (channel: string, ...args: unknown[]) => void,
 *   hidden: () => boolean,
 *   notify: (body: string) => void,
 *   log: (line: string) => void,
 *   controlFile?: () => string,
 *   run?: (file: string, args: string[]) => Promise<{ stdout: string }>,
 *   systemRoot?: string,
 * }} deps `hidden`: the window can't show the result, so a Windows notification does (HOU-UX-011)
 * @returns {() => Promise<StopAllResult>}
 */
export function createStopAll({
  core, send, hidden, notify, log,
  controlFile = () => path.join(coreDataDir(), 'control.json'),
  run = (file, args) => execFileAsync(file, args, { env: childEnv(process.env), windowsHide: true, timeout: KILL_TIMEOUT_MS }),
  systemRoot = process.env.SystemRoot ?? 'C:\\Windows',
}) {
  const sys = path.join(systemRoot, 'System32');

  /**
   * The out-of-band path: end the Core process control.json names, and every process under it (its
   * containers' brokers and what runs in them), with taskkill. Only when that pid's command line is
   * the Core's (isCoreCommandLine), so a reused pid is never touched; another app's containers aren't under it.
   * @returns {Promise<StopAllResult>}
   */
  const endCore = async () => {
    try {
      const { pid } = JSON.parse(fs.readFileSync(controlFile(), 'utf8'));
      if (!Number.isInteger(pid) || pid <= 0) throw new Error('control.json names no pid');
      const { stdout } = await run(path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]);
      if (!isCoreCommandLine(stdout.trim())) throw new Error(`process ${pid} isn't the Core, so nothing was ended`);
      await run(path.join(sys, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F']);
      log(`${new Date().toISOString()} stop-all no answer in ${STOP_ALL_DEADLINE_MS} ms, ended the Core (pid ${pid}) and its process tree\n`);
      return { forced: true };
    } catch (e) {
      return { error: `the Core didn't answer in 5 s, and ending it failed: ${/** @type {Error} */ (e).message}` };
    }
  };

  return async () => {
    /** @type {StopAllResult} */
    let r;
    try {
      r = await core.call('stop.all', {}, STOP_ALL_DEADLINE_MS);
    } catch (e) {
      const err = /** @type {Error & { code?: string }} */ (e);
      r = err.code === 'ENOENT' ? { error: 'The Houston Core is not running, so no agent session is either.' }
        : err.code === 'ETIMEDOUT' ? await endCore()
          : { error: err.message };
    }
    send('agents:stopped', r);
    send('agents:changed');
    if (hidden()) notify(stopAllText(r));
    return r;
  };
}
