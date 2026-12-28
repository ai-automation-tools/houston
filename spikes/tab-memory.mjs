// Memory per browser tab (run by hand from a desktop session): ten public pages in the app's own Tabs
// class, with its session, user agent and ad blocking, on a throwaway profile. It reads every process's
// private memory with no tab, one, and ten open, then closes the nine background tabs, which is the
// most that suspending them could give back. About a minute a run. No extensions, shell UI or terminals. The
// profile stays in %TEMP% (houston-tabmem-*): Electron holds it open until it exits.
// Usage: npx electron spikes/tab-memory.mjs [result.json]
import { app, BaseWindow, net, session } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadBlocker } from '../src/main/adblock.js';
import { hardenSession } from '../src/main/sessions.js';
import { Tabs } from '../src/main/tabs.js';
import { chromeUserAgent } from '../src/shared/session.js';

const PAGES = [
  'https://github.com/electron/electron', 'https://en.wikipedia.org/wiki/Web_browser', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
  'https://www.youtube.com/', 'https://www.bbc.com/news', 'https://stackoverflow.com/questions', 'https://www.theverge.com/',
  'https://news.ycombinator.com/', 'https://nodejs.org/api/fs.html', 'https://www.reddit.com/r/programming/',
];
const SETTLE_MS = 12_000;
const LOAD_MS = 20_000;
const out = process.argv.slice(2).find((a) => a.endsWith('.json'));
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const mb = (/** @type {number} */ kb) => Math.round(kb / 1024);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-tabmem-'));
app.setPath('userData', profile);
app.userAgentFallback = chromeUserAgent(app.userAgentFallback);
app.on('window-all-closed', () => {});

/** All of the app's processes: private memory in MB, and CPU since the last call. */
function sample() {
  const all = app.getAppMetrics();
  /** @type {Record<string, number>} */
  const byType = {};
  for (const m of all) byType[m.type] = (byType[m.type] ?? 0) + mb(m.memory.privateBytes ?? 0);
  return {
    processes: all.length, totalMB: mb(all.reduce((n, m) => n + (m.memory.privateBytes ?? 0), 0)), byType,
    cpuPercent: Math.round(all.reduce((n, m) => n + m.cpu.percentCPUUsage, 0) * 10) / 10,
    pids: new Map(all.map((m) => [m.pid, mb(m.memory.privateBytes ?? 0)])),
  };
}

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:bench');
  hardenSession(ses, (req) => net.fetch(req, { bypassCustomProtocolHandlers: true }));
  (await loadBlocker()).enableBlockingInSession(ses);
  const window = new BaseWindow({ width: 1280, height: 800 });
  const tabs = new Tabs({ window, session: ses, send: () => {}, onVisit: () => {} });
  tabs.setBounds({ x: 0, y: 0, width: 1280, height: 800 });
  /** @param {string} url */
  const open = async (url) => {
    const tab = tabs.create(url);
    const t0 = Date.now();
    await sleep(500);
    while (tab.view.webContents.isLoading() && Date.now() - t0 < LOAD_MS) await sleep(200);
    return tab;
  };

  const { pids: _none, ...none } = sample();
  await open(PAGES[0]);
  await sleep(5000);
  const { pids: _one, ...one } = sample();
  await Promise.all(PAGES.slice(1).map(open));
  sample(); // CPU is counted from here: the ten tabs settled, nine of them hidden.
  await sleep(SETTLE_MS);
  const { pids, ...ten } = sample();
  const perTab = [...tabs.tabs.values()].map((t) => {
    const wc = t.view.webContents;
    // A page's cross-site frames have processes of their own (site isolation); each process counts once a tab.
    const own = new Set(wc.mainFrame.framesInSubtree.map((f) => f.osProcessId));
    return { page: new URL(wc.getURL()).hostname, active: t.id === tabs.activeId, title: wc.getTitle().slice(0, 60), loading: wc.isLoading(), pids: [...own], processes: own.size, MB: [...own].reduce((n, p) => n + (pids.get(p) ?? 0), 0) };
  });
  const uses = perTab.flatMap((t) => t.pids);
  const shared = new Set(uses.filter((p, i) => uses.indexOf(p) !== i)).size;
  const active = tabs.activeId;
  for (const id of [...tabs.tabs.keys()]) if (id !== active) tabs.close(id);
  // Up to 40 s, or until every process of a closed tab is gone: a site's service worker outlives its page.
  const gone = new Set(uses.filter((p) => !perTab.find((t) => t.active)?.pids.includes(p)));
  const closing = [];
  for (let s = 5; s <= 40; s += 5) {
    await sleep(5000);
    const { pids: now, totalMB, processes, byType } = sample();
    const left = [...gone].filter((p) => now.has(p));
    closing.push({ s, totalMB, processes, tabMB: byType.Tab, leftOfClosed: left.length, leftMB: left.reduce((n, p) => n + (now.get(p) ?? 0), 0) });
    if (!left.length) break;
  }
  const result = {
    electron: process.versions.electron, windows: os.release(), ramGB: Math.round(os.totalmem() / 2 ** 30), none, one, ten, closing, sharedProcesses: shared,
    perTab: perTab.map(({ pids: _p, ...t }) => t),
  };
  console.log(JSON.stringify(result, null, 1));
  if (out) fs.writeFileSync(out, JSON.stringify(result));
  app.exit(0);
}).catch((err) => { console.error(err); app.exit(1); });
