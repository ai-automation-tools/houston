// Repeated events folded into one a minute (HOU-SEC-015). A process that hammers the gateway's
// port or the Control API with a bad token, or a session that floods approval cards, would
// otherwise write an fsync'd audit event per try and push real evidence out under the log cap.
// The first event for a key is written at once; the rest in its window are counted, and one
// more event with `repeated: <count>` is written when the window closes.

export const WINDOW_MS = 60_000;

/**
 * @param {(event: any) => unknown} append the audit log's
 * @param {{ windowMs?: number }} [opts]
 */
export function createThrottle(append, { windowMs = WINDOW_MS } = {}) {
  /** @type {Map<string, { event: any, count: number, timer: NodeJS.Timeout }>} */
  const open = new Map();
  /** @param {string} key */
  const close = (key) => {
    const o = open.get(key);
    if (!o) return;
    open.delete(key);
    clearTimeout(o.timer);
    if (!o.count) return;
    const reasons = [...(o.event.decision?.reasons ?? []), `${o.count} more like this in ${Math.round(windowMs / 1000)} s`];
    append({ ...o.event, repeated: o.count, decision: { ...o.event.decision, reasons } });
  };
  return {
    /**
     * Write `event`, or count it when one with the same key was written in this window.
     * @param {string} key @param {any} event
     * @returns {boolean} whether it was written now
     */
    event(key, event) {
      const o = open.get(key);
      if (o) { o.count++; o.event = event; return false; }
      append(event);
      const timer = setTimeout(() => close(key), windowMs);
      timer.unref?.();
      open.set(key, { event, count: 0, timer });
      return true;
    },
    /** Write every count still open (the Core is stopping, or a session ended). @param {string} [prefix] only keys that start with it */
    flush(prefix = '') {
      for (const k of [...open.keys()]) if (k.startsWith(prefix)) close(k);
    },
  };
}
