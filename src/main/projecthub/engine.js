// The built-in Project Hub (ADR-005): Hub's scanner on a worker thread, started against
// the profile's own config, with Hub's watcher rules for when to scan again. What Hub's
// server did over HTTP for Houston (/api/scan, /api/health, /api/events, and through
// call(), its settings, folders, files and paths to open) is answered here in-process;
// src/main/hub.js keeps the same methods in front of it.

import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import zlib from 'node:zlib';
import { CALL_TIMEOUT_MS, SCAN_DEBOUNCE_MS, engineHealth, scanDeadline, scanGap } from '../../shared/projecthub.js';

/** More changed paths than this since the last scan and git state is re-read for every repo. */
const TOUCHED_MAX = 5_000;

/**
 * @param {{ configFile: string, git: { file: string | null, env: Record<string, string | undefined> }, deadline?: (lastMs: number | undefined) => number, callTimeoutMs?: number }} opts
 *   configFile: the profile's projecthub/config/hub.config.json; its projects are in ../projects.
 *   git: the full path to git and the environment it runs with, for the scanner's repo state.
 *   deadline, callTimeoutMs: the watchdog's limits (HOU-PERF-003); tests shorten them.
 */
export function createEngine({ configFile, git, deadline = scanDeadline, callTimeoutMs = CALL_TIMEOUT_MS }) {
  const startedAt = Date.now();
  /** The last scan, kept beside the config so a restart shows the tree at once while a cold scan (a minute on a large library) runs. */
  const savedFile = path.join(path.dirname(configFile), 'scan.json.gz');
  /** @type {Promise<any> | null} */
  let saved = null;
  const readSaved = () => (saved ??= fs.promises.readFile(savedFile)
    .then((gz) => promisify(zlib.gunzip)(gz))
    .then((json) => JSON.parse(json.toString('utf8')))
    .catch(() => null));
  /** @type {Worker | null} */
  let worker = null;
  /** Scan replies come back in the order asked; the worker runs one message at a time. @type {{ resolve: (m: any) => void, reject: (e: Error) => void }[]} */
  let pending = [];
  /** Calls waiting for their { reply }, by id. @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
  const calls = new Map();
  let callId = 0;
  /** @type {{ data: any, ms: number, errs: number, sig: string } | null} */
  let cached = null;
  /** @type {Promise<NonNullable<typeof cached>> | null} */
  let scanning = null;
  let lastScanEnd = 0;
  let lastError = '';
  /** Read failures of the last three scans. @type {number[]} */
  const recentErrs = [];
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** Paths the watcher saw change since the last scan began, for the scanner's git cache. */
  let touched = new Set();
  let touchedAll = true;
  /** @type {Set<() => void>} */
  const listeners = new Set();
  /** Set by stop(): a watcher message still in flight from the dying worker must not arm a scan that starts a new one. */
  let stopped = false;

  function start() {
    const w = new Worker(new URL('./worker.js', import.meta.url), { argv: ['--config', configFile], workerData: { hubScanWorker: true, git } });
    w.on('message', (m) => {
      if (stopped) return;
      if (m && typeof m.changed === 'string') return changed(m.touched);
      if (m && typeof m.reply === 'number') {
        const call = calls.get(m.reply);
        calls.delete(m.reply);
        if (m.error) call?.reject(new Error(m.error));
        else call?.resolve(m.value);
        return;
      }
      const next = pending.shift();
      if (!next) return;
      if (m?.error) next.reject(new Error(m.error));
      else next.resolve(m);
    });
    const lost = (/** @type {Error} */ err) => {
      if (worker === w) worker = null;
      lastError = `Project Hub's scanner stopped: ${err.message}`;
      for (const p of [...pending, ...calls.values()]) p.reject(err);
      pending = [];
      calls.clear();
    };
    w.on('error', lost);
    w.on('exit', (code) => lost(new Error(`exit code ${code}`)));
    worker = w;
    return w;
  }

  /** @param {boolean} fresh @param {true | string[]} which */
  function workerScan(fresh, which) {
    if (stopped) return Promise.reject(new Error('Project Hub has stopped'));
    const w = worker ?? start();
    const limit = deadline(cached?.ms);
    return new Promise((resolve, reject) => {
      // A scan that never finishes would hold every later call behind it: end the worker, and
      // the next ask starts a fresh one (HOU-PERF-003).
      const dog = setTimeout(() => {
        const err = new Error(`the scan didn't finish in ${Math.round(limit / 1000)} s; the scanner was restarted`);
        w.removeAllListeners('exit');
        w.removeAllListeners('error');
        if (worker === w) worker = null;
        for (const p of [...pending, ...calls.values()]) p.reject(err);
        pending = [];
        calls.clear();
        w.terminate();
      }, limit);
      pending.push({ resolve: (m) => { clearTimeout(dog); resolve(m); }, reject: (e) => { clearTimeout(dog); reject(e); } });
      w.postMessage({ fresh, touched: which });
    });
  }

  /** @param {boolean} fresh */
  function rescan(fresh) {
    if (scanning) return scanning;
    const which = touchedAll ? true : [...touched];
    touched = new Set();
    touchedAll = false;
    scanning = workerScan(fresh, which).then((out) => {
      const json = Buffer.from(out.json.buffer, out.json.byteOffset, out.json.byteLength);
      cached = { data: JSON.parse(json.toString('utf8')), ms: out.meta?.ms ?? 0, errs: out.errs ?? 0, sig: String(out.contentSig ?? '') };
      recentErrs.push(cached.errs);
      if (recentErrs.length > 3) recentErrs.shift();
      lastError = '';
      const gz = Buffer.from(out.gzip.buffer, out.gzip.byteOffset, out.gzip.byteLength);
      // A failed save only costs the next start a cold scan, but say why (HOU-QUALITY-002).
      fs.promises.writeFile(`${savedFile}.tmp`, gz).then(() => fs.promises.rename(`${savedFile}.tmp`, savedFile)).catch((e) => console.warn(`[projecthub] can't save ${savedFile}: ${e instanceof Error ? e.message : e}`));
      return cached;
    }).catch((err) => {
      touchedAll = true; // the changes it consumed went unseen
      lastError = err instanceof Error ? err.message : String(err);
      throw err;
    }).finally(() => {
      scanning = null;
      lastScanEnd = Date.now();
    });
    return scanning;
  }

  /** @param {string} path the changed path, lower-case, forward slashes */
  function changed(path) {
    if (touched.size >= TOUCHED_MAX) touchedAll = true;
    else touched.add(path);
    if (timer) return;
    timer = setTimeout(fire, Math.max(SCAN_DEBOUNCE_MS, lastScanEnd + scanGap(cached?.ms) - Date.now()));
  }

  async function fire() {
    if (scanning) await scanning.catch(() => {});
    const wait = lastScanEnd + scanGap(cached?.ms) - Date.now();
    if (wait > 0) {
      timer = setTimeout(fire, wait);
      return;
    }
    timer = null; // changes from here on queue the next scan
    const before = cached?.sig;
    const after = await rescan(false).catch(() => null);
    // Most bursts (logs, editor temp files) leave the tree as it was: say nothing then.
    if (after && after.sig !== before) for (const fn of listeners) fn();
  }

  /** Scan now, not after the watcher's wait, once any scan in flight (which predates the change) is done, and tell every listener. */
  async function refresh() {
    if (scanning) await scanning.catch(() => {});
    await rescan(false).catch(() => {});
    for (const fn of listeners) fn();
  }

  return {
    /**
     * One of the worker's calls (worker.js `calls`): settings, addRoot, removeRoot, scanDepth, file, open.
     * @param {string} name @param {Record<string, unknown>} [args]
     */
    call(name, args = {}) {
      if (stopped) return Promise.reject(new Error('Project Hub has stopped'));
      const w = worker ?? start();
      const id = ++callId;
      return new Promise((resolve, reject) => {
        // A scan ahead of it in the worker has its own watchdog: wait that out, not this.
        /** @type {ReturnType<typeof setTimeout>} */
        let t;
        const arm = () => { t = setTimeout(() => (scanning ? arm() : (calls.delete(id), reject(new Error(`Project Hub didn't answer ${name} in ${callTimeoutMs / 1000} s`)))), callTimeoutMs); };
        arm();
        calls.set(id, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
        w.postMessage({ call: { fn: name, args, id } });
      });
    },
    /** After a change to the folders or depths: scan again now and reload whoever shows the tree. */
    refresh,
    /** The last scan, or a new one when there is none yet or `fresh` asks for it. @param {boolean} [fresh] */
    async scan(fresh = false) {
      if (cached && !fresh) return cached.data;
      // Before the first scan of this run: the last run's tree, until warm()'s scan replaces it.
      const last = !fresh && !cached && (await readSaved());
      if (last && !cached) return last;
      return (await rescan(fresh)).data;
    },
    health() {
      return engineHealth({ scanned: Boolean(cached), startedAt, recentErrors: recentErrs.reduce((n, x) => n + x, 0), lastError }, Date.now());
    },
    /** Called after a watcher-started scan that changed the tree. @param {() => void} fn */
    onChange(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    /** Start the worker and its watcher and scan once; then whoever was shown the saved tree reloads. */
    warm() {
      rescan(false).then(async () => { if (await readSaved()) for (const fn of listeners) fn(); }).catch(() => {});
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      worker?.terminate();
      worker = null;
    },
  };
}
