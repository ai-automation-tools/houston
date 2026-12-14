// Ends a process the app started together with everything it started: npm starts cmd,
// which starts node, and a run's PowerShell starts whatever the command runs. Only ever
// called with a pid the app got back from spawning, while that process still runs.

import { execFile, execFileSync } from 'node:child_process';
import path from 'node:path';

const TASKKILL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
/** At shutdown, the longest the app waits for taskkill. */
const SHUTDOWN_KILL_MS = 5000;

/**
 * @param {number | undefined} pid
 * @returns {boolean} false off Windows or without a pid: the caller kills it its own way
 */
export function killTree(pid) {
  if (process.platform !== 'win32' || !pid) return false;
  execFile(TASKKILL, ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => {});
  return true;
}

/**
 * At shutdown: end several process trees with one taskkill, which goes on past a pid
 * that's already gone, waiting at most SHUTDOWN_KILL_MS. Off Windows, kills nothing.
 * @param {number[]} pids
 * @returns {boolean} false off Windows: the caller kills them its own way
 */
export function killTreesSync(pids) {
  if (process.platform !== 'win32') return false;
  if (!pids.length) return true;
  const args = [...pids.flatMap((p) => ['/pid', String(p)]), '/t', '/f'];
  try { execFileSync(TASKKILL, args, { stdio: 'ignore', windowsHide: true, timeout: SHUTDOWN_KILL_MS }); } catch { /* some already gone */ }
  return true;
}
