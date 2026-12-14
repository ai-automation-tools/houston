// The window's MCP tools' sources (shared/tools.js): what each tool reads or does in the app, and
// the Run on the confirm bar in front of every one that opens, reads a signed-in page, runs or acts
// (HOU-SEC-001). What runs and where is fixed here before the bar shows it; the answer can't change
// it. Split from main.js (HOU-ARCH-001).
import fs from 'node:fs';
import { COLLECTION_PREFIX, isBrowserSource } from '../shared/bookmarks.js';
import { Confirmations } from '../shared/confirm.js';
import { elementLine, pageHost } from '../shared/pageactions.js';
import { tabReadableUnasked } from '../shared/tools.js';

/** How long the bar waits for Run before the ask is denied. */
export const CONFIRM_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * @param {{
 *   send: (channel: string, ...args: any[]) => void,
 *   nudge: (body: string) => void,
 *   activity: import('../shared/activity.js').Activity,
 *   workChanged: () => void,
 *   tabs: any, terminals: any, hub: any, cron: any, tracker: any,
 *   store: { layout: () => any, recent: () => any },
 *   bookmarks: () => Promise<{ collections: { id: string, items: unknown }[] }>,
 *   openInHub: (id: string, how: any, label: string) => Promise<void>,
 *   folder: () => string, workspace: () => string,
 *   timeoutMs?: number,
 * }} deps `folder`: the active workspace's folder; `workspace`: its id
 */
