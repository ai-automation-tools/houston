// Workspaces (workspaces.json): switching swaps the tabs and the conversation, and shows that
// workspace's terminals. Terminals keep running while hidden; a workspace's saved folders open
// as fresh shells, so a switch never re-runs a command. Split from main.js (HOU-ARCH-001); the
// rules on the saved state are in shared/workspaces.js, and this is the part that drives tabs.
import fs from 'node:fs';
import { cleanSavedTabs, savedActiveIndex } from '../shared/session.js';
import { addWorkspace, drivePath, removeWorkspace, saveWorkspace, workspaceSummary } from '../shared/workspaces.js';

/** @typedef {import('../shared/workspaces.js').Workspace} Workspace */
/** @typedef {import('../shared/workspaces.js').Workspaces} Workspaces */

/**
 * @param {{
 *   store: { workspaces: () => Workspaces, saveWorkspaces: (s: Workspaces) => void, removeChats: (id: string) => void },
 *   tabs: { snapshot: () => { urls: string[], active: number }, create: (url: string, opts?: { activate?: boolean }) => { id: number }, activate: (id: number) => void, closeAll: () => void },
 *   terminals: { folders: (ws: string) => string[] },
 *   send: (channel: string, ...args: any[]) => void,
 *   chatBusy: () => boolean,
 *   onSwitched: (id: string) => void,
 *   persist?: boolean,
 * }} deps `persist: false` for the smoke run, which neither restores nor saves the real profile
 */
export function createWorkspaces({ store, tabs, terminals, send, chatBusy, onSwitched, persist = true }) {
  let spaces = store.workspaces();
  /** Workspaces shown this run: their saved terminal folders follow the live ones. */
  const visited = new Set([spaces.active]);
  /** The workspace whose saved tabs Home stood in for at start (Start and new tab: Home). */
  let unopened = '';
  const current = () => spaces.list.find((w) => w.id === spaces.active) ?? spaces.list[0];
  const save = () => { if (persist) store.saveWorkspaces(spaces); };
  /** What the shell gets: the list, and the active one's folder and terminal folders. */
  const info = () => {
    const w = current();
    return { ...workspaceSummary(spaces), folder: w.folder, terminals: w.terminals, live: terminals.folders(w.id).length > 0 };
  };

  /** Fold the open tabs and this run's terminal folders into the saved state. */
  const snapshot = () => {
    const { urls, active, pinned } = tabs.snapshot();
    const kept = cleanSavedTabs(urls);
    // Left on Home, the workspace keeps the tabs it never reopened, as every other one does.
    // ponytail: a tab opened and closed again between snapshots still counts as never opened.
    if (kept.length) unopened = '';
    const keep = spaces.active === unopened;
    // Dropped entries (blank pages) shift the index; point it at the same URL if kept.
    if (!keep) spaces = saveWorkspace(spaces, spaces.active, { tabs: kept, activeTab: active >= 0 ? kept.indexOf(urls[active]) : -1, pinned });
    for (const id of visited) spaces = saveWorkspace(spaces, id, { terminals: terminals.folders(id) });
  };

  /** @param {Workspace} w */
  const openTabs = (w) => {
    // acc://start/ was the start page until Home replaced it (2026-12-03): a saved one isn't reopened.
    // Each saved pin goes to one tab at its address, so two tabs on a page don't both come back pinned.
    const pins = [...w.pinned];
    const created = w.tabs.filter((url) => !/^acc:\/\/start\//i.test(url)).map((url) => {
      const tab = tabs.create(url, { activate: false });
      const i = pins.indexOf(url);
      if (i >= 0) { pins.splice(i, 1); tabs.setPinned(tab.id, true); }
      return tab;
    });
    const i = savedActiveIndex(w.activeTab, created.length);
    if (i >= 0) tabs.activate(created[i].id);
  };

  /** @param {string} id */
  const switchTo = (id) => {
    if (id === spaces.active) return info();
    if (!spaces.list.some((w) => w.id === id)) throw new Error(`No workspace ${id}`);
    if (chatBusy()) throw new Error('Wait for the chat to answer, or press Stop, before switching.');
    snapshot();
    unopened = '';
    spaces = { ...spaces, active: id };
    visited.add(id);
    save();
    tabs.closeAll();
    openTabs(current());
    onSwitched(id);
    const out = info();
    send('workspace:changed', out);
    return out;
  };

  save();
  return {
    get active() { return spaces.active; },
    get count() { return spaces.list.length; },
    current,
    info,
    switchTo,
    /** The window is closing or Houston is quitting: keep what's open. */
    saveNow() { snapshot(); save(); },
    /**
     * At start: reopen the active workspace's saved tabs, or none when Start and new tab is Home.
     * @param {boolean} home
     */
    restore(home) {
      if (home) { unopened = spaces.active; return; }
      openTabs(current());
    },
    /** @param {unknown} input a folder from the picker or Hub, checked again here */
    add(input) {
      const { folder, name, hubId } = /** @type {Record<string, any>} */ (input && typeof input === 'object' ? input : {});
      const dir = drivePath(folder);
      if (!dir || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${folder}`);
      const added = addWorkspace(spaces, { folder: dir, name, hubId });
      spaces = added.state;
      save();
      return switchTo(added.id);
    },
    /** @param {string} id */
    remove(id) {
      if (id === spaces.active) switchTo(spaces.list[0].id);
      spaces = removeWorkspace(spaces, id);
      visited.delete(id);
      store.removeChats(id);
      save();
      const out = info();
      send('workspace:changed', out);
      return out;
    },
  };
}
