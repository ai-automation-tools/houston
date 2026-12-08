// The Recent list: files, folders, URLs and terminal sessions, newest first. Pure;
// the main process owns persistence (src/main/store.js).

import { docIdFromUrl, isDocUrl } from './docs.js';

export const RECENT_MAX = 50;

/**
 * @typedef {{ type: 'file' | 'folder' | 'url' | 'terminal' | 'download', target: string, label: string, at: number }} RecentItem
 */

/**
 * A drive path in one form: backslashes, and no trailing one but a drive's own. The Files tree
 * writes `D:/a/b` and Windows `D:\a\b`; both are the same folder. Anything else (a URL, a Hub
 * id) is left alone. A label that was the path follows it.
 * @template {Omit<RecentItem, 'at'>} T
 * @param {T} item
 * @returns {T}
 */
function normal(item) {
  if (!/^[a-z]:[\\/]/i.test(item.target)) return item;
  const target = item.target.replaceAll('/', '\\').replace(/([^:])\\+$/, '$1');
  return { ...item, target, label: item.label === item.target ? target : item.label };
}

/** Two entries are one when their type and target match; a drive path ignores case, as Windows does. @param {Omit<RecentItem, 'at'>} r */
const key = (r) => `${r.type}\n${/^[a-z]:\\/i.test(r.target) ? r.target.toLowerCase() : r.target}`;

const ICONS = { url: '🌐', file: '📄', folder: '📁', terminal: '💻', download: '⬇' };

/** The icon a Recent row shows: a previewed document is a file, though it's kept as a page. @param {{ type: string, target: string }} r */
export const recentIcon = (r) => (r.type === 'url' && isDocUrl(r.target) ? ICONS.file : ICONS[/** @type {keyof ICONS} */ (r.type)] || '•');

/**
 * A page a tab finished loading, as a Recent entry, or null if it isn't one: web and file pages,
 * and documents previewed from the Files tree, labelled with their Hub id because their title
 * (README.md) says too little.
 * @param {string} url
 * @param {string} title
 * @returns {Omit<RecentItem, 'at'> | null}
 */
export function visitItem(url, title) {
  if (/^(https?|file):/i.test(url)) return { type: 'url', target: url, label: title || url };
  if (!isDocUrl(url)) return null;
  try { return { type: 'url', target: url, label: docIdFromUrl(url) }; } catch { return null; }
}

/**
 * Add an item to the front, dropping any older entry with the same type and target.
 * @param {RecentItem[]} list
 * @param {Omit<RecentItem, 'at'>} item
 * @param {number} [now]
 * @returns {RecentItem[]}
 */
export function pushRecent(list, item, now = Date.now()) {
  const added = normal(item);
  const rest = list.filter((r) => key(normal(r)) !== key(added));
  return [{ ...added, at: now }, ...rest].slice(0, RECENT_MAX);
}

/**
 * Keep only well-formed entries. The file on disk is user-editable, so trust nothing.
 * @param {unknown} raw
 * @returns {RecentItem[]}
 */
export function cleanRecent(raw) {
  if (!Array.isArray(raw)) return [];
  const types = new Set(['file', 'folder', 'url', 'terminal', 'download']);
  return raw
    .filter((r) => r && types.has(r.type) && typeof r.target === 'string' && typeof r.label === 'string' && Number.isFinite(r.at))
    .map(normal)
    // A file from before paths had one form may hold a folder twice: keep the newest (first).
    .filter((r, i, all) => all.findIndex((o) => key(o) === key(r)) === i)
    .slice(0, RECENT_MAX);
}