export function createMcpSources({ send, nudge, activity, workChanged, tabs, terminals, hub, cron, tracker, store, bookmarks, openInHub, folder, workspace, timeoutMs = CONFIRM_TIMEOUT_MS }) {
  // terminal_run, cron_run, tab_click and tab_fill: the shell shows the command, the task's
  // name or the page action and answers yes or no. What runs and where stays here; the
  // answer can't change it.
  /** @type {Confirmations<boolean>} */
  const confirmations = new Confirmations({
    show: (ask) => {
      send('mcp:confirm', ask);
      nudge(`${ask.client ? `"${ask.client}"` : 'An MCP client'} wants an answer on the confirm bar (denied in ${Math.round(timeoutMs / 60_000)} min)`);
    },
    cancel: (id) => send('mcp:cancel', id),
    timeoutMs,
  });
  /**
   * Ask on the bar, and track the ask in the activity list. True only for Run.
   * @param {{ kind: import('../shared/activity.js').WorkKind, asked: string, target: string }} work
   * @param {Record<string, unknown>} payload what the bar shows
   * @param {AbortSignal | undefined} signal
   */
  const askFor = async (work, payload, signal) => {
    const w = activity.ask(work);
    workChanged();
    const answer = await confirmations.ask(payload, signal);
    activity.answered(w.id, answer, Boolean(signal?.aborted));
    workChanged();
    return answer === true ? w : null;
  };
  /** Addresses the user let MCP clients open, until Houston restarts: each new one asks (HOU-SEC-001). */
  const openUrls = new Set();
  /** The page each of the user's own tabs was last let be read at, by tab id: a new page there asks again. @type {Map<number, string>} */
  const readPages = new Map();
  /** @param {number} id @param {'started' | 'succeeded' | 'failed'} state @param {unknown} [err] */
  const workEnded = (id, state, err) => {
    activity.settle(id, state, err === undefined ? null : err instanceof Error ? err.message : String(err));
    workChanged();
  };

  /** @type {import('../shared/tools.js').Sources} */
  const sources = {
    listTabs: () => tabs.list(),
    // The user's own tabs can be signed in: an MCP client reads one only after Run, once per page.
    // A tab it opened itself (no cookies) or the attached tab it reads at once (HOU-SEC-001).
    readTab: async (id, signal, client) => {
      const info = tabs.list().find((t) => (id === undefined ? t.active : t.id === id));
      if (info && !tabReadableUnasked(info) && readPages.get(info.id) !== info.url) {
        const host = pageHost(info.url) || info.url;
        const w = await askFor({ kind: 'page', asked: `read ${info.url}`, target: host }, { read: info.url, page: host, client }, signal);
        if (!w) return null;
        workEnded(w.id, 'succeeded');
        readPages.set(info.id, info.url);
      }
      const page = await tabs.text(info?.id ?? id);
      // It moved while the bar waited: what's read is the page that was approved, or nothing.
      if (info && !tabReadableUnasked(info) && page.url !== info.url) throw new Error('The tab moved to another page while the user was asked; ask again');
      return page;
    },
    scan: () => hub.scan(),
    // The sidebar's source: a Houston collection, or a browser's bookmarks through Hub.
    bookmarks: async () => {
      const source = store.layout().bookmarkSource;
      if (isBrowserSource(source) && store.layout().browserBookmarks) return hub.webmarks(source);
      const s = await bookmarks();
      const c = s.collections.find((x) => COLLECTION_PREFIX + x.id === source) ?? s.collections[0];
      return { roots: c.items };
    },
    recent: () => store.recent(),
    listTerminals: () => terminals.listSessions(),
    readTerminal: (id) => terminals.read(id),
    // Each new address an MCP client opens waits for Run, so it can't carry what it read out in a URL
    // without the user seeing the whole of it, and the tab loads in the agent partition, with none of the
    // user's cookies, so open-then-read never sees a signed-in page (HOU-SEC-001).
    openTab: async (url, activate, signal, client) => {
      if (!openUrls.has(url)) {
        const host = new URL(url).host;
        const w = await askFor({ kind: 'page', asked: `open ${url}`, target: host }, { open: url, page: host, client }, signal);
        if (!w) return null;
        workEnded(w.id, 'succeeded');
        openUrls.add(url);
      }
      return tabs.create(url, { activate, cookieless: true });
    },
    openFile: (id, how) => openInHub(id, how, id.split('/').pop() || id),
    // The command and folder are fixed here, before the bar shows them. On Run this opens
    // the run's own PowerShell session there, which runs exactly that and ends; the shell
    // only attaches a tab to it.
    runCommand: async (command, cwd, signal, client) => {
      const dir = cwd ?? terminals.defaultFolder(folder());
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`cwd is not a folder: ${dir}`);
      const w = await askFor({ kind: 'command', asked: command, target: dir }, { command, cwd: dir, client }, signal);
      if (!w) return null;
      // Read git status before the command can touch anything, to list what it changed.
      const before = tracker.gitBefore(dir);
      await before;
      let t;
      try {
        t = terminals.create({ cwd: dir, ws: workspace(), run: command });
      } catch (err) {
        workEnded(w.id, 'failed', err);
        throw err;
      }
      const r = tracker.start({ terminal: t.id, command, cwd: t.cwd, before, work: w.id });
      send('term:opened', t);
      return { run: r.run, terminal: t.id, cwd: t.cwd };
    },
    // While it runs, its output is the terminal's; once it ends, what the run kept.
    runStatus: (id) => tracker.status(id),
    listCronTasks: () => cron.tasks(),
    runCronTask: async (id, signal, client) => {
      const task = (await cron.tasks()).find((t) => t.id === id);
      if (!task) throw new Error(`Cronsole has no task with id ${id}`);
      const w = await askFor({ kind: 'task', asked: task.name, target: id }, { task: task.name, client }, signal);
      if (!w) return null;
      try {
        const out = await cron.run(id);
        workEnded(w.id, 'started');
        return out;
      } catch (err) {
        workEnded(w.id, 'failed', err);
        throw err;
      }
    },
    tabElements: () => tabs.elements(),
    tabScreenshot: () => tabs.screenshot(),
    // The element, the text and the host are fixed here from the last list, before the bar shows them.
    tabAct: async (ref, text, signal, client) => {
      const { el, url } = tabs.listedElement(ref);
      if (text !== undefined && !el.fillable) throw new Error(`Element ${ref} is a ${elementLine(el)}, which doesn't take text`);
      const action = text === undefined ? `click ${elementLine(el)}` : `type "${text}" into ${elementLine(el)}`;
      const host = pageHost(url);
      const w = await askFor({ kind: 'page', asked: action, target: host }, { action, page: host, client }, signal);
      if (!w) return null;
      try {
        const out = await tabs.act(el, text);
        workEnded(w.id, 'succeeded');
        return out;
      } catch (err) {
        workEnded(w.id, 'failed', err);
        throw err;
      }
    },
  };
  return { sources, confirmations };
}
