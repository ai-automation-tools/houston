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
  const sid = operatorSid();
  const r = spawnSync(path.join(sys32(), 'icacls.exe'), [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) throw new Error(`could not restrict ${dir} to the operator: ${r.error?.message ?? (r.stdout + r.stderr).trim()}`);
}

/** @type {string | undefined} */
let sid;
/** The operator's SID: whoever runs this process. @returns {string} */
function operatorSid() {
  if (sid) return sid;
  const who = spawnSync(path.join(sys32(), 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
  const found = /"(S-1-[\d-]+)"/.exec(who.stdout ?? '')?.[1];
  if (!found) throw new Error(`could not read the operator's SID: ${who.error?.message ?? who.stderr}`);
  return (sid = found);
}

/**
 * Whether a folder's owner may hold a Core folder: the operator, SYSTEM, or Administrators (a folder
 * made from an elevated prompt). Anyone else owns its access list whatever the Core writes to it,
 * so a folder made first by another account is refused, not restricted (HOU-SEC-007).
 * @param {string} owner the owner's SID @param {string} operator
 */
export const trustedOwner = (owner, operator) => [operator, 'S-1-5-18', 'S-1-5-32-544'].includes(owner);

/**
 * The Core's own folders outside its data folder (ProgramData session and quarantine roots, skills,
 * profiles): each made if missing, refused if someone else owns it, then restricted to the operator
 * and SYSTEM once, like the data folder. A container still reaches the folders a session is granted:
 * the SDK sets those itself (checked 2026-12-10 with a contained Node session under a restricted root).
 * @param {string[]} dirs
 * @throws {Error} naming a folder someone else owns, or one that can't be read or restricted
 */
export function secureRoots(dirs) {
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });
  if (process.platform === 'win32') {
    // One PowerShell for all of them: Node can't read a folder's owner.
    // .NET, not Get-Acl: a PSModulePath inherited from PowerShell 7 keeps Windows PowerShell from loading its module.
    const script = "$env:HOUSTON_DIRS -split '\\|' | ForEach-Object { ([IO.DirectoryInfo]$_).GetAccessControl('Owner').GetOwner([Security.Principal.SecurityIdentifier]).Value }";
    const { PSModulePath: _drop, ...env } = process.env;
    const r = spawnSync(path.join(sys32(), 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, env: { ...env, HOUSTON_DIRS: dirs.join('|') } });
    const owners = (r.stdout ?? '').trim().split(/\r?\n/);
    if (r.status !== 0 || owners.length !== dirs.length) throw new Error(`could not read who owns the Core's folders: ${r.error?.message ?? (r.stderr || r.stdout).trim()}`);
    const me = operatorSid();
    dirs.forEach((d, i) => {
      if (!trustedOwner(owners[i], me)) throw new Error(`${d} belongs to ${owners[i]}, not you, SYSTEM or Administrators, so the Core won't use it: delete it from an elevated prompt, or set HOUSTON_SESSION_TEMP to a folder of yours`);
    });
  }
  for (const d of dirs) secureDirOnce(d);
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
