// Who is listening on an http MCP server's loopback port (HOU-SEC-019). An http registration's env
// goes out as request headers, an Authorization with a vault secret say, on the first request. If
// Houston's server isn't running, any program, another local account's included, can bind that
// port and take them. So before connecting, the Core asks Windows which processes listen on the
// port and refuses unless each one runs as this user.
// ponytail: checked once per connect, so a process that binds the port between the check and the
// request still gets it; a challenge only the real server can answer closes that, if it matters.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/**
 * Each process listening on the port: its pid, image name, and whether its owner is this user
 * (false when Windows won't say, as for another account's process).
 * @param {number} port @returns {Promise<{ pid: number, name: string | null, same: boolean }[]>}
 */
export async function listeners(port) {
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$ids = @(Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
ConvertTo-Json -Compress -Depth 3 -InputObject @($ids | ForEach-Object {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$_"
  $sid = $null
  if ($p) { try { $sid = (Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid -ErrorAction Stop).Sid } catch {} }
  @{ pid = [int]$_; name = $(if ($p) { $p.Name } else { $null }); same = ($null -ne $sid -and $sid -eq $me) }
})`;
  const { stdout } = await run(ps, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 30_000 });
  const out = JSON.parse(stdout.trim() || '[]');
  return Array.isArray(out) ? out : [out];
}

/**
 * Why credentials must not go to this address, or null when every listener on its port runs as
 * this user. Off Windows (the Core is Windows only) there is nothing to ask, so null.
 * @param {string} url a loopbackUrl() address
 * @param {{ list?: typeof listeners, platform?: string }} [o]
 * @returns {Promise<string | null>}
 */
export async function listenerProblem(url, { list = listeners, platform = process.platform } = {}) {
  if (platform !== 'win32') return null;
  const port = Number(new URL(url).port || 80);
  let found;
  try { found = await list(port); } catch (e) { return `Windows wouldn't say which process listens on port ${port} (${/** @type {Error} */ (e).message.split('\n')[0]})`; }
  if (!found.length) return `nothing is listening on port ${port}`;
  const other = found.filter((l) => !l.same);
  if (!other.length) return null;
  return `port ${port} is held by ${other.map((l) => `${l.name ?? 'a process'} (pid ${l.pid})`).join(', ')}, which doesn't run as you, so its headers aren't sent`;
}
