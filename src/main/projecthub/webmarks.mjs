// Browser bookmarks read live from Chromium-family profiles (Edge, Chrome, Brave), and the
// reader for Project Hub's own favorites.json. From Project Hub's webmarks.mjs (MIT, see
// LICENSE beside this file); Houston uses only these parts, not its favicon or frame checks.
// Read-only on purpose: the browser stays the source of truth.
import fs from 'node:fs';
import path from 'node:path';

const BROWSERS = [
  { key: 'edge', label: 'Edge', win: 'Microsoft/Edge/User Data', mac: 'Microsoft Edge', linux: 'microsoft-edge' },
  { key: 'chrome', label: 'Chrome', win: 'Google/Chrome/User Data', mac: 'Google/Chrome', linux: 'google-chrome' },
  { key: 'brave', label: 'Brave', win: 'BraveSoftware/Brave-Browser/User Data', mac: 'BraveSoftware/Brave-Browser', linux: 'BraveSoftware/Brave-Browser' },
];

/** Each browser's "User Data" folder on this platform. */
export function browserDirs({ platform = process.platform, home, localAppData } = {}) {
  return BROWSERS.map((b) => ({
    key: b.key,
    label: b.label,
    dir: platform === 'win32' ? path.join(localAppData || path.join(home, 'AppData', 'Local'), b.win)
      : platform === 'darwin' ? path.join(home, 'Library', 'Application Support', b.mac)
        : path.join(home, '.config', b.linux),
  }));
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** Every profile holding a Bookmarks file, named the way the browser's own profile menu names it. */
export function listSources(dirs) {
  const out = [];
  for (const b of dirs) {
    let entries;
    try { entries = fs.readdirSync(b.dir, { withFileTypes: true }); } catch { continue; }
    const names = readJson(path.join(b.dir, 'Local State'))?.profile?.info_cache || {};
    for (const e of entries) {
      const file = path.join(b.dir, e.name, 'Bookmarks');
      if (!e.isDirectory() || !fs.existsSync(file)) continue;
      out.push({ id: `${b.key}:${e.name}`, label: `${b.label} — ${names[e.name]?.name || e.name}`, file });
    }
  }
  return out;
}

// javascript: bookmarklets, edge://, chrome:// and file: links either cannot be opened from a
// web page or must not run in the hub's origin, so only web links survive.
const toNode = (n) => {
  if (n.type === 'url') return /^https?:\/\//i.test(n.url || '') ? { name: n.name || n.url, url: n.url } : null;
  return { name: n.name || '(untitled)', children: (n.children || []).map(toNode).filter(Boolean) };
};

/** Chromium's Bookmarks JSON → roots in the browser's order (Favorites bar, Other, Mobile), empty ones dropped. */
export function parseChromium(json) {
  const roots = json?.roots || {};
  return ['bookmark_bar', 'other', 'synced'].map((k) => roots[k]).filter(Boolean).map(toNode)
    .filter((r) => r.children.length);
}

export function readSource(source) {
  return parseChromium(readJson(source.file));
}

// ── Project Hub's own favorites ─────────────────────────────────────────────
// Read once, on a profile's first run, to become Houston's first bookmark collection.

export const EMPTY_FAVORITES = () => [{ name: 'Favorites bar', children: [] }, { name: 'Other favorites', children: [] }];
const MAX_NODES = 50000, MAX_DEPTH = 32;

/** A tree fit to store, or null when the input is not one. */
export function cleanTree(input) {
  let count = 0;
  const clean = (n, depth) => {
    if (++count > MAX_NODES || depth > MAX_DEPTH || !n || typeof n !== 'object') throw new Error('bad tree');
    const name = String(n.name ?? '').slice(0, 500);
    if (Array.isArray(n.children)) return { name: name || '(untitled)', children: n.children.map((c) => clean(c, depth + 1)).filter(Boolean) };
    return typeof n.url === 'string' && /^https?:\/\//i.test(n.url) && n.url.length <= 8192 ? { name: name || n.url, url: n.url } : null;
  };
  try {
    if (!Array.isArray(input)) return null;
    const roots = input.map((r) => clean(r, 0)).filter((r) => r && r.children);
    return roots.length ? roots : null;
  } catch { return null; }
}

export function loadFavorites(file) {
  return cleanTree(readJson(file)) || EMPTY_FAVORITES();
}
