// Stop All's words and its out-of-band check (SEC-10). Main does the stopping; this says what
// happened, and tells a Core process from any other by its command line.

/** How long the window waits on the Core's stop.all before ending the Core itself (HOU-SEC-005). */
export const STOP_ALL_DEADLINE_MS = 5000;

/**
 * True for the Core's own command line: node running this checkout's `core\main.js`, as the
 * logon task (scripts/Register-HoustonCore.ps1) and the smoke run start it. A pid in
 * control.json is ended only when its command line passes, so a reused pid is left alone.
 * @param {unknown} cmd
 */
export const isCoreCommandLine = (cmd) => typeof cmd === 'string' && /[\\/]core[\\/]main\.js(?=["\s]|$)/i.test(cmd);

/**
 * @typedef {{ stopped: number, paused?: number } | { forced: true } | { error: string }} StopAllResult
 */

/**
 * What Stop All did, in one message: the toast, the banner on the Agents tab and the tray's
 * notification all say the same (HOU-UX-011).
 * @param {StopAllResult} r
 */
export function stopAllText(r) {
  if ('error' in r) return `Stop All: ${r.error}`;
  if ('forced' in r) {
    return "Stop All: the Core didn't answer in 5 s, so Houston ended it, and every agent session and container with it. "
      + 'Standing grants were not paused: pause them on the Integrations tab once the Core runs again.';
  }
  const n = r.stopped;
  const head = n ? `Stop All: stopped ${n} agent session${n === 1 ? '' : 's'}.` : 'Stop All: no agent session was running.';
  // Paused standing grants stay paused until the operator resumes each one, so say so.
  const paused = r.paused ? ` Paused ${r.paused} standing grant${r.paused === 1 ? '' : 's'}: no scheduled run starts until you resume it on the Integrations tab.` : '';
  return head + paused;
}
