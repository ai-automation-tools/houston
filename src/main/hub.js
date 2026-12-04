// Project Hub for the rest of Houston. The built-in engine (ADR-005, src/main/projecthub/)
// answers when the profile has its own Project Hub config, which importHub() brings in once
// from a separate Hub (Settings › Sources); browser bookmarks are always read here. Until
// then a separate Hub is called over HTTP from the main process, where Node's fetch sends no Sec-Fetch-Site header,
// so Hub's same-origin guard lets it through the same way it lets curl through. The renderer
// never talks to Hub directly.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { childEnv, env, onPath } from './env.js';
import { store } from './store.js';
import { profileBase } from './profile.js';
import { createEngine } from './projecthub/engine.js';
import { launchNative } from './projecthub/open-native.mjs';
import { browserDirs, listSources, loadFavorites, readSource } from './projecthub/webmarks.mjs';
import { hubAuth } from '../shared/settings.js';
import { shellProfiles } from '../shared/shells.js';
import { feedSse } from '../shared/events.js';
import { hubFolderChange, scanDepthChange } from '../shared/hubsettings.js';

// settings.json's hubUrl, or ACC_HUB_URL (src/shared/settings.js), and ACC_HUB_TOKEN from .env as a bearer
// header on every request when Hub asks for one. Read on first use, not at import: the profile's
// settings.json is only known once main has set the userData folder (H5).
/** @type {{ url: string, auth: ReturnType<typeof hubAuth> } | null} */
let conf = null;
const hubConf = () => (conf ??= { url: store.settings().hubUrl, auth: hubAuth(store.settings().hubUrl, env.ACC_HUB_TOKEN) });
const TIMEOUT_MS = 30_000; // a cold scan of every workspace takes ~12 s
const RETRY_MS = 3_000; // Hub's /api/events stream advertises retry: 3000

/** The built-in Project Hub's config: projecthub/config/hub.config.json in the profile's folder, its projects in projecthub/projects. */
export const builtInConfig = () => path.join(profileBase(), 'projecthub', 'config', 'hub.config.json');

/** The built-in Project Hub's favorites, imported from a separate Hub's beside its config. */
const builtInFavorites = () => path.join(path.dirname(builtInConfig()), 'favorites.json');

/** @type {ReturnType<typeof createEngine> | null | undefined} undefined: not looked for yet; null: no config, so Hub over HTTP */
let engine;
/** The built-in engine, started on first use when the profile has a config. */
export function builtIn() {
  if (engine !== undefined) return engine;
  const configFile = builtInConfig();
  engine = fs.existsSync(configFile)
    ? createEngine({ configFile, git: { file: onPath(process.platform === 'win32' ? 'git.exe' : 'git'), env: childEnv(process.env) } })
    : null;
  return engine;
}

/** Reads and drops a body Hub sends but nobody needs, so the connection is freed. @param {Response} res */
const drain = (res) => res.arrayBuffer().then(() => undefined);

/**
 * One Hub request, its body read by `read` (JSON by default) inside the same deadline,
 * so a body that stalls still times out, and the timer is cleared once it's in.
 * @template [T=any]
 * @param {string} path
 * @param {RequestInit} [init]
 * @param {(res: Response) => Promise<T>} [read]
 * @returns {Promise<T>}
 */
