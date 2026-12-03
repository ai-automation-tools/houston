// Houston's Project Hub worker thread (ADR-005). It loads Hub's scanner, which answers
// main's { fresh, touched } scan requests and { mount } / { unmount } root changes itself
// (see the end of scan.mjs), and it runs the file watcher that used to live in Hub's server.
// A change goes to main as { changed, touched }; main decides when to scan. Nothing here
// runs on Houston's main thread, so a cold scan never freezes the window.

import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import { DOT_OK, NOISE_FILE, ROOTS, SKIP_DIRS, USER_RUNTIMES, posix } from './scan.mjs';

/**
 * Whether a raw watcher event is noise: build output, virtualenvs, git internals, dot
 * folders Hub doesn't index, logs, or a bare directory event (Windows reports the parent
 * folder alongside the file, and a real change always fires a file-named event too).
 * From Hub's server (hub.mjs `ignoreWatchEvent`).
 * @param {string} dir
 * @param {string | null | undefined} name
 */
export function ignoreWatchEvent(dir, name) {
  if (!name) return true;
  const parts = posix(String(name)).split('/');
  if (parts.some((p) => SKIP_DIRS.has(p) || p === '.git' || (p.startsWith('.') && !DOT_OK.has(p)))) return true;
  if (NOISE_FILE.test(parts[parts.length - 1])) return true;
  try { return fs.statSync(path.join(dir, String(name))).isDirectory(); } catch { return false; } // gone or unreadable: a real change
}

/** @type {Map<string, fs.FSWatcher>} folder -> watcher, so a folder removed in Settings stops being watched */
const watchers = new Map();

/** @param {string} dir */
function watchDir(dir) {
  // A folder that isn't there (an agent CLI that isn't installed) is skipped quietly, as Hub did.
  if (watchers.has(dir) || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return;
  try {
    watchers.set(dir, fs.watch(dir, { recursive: true, persistent: false }, (_event, name) => {
      if (ignoreWatchEvent(dir, name)) return;
      parentPort?.postMessage({ changed: posix(String(name)), touched: posix(path.join(dir, String(name))).toLowerCase() });
    }));
  } catch (err) {
    console.warn(`[projecthub] can't watch ${dir}: ${err instanceof Error ? err.message : err}`);
  }
}

if (parentPort) {
  // Every root, and only the agent CLIs' artifact folders (~/.claude as a whole churns on every session).
  for (const dir of [...ROOTS.map((r) => r.dir), ...USER_RUNTIMES.flatMap((rt) => rt.dirs.map((d) => `${rt.dir}/${d}`))]) watchDir(dir);
  parentPort.on('message', (m) => {
    if (m?.mount?.dir) watchDir(m.mount.dir);
    if (typeof m?.unmount === 'string') {
      watchers.get(m.unmount)?.close();
      watchers.delete(m.unmount);
    }
  });
}
