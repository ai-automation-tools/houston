// The content IPC: the Files tree (Project Hub), Houston's bookmarks, the News and Feed tabs, Home,
// Recent and downloads. The renderer names an id or an operation; nothing it sends names a file
// or an address to fetch. Split from main.js (HOU-ARCH-001).
import fs from 'node:fs';
import { rootFolders } from '../../shared/tree.js';
import { mergeNews, parseNews } from '../../shared/news.js';

export const NEWS_TIMEOUT_MS = 15_000;
export const NEWS_MAX_BYTES = 2_000_000;
const SCAN_WAIT_MS = 2000;

/**
 * One News source's text: an http(s) address fetched with a deadline and a size cap, or
 * a local `.md` path from settings.json read from disk. Node's fetch, so no browse-session cookies go with it.
 * @param {string} url
 */
export async function readNewsSource(url) {
  if (!/^https?:/i.test(url)) {
    const stat = await fs.promises.stat(url);
    if (stat.size > NEWS_MAX_BYTES) throw new Error('The file is over 2 MB');
    return fs.promises.readFile(url, 'utf8');
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(NEWS_TIMEOUT_MS), headers: { accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/markdown, text/plain;q=0.9, */*;q=0.5' } })
    .catch((err) => { throw new Error(err?.name === 'TimeoutError' ? `No answer within ${NEWS_TIMEOUT_MS / 1000} s` : "Couldn't reach it"); });
  if (!res.ok) throw new Error(`It returned ${res.status}`);
  if (Number(res.headers.get('content-length')) > NEWS_MAX_BYTES) throw new Error('The answer is over 2 MB');
  // Read with a running count: a body with no Content-Length stops at the cap instead of
  // being buffered whole. Throwing inside the loop cancels the stream.
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > NEWS_MAX_BYTES) throw new Error('The answer is over 2 MB');
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   hub: { health: () => unknown, scan: (fresh: boolean) => Promise<any>, webmarks: (source?: string) => unknown },
 *   store: { settings: () => { newsSources: { label: string, url: string }[] }, recent: () => unknown, addRecent: (item: any) => unknown, clearRecent: () => unknown },
 *   feed: { list: () => unknown, bookmark: (id: unknown) => unknown, discover: (id: unknown) => unknown },
 *   homeInfo: () => unknown,
 *   bookmarks: () => unknown,
 *   bookmarkOp: (op: unknown) => unknown,
 *   openInHub: (id: string, how: 'code' | 'reveal' | 'default', label: string) => unknown,
 *   showDownload: (file: unknown) => unknown,
 *   send: (channel: string, ...args: unknown[]) => void,
 *   mark?: (name: string) => void,
 *   readNews?: (url: string) => Promise<string>,
 *   scanWaitMs?: number,
 * }} deps
 */
export function registerContentIpc({ handle, hub, store, feed, homeInfo, bookmarks, bookmarkOp, openInHub, showDownload, send, mark = () => {}, readNews = readNewsSource, scanWaitMs = SCAN_WAIT_MS }) {
  handle('hub:health', () => hub.health());
  // The Files tree's top-level folders, from the sidebar's last scan, for where a terminal
  // starts. Before the first scan comes back, Hub gets two seconds; then it's the home folder.
  /** @type {{ name: string, dir: string }[]} */
  let sidebarRoots = [];
  const sidebarFolders = async () => {
    if (!sidebarRoots.length) {
      const s = await Promise.race([hub.scan(false), new Promise((resolve) => setTimeout(resolve, scanWaitMs, null))]).catch(() => null);
      if (s) sidebarRoots = rootFolders(s);
    }
    return sidebarRoots;
  };
  handle('hub:scan', async (fresh) => {
    const s = await hub.scan(Boolean(fresh));
    mark('hubScan');
    sidebarRoots = rootFolders(s);
    return s;
  });
  handle('hub:webmarks', (source) => hub.webmarks(typeof source === 'string' ? source : undefined));
  // Houston's own bookmarks: the window names an operation and ids; applyOp() checks it.
  handle('bookmarks:get', () => bookmarks());
  handle('bookmarks:do', (op) => bookmarkOp(op));
  handle('hub:open', (id, how, label) => openInHub(String(id), how === 'reveal' ? 'reveal' : how === 'default' ? 'default' : 'code', String(label || id)));

  // The News tab: each source settings.json lists, fetched or read here, never named by the renderer.
  handle('feed:list', () => feed.list());
  // Home: overnight runs, advisories and highlights; read-only, like the Feed tab.
  handle('home:info', () => homeInfo());
  handle('feed:bookmark', (id) => feed.bookmark(id));
  handle('feed:discover', (id) => feed.discover(id));
  handle('news:list', async () => {
    const results = await Promise.all(store.settings().newsSources.map(async (s) => {
      try {
        return { label: s.label, items: parseNews(await readNews(s.url), s.label) };
      } catch (err) {
        return { label: s.label, items: [], error: err instanceof Error ? err.message : String(err) };
      }
    }));
    return {
      sources: results.map(({ label, items, error }) => ({ label, count: items.length, error })),
      items: mergeNews(results.map((r) => r.items)),
    };
  });

  handle('recent:list', () => store.recent());
  // A download enters Recent only from downloads.js, since Show in folder trusts that entry.
  handle('recent:add', (item) => { if (item?.type === 'download') throw new Error('Only a download adds a download.'); return store.addRecent(item); });
  handle('recent:clear', () => { const list = store.clearRecent(); send('recent:changed', list); return list; });
  handle('downloads:show', (file) => showDownload(file));

  return { sidebarFolders };
}
