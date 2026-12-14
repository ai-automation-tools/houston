// How long a toast stays up, and a timer that pauses while the pointer or focus is on it
// (HOU-UX-016). No DOM here, so it's tested; the toast itself is in renderer/sidebar.js.

/**
 * Milliseconds a toast stays up, or null for one that waits to be closed: an error, or a
 * result that mustn't vanish unread (Stop All's).
 * @param {{ error?: boolean, sticky?: boolean, action?: boolean }} opts
 */
export const toastMs = ({ error = false, sticky = false, action = false }) => (error || sticky ? null : action ? 10_000 : 6000);

/**
 * Runs `fn` once `ms` of unpaused time has passed. `pause()` stops the clock, `resume()`
 * starts it again with what was left, `cancel()` drops it.
 * @param {() => void} fn
 * @param {number} ms
 * @param {{ later?: (fn: () => void, ms: number) => unknown, clear?: (t: any) => void, now?: () => number }} [deps]
 */
export function pausableTimer(fn, ms, { later = setTimeout, clear = clearTimeout, now = Date.now } = {}) {
  let left = ms;
  let startedAt = 0;
  /** @type {unknown} */
  let t = null;
  let done = false;
  const start = () => {
    if (done || t !== null) return;
    startedAt = now();
    t = later(() => { done = true; t = null; fn(); }, left);
  };
  start();
  return {
    pause() {
      if (t === null) return;
      clear(t);
      t = null;
      left = Math.max(0, left - (now() - startedAt));
    },
    resume: start,
    cancel() { if (t !== null) clear(t); t = null; done = true; },
  };
}