async function hubFetch(path, init = {}, read = (res) => res.json()) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(hubConf().url + path, { ...init, headers: { ...hubConf().auth.headers, ...init.headers }, signal: ctrl.signal });
    if (!res.ok && res.status !== 204) {
      const text = await res.text().catch(() => '');
      throw Object.assign(new Error(`Project Hub ${path} returned ${res.status}${text ? `: ${text}` : ''}`), { status: res.status, hubText: text.slice(0, 500) });
    }
    return await read(res);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error(`Project Hub didn't answer ${path} within ${TIMEOUT_MS / 1000} s`);
    if (err instanceof TypeError) throw new Error(`Project Hub isn't reachable at ${hubConf().url}. Is it running?`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const hub = {
  get url() { return builtIn() ? 'built in' : hubConf().url; },
  /** Whether an access token goes with each request: none set, sent, or withheld (a plain-http remote Hub). */
  get token() { return hubConf().auth.state; },

  async health() {
    const local = builtIn();
    if (local) return local.health();
    try {
      return /** @type {{ ok: boolean, state: string }} */ (await hubFetch('/api/health'));
    } catch (err) {
      return { ok: false, state: err instanceof Error ? err.message : String(err) };
    }
  },

  /**
   * Whether a separate Hub answers at its address within 2 s. The Settings pane offers the
   * import only then (owner's call 2026-12-04), so someone who never ran Project Hub doesn't see it.
   */
  async answers() {
    if (builtIn()) return false;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 2_000); });
    try {
      return await Promise.race([hubFetch('/api/health').then(() => true, () => false), late]);
    } finally {
      clearTimeout(timer);
    }
  },

  /** @param {boolean} [fresh] */
  async scan(fresh = false) {
    const local = builtIn();
    const d = local ? await local.scan(fresh) : await hubFetch(`/api/scan${fresh ? '?fresh=1' : ''}`);
    return { base: d.base, home: d.home, tree: d.tree, scannedAt: d.scannedAt, nodes: d.nodes };
  },

  /**
   * Browser bookmarks from Chrome, Edge and Brave profiles on disk, read here as Hub read
   * them. The source id is matched against the profiles found, never turned into a path.
   * @param {string} [source]
   */
  async webmarks(source) {
    const sources = listSources(browserDirs({ home: os.homedir(), localAppData: process.env.LOCALAPPDATA }));
    const src = sources.find((s) => s.id === source) || sources[0];
    return { sources: sources.map(({ id, label }) => ({ id, label })), source: src?.id || '', roots: src ? readSource(src) : [] };
  },

  /**
   * Hub's own settings that Houston's Settings pane shows: the folders next to Projects
   * (from the scan, which Hub keeps cached) and the scan depths.
   * @returns {Promise<{ folders: { name: string, dir: string }[], defaultDepth: number, workspaces: { name: string, maxDepth: number | null, effectiveDepth: number }[] }>}
   */
  async settings() {
    const local = builtIn();
    if (local) return /** @type {any} */ (await local.call('settings'));
    const [scan, depth] = await Promise.all([hubFetch('/api/scan'), hubFetch('/api/scan-settings')]);
    return {
      folders: (scan.sharedRoots || []).map((/** @type {any} */ r) => ({ name: String(r.name), dir: String(r.dir) })),
      defaultDepth: depth.defaultDepth,
      workspaces: (depth.workspaces || []).map((/** @type {any} */ w) => ({ name: String(w.name), maxDepth: w.maxDepth ?? null, effectiveDepth: w.effectiveDepth })),
    };
  },

  /**
   * Add a folder to Hub or remove one, checked by hubFolderChange() first and by Hub again.
   * Hub asks before adding a folder full of images (a 409); that comes back as `ask`, and
   * the same request with force: true adds it anyway. Hub rescans afterwards and its change
   * event reloads the Files tree.
   * @param {unknown} input
   * @returns {Promise<{ ok: true } | { ask: string }>}
   */
  async folder(input) {
    const { method, body } = hubFolderChange(input);
    const local = builtIn();
    if (local) {
      const out = /** @type {{ ok: true } | { ask: string }} */ (await local.call(method === 'POST' ? 'addRoot' : 'removeRoot', body));
      // Answered once the folder is in or out; the scan that shows it takes as long as a whole scan.
      if ('ok' in out) local.refresh();
      return out;
    }
    try {
      await hubFetch('/api/roots', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, drain);
      return { ok: true };
    } catch (err) {
      const e = /** @type {any} */ (err);
      if (e?.status === 409) return { ask: e.hubText };
      if (e?.status >= 400 && e?.status < 500 && e.hubText) throw new Error(e.hubText);
      throw err;
    }
  },

  /**
   * Set the scan depth for every workspace or for one (null: back to the default).
   * @param {unknown} input
   */
  async scanDepth(input) {
    const local = builtIn();
    if (local) {
      const now = /** @type {{ workspaces: { name: string }[] }} */ (await local.call('settings'));
      await local.call('scanDepth', scanDepthChange(input, now.workspaces.map((w) => w.name)));
      local.refresh();
      return;
    }
    const now = await hubFetch('/api/scan-settings');
    const body = scanDepthChange(input, (now.workspaces || []).map((/** @type {any} */ w) => String(w.name)));
    try {
      await hubFetch('/api/scan-settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, drain);
    } catch (err) {
      const e = /** @type {any} */ (err);
      if (e?.status >= 400 && e?.status < 500 && e.hubText) throw new Error(e.hubText);
      throw err;
    }
  },

  /** Hub's own favorites: read once, on the first run, to become Houston's first bookmark collection (src/main/bookmarks.js). */
  async favorites() {
    if (builtIn()) return { roots: loadFavorites(builtInFavorites()) };
    return hubFetch('/api/favorites');
  },


  /**
   * A file as HTML, the way Hub's own viewer shows it: Markdown rendered and sanitized
   * by Hub, anything else as an escaped code block. Hub refuses ids outside its roots.
   * @param {string} id
   * @returns {Promise<{ html: string }>}
   */
  async file(id) {
    const local = builtIn();
    if (local) return /** @type {{ html: string }} */ (await local.call('file', { id }));
    return hubFetch(`/api/file?${new URLSearchParams({ path: id })}`);
  },

  /**
   * Open a node in VS Code, reveal it in Explorer, or open it with its default app.
   * Hub resolves the id against its roots and refuses anything outside them.
   * @param {string} id
   * @param {'code' | 'reveal' | 'default'} how
   */
  async open(id, how) {
    const local = builtIn();
    if (local) {
      const abs = /** @type {string} */ (await local.call('open', { id }));
      // Windows PowerShell by the full path the terminals use (src/shared/shells.js), never a bare name.
      const powershell = shellProfiles(process.env, (f) => fs.existsSync(f)).find((s) => s.id === 'powershell')?.file;
      if (!powershell || !path.isAbsolute(powershell)) throw new Error("Windows PowerShell isn't where Windows keeps it, so Houston can't open that.");
      return launchNative(abs, how, { powershell, env: childEnv(process.env) });
    }
    const q = new URLSearchParams({ path: id });
    if (how === 'code') q.set('in', 'code');
    if (how === 'reveal') q.set('reveal', '1');
    await hubFetch(`/api/open?${q}`, {}, drain);
  },
};

