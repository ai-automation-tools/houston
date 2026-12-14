// Terminal output as an agent should read it: the escape sequences ConPTY writes
// resolved into plain text, and the last N lines. The main process keeps the raw
// output of each session in a capped buffer.
//
// A one-line cell model: text overwrites from the cursor's column, and the cursor moves
// that PSReadLine uses to redraw the line being typed (absolute column, erase line,
// cursor back) land on that line. ponytail: rows are ignored, so a redraw that moves
// to another row overwrites the current line; a real screen grid would be exact.

export const OUTPUT_MAX_CHARS = 200_000;
export const READ_LINES_MAX = 500;

// CSI with its parameters and final byte, OSC (titles, hyperlinks), other escapes,
// line ends, or a run of plain text.
const TOKEN = /\x1b\[([0-?]*)[ -/]*([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*[0-~]|\r|\n|[^\x1b\r\n]+/g;
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

/**
 * Raw bytes from the pty as plain text.
 * @param {string} raw
 */
export function cleanOutput(raw) {
  /** @type {string[]} */
  const lines = [];
  /** @type {string[]} */
  let cur = [];
  let col = 0;
  for (const m of raw.matchAll(TOKEN)) {
    const t = m[0];
    if (m[2] !== undefined) {
      const n = m[1].split(';').map((p) => Number(p) || 0);
      if (m[2] === 'H' || m[2] === 'f') col = Math.max(0, (n[1] || 1) - 1);
      else if (m[2] === 'G') col = Math.max(0, (n[0] || 1) - 1);
      else if (m[2] === 'C') col += n[0] || 1;
      else if (m[2] === 'D') col = Math.max(0, col - (n[0] || 1));
      else if (m[2] === 'K') {
        if (n[0] === 2) cur = [];
        else if (n[0] === 1) cur.fill(' ', 0, Math.min(col, cur.length));
        else cur.length = Math.min(cur.length, col);
      }
    } else if (t === '\r') col = 0;
    else if (t === '\n') { lines.push(cur.join('')); cur = []; col = 0; }
    else if (t[0] !== '\x1b') {
      for (const ch of t.replace(CONTROL, '')) {
        while (cur.length < col) cur.push(' ');
        cur[col++] = ch;
      }
    }
  }
  lines.push(cur.join(''));
  return lines.join('\n');
}

/**
 * The last `n` lines of cleaned text, trailing blank lines dropped.
 * @param {string} text
 * @param {number} n
 */
export function lastLines(text, n) {
  const lines = text.split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.slice(-n).join('\n');
}

/**
 * The buffer with `data` appended, keeping the newest `max` characters. It trims lazily:
 * the buffer grows to 1.5 × `max` before it's cut back to `max`, so a noisy terminal costs
 * one copy per `max / 2` characters, not one per chunk. Read it through `tailOutput()`.
 * @param {string} buffer
 * @param {string} data
 * @param {number} [max]
 */
export function appendOutput(buffer, data, max = OUTPUT_MAX_CHARS) {
  const next = buffer + data;
  return next.length > max * 1.5 ? next.slice(-max) : next;
}

/**
 * The newest `max` characters of a buffer `appendOutput()` keeps.
 * @param {string} buffer
 * @param {number} [max]
 */
export function tailOutput(buffer, max = OUTPUT_MAX_CHARS) {
  return buffer.length > max ? buffer.slice(-max) : buffer;
}

/** How long a terminal's output waits to go out with what follows it, and how much it holds before it goes at once. */
export const BATCH_MS = 8;
export const BATCH_MAX_CHARS = 64 * 1024;

/**
 * Collects a terminal's output chunks and hands them on together, so a noisy build sends the
 * renderer one IPC message every few milliseconds instead of one per chunk. Order is kept per
 * terminal; `flush(id)` sends one terminal's now (before its exit), `flush()` sends all.
 * @param {(id: number, data: string) => void} send
 * @param {{ ms?: number, max?: number, later?: (fn: () => void, ms: number) => unknown, cancel?: (t: any) => void }} [opts]
 */
export function outputBatcher(send, { ms = BATCH_MS, max = BATCH_MAX_CHARS, later = setTimeout, cancel = clearTimeout } = {}) {
  /** @type {Map<number, string>} */
  const pending = new Map();
  /** @type {unknown} */
  let timer = null;
  /** @param {number} [id] */
  const flush = (id) => {
    for (const [k, data] of id === undefined ? [...pending] : pending.has(id) ? [[id, /** @type {string} */ (pending.get(id))]] : []) {
      pending.delete(/** @type {number} */ (k));
      send(/** @type {number} */ (k), /** @type {string} */ (data));
    }
    if (!pending.size && timer !== null) { cancel(timer); timer = null; }
  };
  return {
    /** @param {number} id @param {string} data */
    push(id, data) {
      const next = (pending.get(id) ?? '') + data;
      pending.set(id, next);
      if (next.length >= max) flush(id);
      else timer ??= later(() => { timer = null; flush(); }, ms);
    },
    flush,
    /** Drop a terminal's unsent output: its tab is gone. @param {number} id */
    drop(id) { pending.delete(id); },
  };
}
