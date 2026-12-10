// Folder access lists: kept apart from main.js so the app can use them without loading the Core.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const sys32 = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');

/**
 * Make the data folder the operator's alone: inherited entries removed, full control for the
 * operator and SYSTEM. The Control API's token is in it, so this is what keeps the API
 * operator-only. Inherited entries can name other local accounts: on the dev machine a
 * CodexSandboxUsers group could read %LOCALAPPDATA% (2026-11-12). Entries set directly on a
 * folder the operator chose (HOUSTON_CORE_DATA) are kept: someone put them there on purpose.
 *
 * @param {string} dir
 * @throws {Error} when the folder can't be restricted
 */
export function secureDir(dir) {
  if (process.platform !== 'win32') return fs.chmodSync(dir, 0o700);
  const who = spawnSync(path.join(sys32(), 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const sid = /"(S-1-[\d-]+)"/.exec(who.stdout ?? '')?.[1];
  if (!sid) throw new Error(`could not read the operator's SID: ${who.error?.message ?? who.stderr}`);
  const r = spawnSync(path.join(sys32(), 'icacls.exe'), [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`could not restrict ${dir} to the operator: ${r.error?.message ?? (r.stdout + r.stderr).trim()}`);
}

/** Whether icacls output lists an inherited entry, `(I)`, so the folder isn't yet the operator's alone. @param {string} text */
export const hasInherited = (text) => /:\(I\)/.test(text);

/**
 * secureDir, only while the folder still inherits access. The app's folder holds Chromium's
 * caches, and restricting it rewrites every file's access list, so it is done once, not at every start.
 * @param {string} dir
 * @returns {boolean} whether it restricted the folder
 * @throws {Error} when the folder can't be read or restricted
 */
export function secureDirOnce(dir) {
  if (process.platform === 'win32') {
    const r = spawnSync(path.join(sys32(), 'icacls.exe'), [dir], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`could not read ${dir}'s access list: ${r.error?.message ?? (r.stdout + r.stderr).trim()}`);
    if (!hasInherited(r.stdout)) return false;
  }
  secureDir(dir);
  return true;
}