/**
 * Bring a separate Project Hub's config into this profile, once: its hub.config.json (all
 * but the server's own keys), the projects beside it and its favorites. `pick` is Windows'
 * own file dialog, opened by main; nothing the renderer sends names a file. The config is
 * written last, so a failed import leaves the profile on Hub over HTTP. It takes effect
 * when Houston restarts.
 * @param {() => Promise<string | null>} pick the chosen hub.config.json, or null when cancelled
 * @returns {Promise<{ canceled: true } | { folders: number, projects: number, favorites: boolean }>}
 */
export async function importHub(pick) {
  const target = builtInConfig();
  if (fs.existsSync(target)) throw new Error('This profile already has its own Project Hub.');
  const from = await pick();
  if (!from) return { canceled: true };
  // Loaded only now: it loads Hub's scanner (inert here, with no --config) to check what comes in.
  const { importHubConfig } = await import('./projecthub/import.js');
  return importHubConfig(from, target);
}

/**
 * Subscribe to Hub's `/api/events` server-sent stream, so a rescan the watcher noticed
 * shows up in the app without a manual Retry. The stream is long-lived, so it bypasses
 * hubFetch's 30 s timeout. It reconnects when Hub drops or refuses it, and the returned
 * stop function aborts the stream in flight.
 *
 * @param {() => void} onChange called for each `change` event
 * @returns {() => void} stop
 */
export function subscribeHubEvents(onChange) {
  const local = builtIn();
  if (local) {
    local.warm();
    return local.onChange(onChange);
  }
  let stopped = false;
  /** @type {AbortController | null} */
  let controller = null;
  let lastLog = 0;

  (async () => {
    while (!stopped) {
      controller = new AbortController();
      try {
        const res = await fetch(hubConf().url + '/api/events', { headers: hubConf().auth.headers, signal: controller.signal });
        if (!res.ok || !res.body) throw new Error(`Project Hub /api/events returned ${res.status}`);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          const out = feedSse(buffer, decoder.decode(value, { stream: true }));
          buffer = out.buffer;
          for (const e of out.events) if (e.event === 'change') onChange();
        }
      } catch (err) {
        if (stopped) return;
        // Hub may be down at launch (the app runs without it); don't spam every 3 s.
        if (Date.now() - lastLog > 30_000) {
          lastLog = Date.now();
          console.error(`[hub] events stream: ${err instanceof Error ? err.message : err}; reconnecting every ${RETRY_MS / 1000} s`);
        }
      }
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  })();

  return () => {
    stopped = true;
    controller?.abort();
  };
}
