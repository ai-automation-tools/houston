// HOU-PERF-004: the terminal ring buffer, eager trim (before) against lazy trim (after).
// Pure Node, no Electron: 100 MB of output in 4 KB chunks through each, the total time and
// the peak heap. Run: node --expose-gc spikes/output-buffer-bench.mjs

import { appendOutput, OUTPUT_MAX_CHARS } from '../src/shared/output.js';

const TOTAL = 100 * 1024 * 1024;
const CHUNK = 'x'.repeat(4095) + '\n';

/** The buffer as it was before: cut to `max` on every chunk once full. */
const eager = (/** @type {string} */ buffer, /** @type {string} */ data, max = OUTPUT_MAX_CHARS) => {
  const next = buffer + data;
  return next.length > max ? next.slice(-max) : next;
};

/** @param {string} name @param {(b: string, d: string) => string} append */
function run(name, append) {
  globalThis.gc?.();
  let buf = '';
  let peak = 0;
  const t0 = performance.now();
  for (let n = 0; n < TOTAL; n += CHUNK.length) {
    buf = append(buf, CHUNK);
    // Flatten the rope as a read would, so both pay for the copy they cause.
    buf.charCodeAt(0);
    if ((n / CHUNK.length) % 256 === 0) peak = Math.max(peak, process.memoryUsage().heapUsed);
  }
  const ms = performance.now() - t0;
  console.log(`${name.padEnd(6)} ${ms.toFixed(0).padStart(6)} ms  peak heap ${(peak / 1048576).toFixed(1)} MB  final ${buf.length} chars`);
}

run('eager', eager);
run('lazy', appendOutput);
