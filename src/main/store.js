// Small JSON files under the active profile's folder (profile.js; the default's is userData itself). Written atomically (temp file +
// rename) so a crash mid-write can't leave a half file behind.

import fs from 'node:fs';
import path from 'node:path';
import { cleanMessages } from '../shared/chat.js';
import { redactDeep } from '../../core/redact.js';
import { cleanRecent, pushRecent } from '../shared/recent.js';
import { settingsFrom } from '../shared/settings.js';
import { layoutPrefs } from '../shared/prefs.js';
import { chatFileName, cleanWorkspaces } from '../shared/workspaces.js';
import { cleanIndex, isConversationId, touchConversation } from '../shared/conversations.js';
import { profileBase } from './profile.js';
import { readJsonFile } from './jsonfile.js';
import { logError } from './applog.js';

/** @param {string} name */
const file = (name) => path.join(profileBase(), name);

/** A workspace's chat folder; chatFileName throws for anything that isn't a workspace id. @param {string} ws */
const chatDir = (ws) => {
  chatFileName(ws);
  return path.join('chats', ws);
};

/**
 * @param {string} name
 * @param {unknown} fallback
 */
function readJson(name, fallback) {
  return readJsonFile(file(name), fallback, (err, keptAs) => logError('store', keptAs ? `${name} couldn't be read, kept as ${path.basename(keptAs)}: ${err.message}` : `${name}: ${err.message}`));
}

/**
 * @param {string} name
 * @param {unknown} data
 */
function writeJson(name, data) {
  const target = file(name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, target);
}

