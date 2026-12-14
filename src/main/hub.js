// Project Hub for the rest of Houston: the built-in engine (ADR-005, src/main/projecthub/)
// answers every method in-process, from the profile's own Project Hub config. A profile
// without one gets an empty config on first use, and Settings › Sources adds folders or
// imports a separate Hub's config once. Browser bookmarks are always read here. There is no
// Hub address or token: nothing here makes a network call.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { childEnv, onPath } from './env.js';
import { profileBase } from './profile.js';
import { createEngine } from './projecthub/engine.js';
import { launchNative } from './projecthub/open-native.mjs';
import { browserDirs, listSources, loadFavorites, readSource } from './projecthub/webmarks.mjs';
import { shellProfiles } from '../shared/shells.js';
import { hubFolderChange, scanDepthChange } from '../shared/hubsettings.js';

/** The built-in Project Hub's config: projecthub/config/hub.config.json in the profile's folder, its projects in projecthub/projects. */
export const builtInConfig = () => path.join(profileBase(), 'projecthub', 'config', 'hub.config.json');

/** The built-in Project Hub's favorites, imported from a separate Hub's beside its config. */
const builtInFavorites = () => path.join(path.dirname(builtInConfig()), 'favorites.json');

/** @type {ReturnType<typeof createEngine> | null} */
let engine = null;
/**
 * The built-in engine, started on first use. A profile with no config yet gets an empty one
 * (no folders; ids relative to the user folder), which the scanner then loads like any other.
 */
export function builtIn() {
  if (engine) return engine;
  const configFile = builtInConfig();
  if (!fs.existsSync(configFile)) {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, JSON.stringify(starterConfig(os.homedir()), null, 2) + '\n');
  }
  engine = createEngine({ configFile, git: { file: onPath(process.platform === 'win32' ? 'git.exe' : 'git'), env: childEnv(process.env) } });
  return engine;
}

/** At quit: stop the engine if it ever started, without starting one (and writing its config) to stop it. */
export const stopBuiltIn = () => engine?.stop();

/** The config a new profile starts with: no folders, ids relative to the user folder. @param {string} home */
export const starterConfig = (home) => ({ base: home.replaceAll('\\', '/') });

export const hub = {
  async health() {
    return builtIn().health();
  },

  /** @param {boolean} [fresh] */
  async scan(fresh = false) {
    const d = await builtIn().scan(fresh);
    return { base: d.base, home: d.home, tree: d.tree, scannedAt: d.scannedAt, nodes: d.nodes };
  },

  /** The last scan whole, for the Projects page (src/shared/projects.js): its repos, CLI runtimes, READMEs, live sites and drafts beside the tree. */
  async overview() {
    return builtIn().scan(false);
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
   * Project Hub's own settings that Houston's Settings pane shows: the folders next to
   * Projects and the scan depths.
   * @returns {Promise<{ folders: { name: string, dir: string }[], defaultDepth: number, workspaces: { name: string, maxDepth: number | null, effectiveDepth: number }[] }>}
   */
  async settings() {
    return /** @type {any} */ (await builtIn().call('settings'));
  },

  /** Whether Settings › Sources offers the one-time import: only while the profile's Project Hub has no folders and no workspaces. */
  async importable() {
    const s = await hub.settings().catch(() => null);
    return Boolean(s && !s.folders.length && !s.workspaces.length);
  },

  /**
   * Add a folder or remove one, checked by hubFolderChange() first and by the scanner again.
   * The scanner asks before adding a folder full of images; that comes back as `ask`, and
   * the same request with force: true adds it anyway. A rescan follows and its change event
   * reloads the Files tree.
   * @param {unknown} input
   * @returns {Promise<{ ok: true } | { ask: string }>}
   */
  async folder(input) {
    const { method, body } = hubFolderChange(input);
    const local = builtIn();
    const out = /** @type {{ ok: true } | { ask: string }} */ (await local.call(method === 'POST' ? 'addRoot' : 'removeRoot', body));
    // Answered once the folder is in or out; the scan that shows it takes as long as a whole scan.
    if ('ok' in out) local.refresh();
    return out;
  },

  /**
   * Set the scan depth for every workspace or for one (null: back to the default).
   * @param {unknown} input
   */
  async scanDepth(input) {
    const local = builtIn();
    const now = /** @type {{ workspaces: { name: string }[] }} */ (await local.call('settings'));
    await local.call('scanDepth', scanDepthChange(input, now.workspaces.map((w) => w.name)));
    local.refresh();
  },

  /** Favorites imported from a separate Hub: read once, on the first run, to become Houston's first bookmark collection (src/main/bookmarks.js). */
  async favorites() {
    return { roots: loadFavorites(builtInFavorites()) };
  },

  /**
   * A file as HTML, the way Hub's own viewer showed it: Markdown rendered and sanitized,
   * anything else as an escaped code block. Ids outside the roots are refused.
   * @param {string} id
   * @returns {Promise<{ html: string }>}
   */
  async file(id) {
    return /** @type {{ html: string }} */ (await builtIn().call('file', { id }));
  },

  /**
   * Open a node in VS Code, reveal it in Explorer, or open it with its default app.
   * The worker resolves the id against its roots and refuses anything outside them.
   * @param {string} id
   * @param {'code' | 'reveal' | 'default'} how
   */
  async open(id, how) {
    const abs = /** @type {string} */ (await builtIn().call('open', { id }));
    // Windows PowerShell by the full path the terminals use (src/shared/shells.js), never a bare name.
    const powershell = shellProfiles(process.env, (f) => fs.existsSync(f)).find((s) => s.id === 'powershell')?.file;
    if (!powershell || !path.isAbsolute(powershell)) throw new Error("Windows PowerShell isn't where Windows keeps it, so Houston can't open that.");
    return launchNative(abs, how, { powershell, env: childEnv(process.env) });
  },
};

/**
 * Bring a separate Project Hub's config into this profile, once, while the profile's own
 * has no folders and no workspaces: its hub.config.json (all but the server's own keys), the
 * projects beside it and its favorites. `pick` is Windows' own file dialog, opened by main;
 * nothing the renderer sends names a file. The config is written last, so a failed import
 * leaves the profile as it was. It takes effect when Houston restarts.
 * @param {() => Promise<string | null>} pick the chosen hub.config.json, or null when cancelled
 * @returns {Promise<{ canceled: true } | { folders: number, projects: number, favorites: boolean }>}
 */
export async function importHub(pick) {
  if (!(await hub.importable())) throw new Error('This profile already has its own Project Hub folders.');
  const from = await pick();
  if (!from) return { canceled: true };
  // Loaded only now: it loads Hub's scanner (inert here, with no --config) to check what comes in.
  const { importHubConfig } = await import('./projecthub/import.js');
  return importHubConfig(from, builtInConfig());
}

/**
 * Start the engine's watcher and first scan, and call `onChange` after every scan that
 * changed the tree, so the app shows it without a manual Retry.
 * @param {() => void} onChange
 * @returns {() => void} stop
 */
export function subscribeHubEvents(onChange) {
  const local = builtIn();
  local.warm();
  return local.onChange(onChange);
}
