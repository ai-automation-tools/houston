// The built-in Project Hub's timing and health rules (ADR-005), from Hub's server. Pure, so
// they run under `node --test`; src/main/projecthub/engine.js applies them.

/** A watcher burst waits at least this long, so one save that touches several files is one scan. */
export const SCAN_DEBOUNCE_MS = 2_500;
const GAP_MIN = 30_000;
const GAP_MAX = 600_000;
const GAP_FACTOR = 4;

/**
 * How long after a scan ends the next one may start: four times the last scan's length,
 * between 30 s and 10 min, so a large library is scanning under a fifth of the time while a
 * small one still refreshes quickly. (Hub measured 53 scans in 92 minutes on a 138k-node
 * tree before this.)
 * @param {number | undefined} lastScanMs
 */
export function scanGap(lastScanMs) {
  const ms = Number.isFinite(lastScanMs) && /** @type {number} */ (lastScanMs) > 0 ? /** @type {number} */ (lastScanMs) : 0;
  return Math.min(GAP_MAX, Math.max(GAP_MIN, ms * GAP_FACTOR));
}

/**
 * How long a scan may run before its worker is ended and started again (HOU-PERF-003): five
 * minutes, or four times the last scan on a library that takes longer.
 * @param {number | undefined} lastScanMs
 */
export function scanDeadline(lastScanMs) {
  return Math.max(300_000, 4 * (Number.isFinite(lastScanMs) && /** @type {number} */ (lastScanMs) > 0 ? /** @type {number} */ (lastScanMs) : 0));
}
/** A settings or file call waits this long, plus any scan ahead of it in the worker. */
export const CALL_TIMEOUT_MS = 30_000;

/** The first scan may take this long before the engine counts as stalled. */
export const WARMING_MS = 180_000;
/** Read failures across the last three scans past which something is wrong (a descriptor leak looks like this). */
export const RECENT_ERRORS_MAX = 300;

/**
 * The engine's health, as Hub's /api/health judged it: ready once a scan is in, warming
 * for the first three minutes, stalled after that; and not ok when the last three scans
 * failed to read too many files, or the last scan failed outright.
 * @param {{ scanned: boolean, startedAt: number, recentErrors: number, lastError: string }} s
 * @param {number} now
 * @returns {{ ok: boolean, state: string }}
 */
export function engineHealth(s, now) {
  const warming = !s.scanned && now - s.startedAt < WARMING_MS;
  if (!s.scanned && s.lastError) return { ok: false, state: s.lastError };
  const state = s.scanned ? 'ready' : warming ? 'warming' : 'stalled';
  return { ok: s.recentErrors < RECENT_ERRORS_MAX && (s.scanned || warming), state };
}
