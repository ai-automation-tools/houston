// Houston's Project Hub worker thread (ADR-005). It loads Hub's scanner, which answers
// main's { fresh, touched } scan requests and { mount } / { unmount } root changes itself
// (see the end of scan.mjs), and it runs the file watcher that used to live in Hub's server.
// A change goes to main as { changed, touched }; main decides when to scan. Main's other
// requests ({ call }: what Hub's /api/scan-settings, /api/roots, /api/file and /api/open
// did) are answered by `calls` below. Nothing here runs on Houston's main thread, so a cold
// scan never freezes the window.

import fs from 'node:fs';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';
import {
  CONFIG, CONFIG_FILE, DOT_OK, IMAGE_WARN, NOISE_FILE, PROJECTS, ROOTS, SHARED_ROOTS, SKIP_DIRS, USER_RUNTIMES,
  answerCalls, countImages, kindOfFile, mountSharedRoot, posix, resolveId, safeIsDir, unmountSharedRoot,
  validateNewRoot, validateScanDepth, writeScanDepth, writeSharedRoots,
} from './scan.mjs';
import { docMeta, md2html } from './markdown.mjs';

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

/** @param {string} dir */
function unwatchDir(dir) {
  watchers.get(dir)?.close();
  watchers.delete(dir);
}

/** A node id the scanner maps inside its roots (Hub's resolveId, links followed), or a refusal. @param {unknown} id */
function inRoots(id) {
  const abs = typeof id === 'string' && id ? resolveId.real(id) : null;
  if (!abs) throw new Error("That isn't in a folder Project Hub shows.");
  return abs;
}

/**
 * Main's requests, each answered in scan.mjs's queue (answerCalls) so none changes the roots
 * under a running scan. Main has checked each one (src/shared/hubsettings.js); these are
 * Hub's own checks, as its server made them. A folder change is saved to the config after
 * it's made here, and undone if the save fails, so the file and the scanner never disagree.
 * @type {Record<string, (c: any) => unknown>}
 */
export const calls = {
  settings: () => ({
    folders: SHARED_ROOTS.map((r) => ({ name: r.name, dir: r.dir })),
    defaultDepth: CONFIG.maxDepth,
    workspaces: PROJECTS.map((p) => ({ name: p.name, maxDepth: p.maxDepth ?? null, effectiveDepth: p.maxDepth ?? CONFIG.maxDepth })),
  }),
  addRoot: ({ name, dir, force }) => {
    const root = validateNewRoot({ name, dir }, ROOTS, safeIsDir);
    // A photo library is the one kind of folder that makes every scan slow: ask first.
    if (force !== true && countImages(root.dir) > IMAGE_WARN) {
      return { ask: `${root.name} holds more than ${IMAGE_WARN.toLocaleString('en-US')} images. Project Hub lists every file on each scan, so a photo library makes scans and the sidebar slow.` };
    }
    mountSharedRoot(root);
    try { writeSharedRoots(CONFIG_FILE, SHARED_ROOTS); } catch {
      unmountSharedRoot(root.dir);
      throw new Error("Couldn't save Project Hub's config.");
    }
    watchDir(root.dir);
    return { ok: true };
  },
  removeRoot: ({ name }) => {
    const root = SHARED_ROOTS.find((r) => r.name === name);
    if (!root) throw new Error('Project Hub has no folder by that name.');
    unmountSharedRoot(root.dir);
    try { writeSharedRoots(CONFIG_FILE, SHARED_ROOTS); } catch {
      mountSharedRoot(root);
      throw new Error("Couldn't save Project Hub's config.");
    }
    unwatchDir(root.dir);
    return { ok: true };
  },
  // The scanner reads each depth as it walks, so the next scan uses the new one.
  scanDepth: ({ workspace, maxDepth }) => {
    const project = workspace === undefined ? null : PROJECTS.find((p) => p.name === workspace);
    if (workspace !== undefined && !project) throw new Error('Not a workspace Project Hub lists.');
    if (!project || maxDepth !== null) validateScanDepth(maxDepth);
    writeScanDepth(project ? project.configFile : CONFIG_FILE, maxDepth);
    if (project) project.maxDepth = maxDepth;
    else CONFIG.maxDepth = maxDepth;
    return { ok: true };
  },
  // A file as HTML, as Hub's viewer showed it: Markdown rendered and sanitized, anything else escaped.
  file: ({ id }) => {
    const abs = inRoots(id);
    if (['pdf', 'image'].includes(kindOfFile(abs))) throw new Error("That's a binary file.");
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { throw new Error('That file is gone.'); }
    if (/\.md$/i.test(abs)) return { html: md2html(text), meta: docMeta(text) };
    return { html: `<pre class="code"><code>${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] ?? c)}</code></pre>` };
  },
  // The path behind an id, for main to open: never a path main or the renderer named.
  open: ({ id }) => {
    const abs = inRoots(id);
    if (!fs.existsSync(abs)) throw new Error('That path no longer exists.');
    return abs;
  },
};

if (parentPort) {
  answerCalls((/** @type {{ fn: string, args: Record<string, unknown> }} */ c) => {
    const fn = Object.hasOwn(calls, c.fn) ? calls[c.fn] : null;
    if (!fn) throw new Error(`Project Hub can't ${c.fn}`);
    return fn(c.args ?? {});
  });
  // Every root, and only the agent CLIs' artifact folders (~/.claude as a whole churns on every session).
  for (const dir of [...ROOTS.map((r) => r.dir), ...USER_RUNTIMES.flatMap((rt) => rt.dirs.map((d) => `${rt.dir}/${d}`))]) watchDir(dir);
  parentPort.on('message', (m) => {
    if (m?.mount?.dir) watchDir(m.mount.dir);
    if (typeof m?.unmount === 'string') unwatchDir(m.unmount);
  });
}
