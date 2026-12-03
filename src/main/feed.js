// The Feed tab and Home's Core and feed data (H6): src/shared/feed.js over the file settings.json's
// `feedIndex` names, this profile's bookmarks (feed-bookmarks.json beside its settings), and
// the Core: what's installed (for advisories) and last night's runs.

import fs from 'node:fs';
import { advisoriesFor, feedView, parseFeed, toggleBookmark } from '../shared/feed.js';
import { homeHighlights, homeRuns, homeSince } from '../shared/home.js';
import { core } from './core.js';
import { activeProfile } from './profile.js';
import { store } from './store.js';

const MAX_FILE = 5 * 1024 * 1024;

/** The feed as the index file says now, or why there is none (`unset`: no index file named). @returns {{ feed: import('../shared/feed.js').Feed | null, error: string | null, unset?: boolean }} */
function readFeed() {
  const file = store.settings().feedIndex;
  if (!file) return { feed: null, error: 'No feed yet: set the Feed index file in Settings › Sources to the index.json a scheduled job writes.', unset: true };
  try {
    if (fs.statSync(file).size > MAX_FILE) return { feed: null, error: 'The feed index is over 5 MB.' };
    return { feed: parseFeed(fs.readFileSync(file, 'utf8')), error: null };
  } catch (e) {
    return { feed: null, error: /** @type {any} */ (e).code === 'ENOENT' ? `The feed index ${file} doesn't exist yet.` : /** @type {Error} */ (e).message };
  }
}

/** The names of what's installed here, for advisories: the profile's MCP servers and skills, the agent backends, local runtimes. */
async function installed() {
  if (process.platform !== 'win32') return [];
  const profile = activeProfile();
  const [servers, backends, skills, runtimes] = await Promise.all([
    core.call('mcp.list', { profile }).catch(() => []), core.call('backend.list').catch(() => []),
    core.call('skill.list', { profile }).catch(() => []), core.call('runtime.list', {}, 15_000).catch(() => []),
  ]);
  return [...servers.map((/** @type {any} */ s) => s.name), ...backends.filter((/** @type {any} */ b) => b.installed).map((/** @type {any} */ b) => b.name),
    ...skills.map((/** @type {any} */ s) => s.name), ...runtimes.map((/** @type {any} */ r) => r.id)];
}

export const feed = {
  /** What the Feed tab shows. */
  list() {
    const { feed: f, error, unset } = readFeed();
    if (!f) return { error, unset };
    return { generated: f.generated, dropped: f.dropped, ...feedView(f, store.feedBookmarks()) };
  },

  /** @param {unknown} id an item's */
  bookmark(id) {
    if (typeof id !== 'string' || id.length > 120) throw new Error('That is not a feed item.');
    store.saveFeedBookmarks(toggleBookmark(store.feedBookmarks(), id));
    return true;
  },

  /**
   * Register the MCP server an item names with the Core, as discovered: nothing runs until it is
   * installed and pinned in the Integrations tab. The command comes from the file, never the renderer.
   * @param {unknown} id
   */
  async discover(id) {
    const { feed: f, error } = readFeed();
    if (!f) throw new Error(error ?? 'No feed.');
    const item = f.items.find((i) => i.id === id);
    if (!item?.mcp) throw new Error('That item names no MCP server.');
    await core.call('mcp.add', { name: item.mcp.name, command: item.mcp.command, transport: item.mcp.transport, profile: activeProfile() });
    return item.mcp.name;
  },
};

/**
 * Home's data from the Core and the feed (src/renderer/home.js): the standing-grant runs since
 * 6 pm yesterday, advisories for what's installed here, and the feed's highlights. Each part says
 * why it's empty when it can't be had. Approvals, agents and the rest the window already asks for.
 */
export async function homeInfo() {
  const since = homeSince(new Date());
  const { feed: f, error, unset } = readFeed();
  /** @type {import('../shared/home.js').HomeRun[] | null} */
  let runs = null;
  let coreDown = process.platform === 'win32' ? null : 'The Core runs on Windows only.';
  if (!coreDown) {
    try {
      const [starts, ends] = await Promise.all([
        core.call('audit.query', { type: 'session.start', since, limit: 1000 }), core.call('audit.query', { type: 'session.end', since, limit: 1000 }),
      ]);
      runs = homeRuns(starts.events, ends.events);
    } catch (e) {
      coreDown = /** @type {any} */ (e).code === 'ENOENT' ? 'The Houston Core is not running.' : /** @type {Error} */ (e).message;
    }
  }
  return {
    since, runs, core: coreDown,
    feedError: error, feedUnset: Boolean(unset),
    advisories: f ? advisoriesFor(f, await installed()) : null,
    highlights: f ? homeHighlights(f) : null,
  };
}