export const store = {
  /** settings.json with neutral defaults. */
  settings() {
    return settingsFrom(readJson('settings.json', {}));
  },

  /** settings.json as written, for the Settings pane's fields (store.settings() fills in defaults). */
  rawSettings() {
    const d = readJson('settings.json', {});
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  },

  /**
   * One key of settings.json from the Settings pane, already checked by prefChange(); undefined
   * removes it (back to the default). Keys the pane doesn't own are kept as they were.
   * @param {string} key @param {unknown} value
   */
  saveSetting(key, value) {
    const d = { ...store.rawSettings() };
    if (value === undefined) delete d[key];
    else d[key] = value;
    writeJson('settings.json', d);
  },

  recent() {
    return cleanRecent(readJson('recent.json', []));
  },

  /** @param {Parameters<typeof pushRecent>[1]} item */
  addRecent(item) {
    const next = pushRecent(store.recent(), item);
    writeJson('recent.json', next);
    return next;
  },

  /** Empties Recent (Settings › Files › Clear Recent). */
  clearRecent() {
    writeJson('recent.json', []);
    return [];
  },

  /** @returns {{ sidebarWidth: number, terminalHeight: number, terminalOpen: boolean, chatWidth: number, chatOpen: boolean, adBlock: boolean, closeToTray: boolean, bookmarkSource: string } & import('../shared/prefs.js').LayoutPrefs} */
  layout() {
    const d = readJson('layout.json', {});
    return {
      sidebarWidth: Number.isFinite(d.sidebarWidth) ? d.sidebarWidth : 300,
      terminalHeight: Number.isFinite(d.terminalHeight) ? d.terminalHeight : 280,
      terminalOpen: d.terminalOpen !== false,
      chatWidth: Number.isFinite(d.chatWidth) ? d.chatWidth : 380,
      chatOpen: d.chatOpen === true,
      adBlock: d.adBlock !== false,
      closeToTray: d.closeToTray !== false,
      bookmarkSource: typeof d.bookmarkSource === 'string' ? d.bookmarkSource : '',
      ...layoutPrefs(d),
    };
  },

  /** @param {Partial<ReturnType<typeof store.layout>>} patch */
  saveLayout(patch) {
    writeJson('layout.json', { ...store.layout(), ...patch });
  },

  /** runs.json: terminal_run's run history, raw; Runs cleans it. */
  runs() {
    return readJson('runs.json', []);
  },

  /** @param {import('../shared/runs.js').Run[]} list */
  saveRuns(list) {
    writeJson('runs.json', list);
  },

  /** What each extension was allowed when it was added or last confirmed (extensions.js). @returns {Record<string, string[]>} */
  extensionPermissions() {
    const v = readJson('extension-permissions.json', {});
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  },

  /** @param {string} id @param {string[]} perms */
  saveExtensionPermissions(id, perms) {
    writeJson('extension-permissions.json', { ...this.extensionPermissions(), [id]: perms });
  },

  /** The Feed's bookmarked item ids (H6). @returns {string[]} */
  /** bookmarks.json as saved, or null before the first save (src/main/bookmarks.js checks it). */
  rawBookmarks() {
    return readJson('bookmarks.json', null);
  },

  /** @param {import('../shared/bookmarks.js').Store} s */
  saveBookmarks(s) {
    writeJson('bookmarks.json', s);
  },

  feedBookmarks() {
    const d = readJson('feed-bookmarks.json', []);
    return Array.isArray(d) ? d.filter((x) => typeof x === 'string').slice(0, 1000) : [];
  },

  /** @param {string[]} ids */
  saveFeedBookmarks(ids) {
    writeJson('feed-bookmarks.json', ids);
  },

  /** workspaces.json; before it exists, a Default workspace holding the tabs layout.json saved. */
  workspaces() {
    const d = readJson('layout.json', {});
    return cleanWorkspaces(readJson('workspaces.json', null), { tabs: d.tabs, activeTab: d.activeTab });
  },

  /** @param {import('../shared/workspaces.js').Workspaces} state */
  saveWorkspaces(state) {
    writeJson('workspaces.json', state);
  },

  /**
   * A workspace's conversations: chats/<ws>/index.json, and one file per conversation
   * beside it. The first read moves the old single conversation (chat.json for Default,
   * chat-<ws>.json otherwise) in as the first one.
   * @param {string} ws
   */
  conversations(ws) {
    const dir = chatDir(ws);
    if (!fs.existsSync(file(path.join(dir, 'index.json')))) {
      const legacy = cleanMessages(readJson(chatFileName(ws), []));
      let index = cleanIndex(null);
      if (legacy.length) {
        const when = fs.statSync(file(chatFileName(ws))).mtimeMs;
        index = touchConversation(index, legacy, when);
        writeJson(path.join(dir, `${index.active}.json`), legacy);
      }
      writeJson(path.join(dir, 'index.json'), index);
      fs.rmSync(file(chatFileName(ws)), { force: true });
      return index;
    }
    return cleanIndex(readJson(path.join(dir, 'index.json'), null));
  },

  /** @param {string} ws @param {import('../shared/conversations.js').ConversationIndex} index */
  saveConversations(ws, index) {
    writeJson(path.join(chatDir(ws), 'index.json'), index);
  },

  /** One conversation, attached page and terminal text included. Empty if it's new, missing or malformed. @param {string} ws @param {string | null} id */
  chat(ws, id) {
    return id && isConversationId(id) ? cleanMessages(readJson(path.join(chatDir(ws), `${id}.json`), [])) : [];
  },

  /** @param {string} ws @param {string} id @param {import('../shared/chat.js').Message[]} messages */
  saveChat(ws, id, messages) {
    if (!isConversationId(id)) throw new Error(`not a conversation id: ${id}`);
    // The pane isn't a governed agent, but what it saves is shape-redacted like a transcript (HOU-AIMCP-004).
    writeJson(path.join(chatDir(ws), `${id}.json`), redactDeep(messages));
  },

  /** @param {string} ws @param {string} id */
  deleteChat(ws, id) {
    if (!isConversationId(id)) throw new Error(`not a conversation id: ${id}`);
    fs.rmSync(file(path.join(chatDir(ws), `${id}.json`)), { force: true });
  },

  /** Every conversation a workspace had, with the workspace. @param {string} ws */
  removeChats(ws) {
    fs.rmSync(file(chatDir(ws)), { recursive: true, force: true });
    fs.rmSync(file(chatFileName(ws)), { force: true });
  },
};
