// The shells the terminal panel can start. Each profile is a fixed executable with
// fixed arguments; the renderer names a profile and nothing else, so no message can
// start a shell with chosen arguments (AGENTS.md's terminal rule).

import path from 'node:path';

const join = path.win32.join;

/**
 * @typedef {{ id: string, label: string, file: string, args: string[], powershell: boolean, distro?: string }} Shell
 */

/**
 * The shells installed on this machine, PowerShell 7 first when it's there.
 * @param {Record<string, string | undefined>} env process.env
 * @param {(file: string) => boolean} exists
 * @param {string[]} [distros] WSL distributions, from parseWslList; each becomes `wsl.exe -d <name>`
 * @param {(file: string) => string | null} [onPath] a program's full path from PATH's absolute entries (main's onPath)
 * @returns {Shell[]}
 */
export function shellProfiles(env, exists, distros = [], onPath = () => null) {
  const pf = env.ProgramFiles || 'C:/Program Files';
  const win = env.SystemRoot || 'C:/Windows';
  const candidates = [
    { id: 'pwsh', label: 'PowerShell 7', files: [join(pf, 'PowerShell/7/pwsh.exe')], args: ['-NoLogo'], powershell: true },
    { id: 'powershell', label: 'Windows PowerShell', files: [join(win, 'System32/WindowsPowerShell/v1.0/powershell.exe')], args: ['-NoLogo'], powershell: true },
    { id: 'cmd', label: 'Command Prompt', files: [join(win, 'System32/cmd.exe')], args: [], powershell: false },
    {
      id: 'git-bash',
      label: 'Git Bash',
      files: [join(pf, 'Git/bin/bash.exe'), ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs/Git/bin/bash.exe')] : [])],
      args: ['--login', '-i'],
      powershell: false,
    },
  ];
  /** @type {Shell[]} */
  const found = [];
  for (const { files, ...rest } of candidates) {
    const file = files.find(exists);
    if (file) found.push({ ...rest, file });
  }
  // Nothing at the usual paths: PowerShell from PATH's absolute entries. Never a bare name, which
  // Windows looks up in the starting folder (often a workspace repo) first; with none on PATH the
  // usual path stays, and the terminal fails to start rather than run a stray powershell.exe.
  if (!found.length) {
    const file = onPath('powershell.exe') ?? join(win, 'System32/WindowsPowerShell/v1.0/powershell.exe');
    found.push({ id: 'powershell', label: 'Windows PowerShell', file, args: ['-NoLogo'], powershell: true });
  }
  const wsl = join(win, 'System32/wsl.exe');
  for (const distro of distros) found.push({ id: `wsl:${distro}`, label: `${distro} (WSL)`, file: wsl, args: ['-d', distro], powershell: false, distro });
  return found;
}

/**
 * The distributions in `wsl.exe -l -q` output, Docker Desktop's own left out. Only plain
 * names pass, since each becomes an argument of a fixed profile.
 * @param {Buffer | string} out UTF-16 as wsl.exe writes it, or UTF-8 when WSL_UTF8 is set
 * @returns {string[]}
 */
export function parseWslList(out) {
  const text = typeof out === 'string' ? out : out.toString(out.includes(0) ? 'utf16le' : 'utf8');
  return text.split(/\r?\n/).map((l) => l.replace(/^\uFEFF/, '').trim())
    .filter((l) => /^[\w.-]{1,64}$/.test(l) && !l.startsWith('docker-desktop'));
}

/**
 * The shell a managed run (terminal_run) starts: the first PowerShell, with the fixed run
 * script (shared/runs.js) instead of an interactive prompt, so the session ends with the
 * command and its exit code is the result. The command comes in through the environment.
 * @param {Shell[]} profiles
 * @param {string} script RUN_SCRIPT
 * @returns {Shell}
 */
export function runShell(profiles, script) {
  const ps = profiles.find((p) => p.powershell) || profiles[0];
  return { ...ps, args: ['-NoLogo', '-Command', script] };
}

/**
 * The profile a terminal asks for by id, or the default (the first) for anything else.
 * @param {Shell[]} profiles
 * @param {unknown} id
 */
export function pickShell(profiles, id) {
  return profiles.find((p) => p.id === id) || profiles[0];
}

/**
 * xterm's `windowsPty` for the ConPTY terminals use (node-pty with its bundled conpty.dll), or
 * null off Windows. With it, xterm reflows its buffer on a resize as ConPTY reflows its own,
 * so the two agree on where the cursor is (#23 in the 2026-12-03 live test, as VS Code does).
 * @param {string} platform process.platform
 * @param {string} release os.release(), like 10.0.26100
 * @returns {{ backend: 'conpty', buildNumber: number } | null}
 */
export function conptyInfo(platform, release) {
  if (platform !== 'win32') return null;
  return { backend: 'conpty', buildNumber: Number(String(release).split('.')[2]) || 0 };
}
