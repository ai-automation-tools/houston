// `npm run smoke`: the end-to-end run scripts/smoke.js drives. Kept out of main.js so
// the main process stays thin; main.js calls it only when ACC_SMOKE_DIR is set.
// Each observation is a named check. Checks that need Cronsole count only with
// ACC_SMOKE_LIVE=1 (npm run smoke -- --live); without it they're reported, not failed.
// Project Hub is built in: scripts/smoke.js gives the throwaway profile this repo's docs. The verdict goes to <dir>/summary.json and the process exit code.

import { app, Menu } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installExtension } from 'electron-chrome-web-store';
import { callControl, dataDir } from '../../core/client.js';
import { core } from './core.js';
import { hasInherited } from '../../core/acl.js';
import { onPath } from './env.js';
import { listExtensions } from './extensions.js';
import { cleanOutput } from '../shared/output.js';
import { docsTasks } from '../shared/cronsole.js';
import { HOME_SECTIONS } from '../shared/home.js';
import { store } from './store.js';
import { smokeDialogs, smokeMenus, smokePicks } from './smokemenus.js';
import { savePage } from './downloads.js';
import { marks } from './startup.js';

/** @typedef {import('./tabs.js').Tabs} Tabs */
/** @typedef {import('./terminal.js').Terminals} Terminals */

/**
 * `npm run smoke`: forward the shell's console to stdout, open one page, and save
 * screenshots of the shell and the page, then quit. See scripts/smoke.js.
 * @param {string} dir
 * @param {Electron.WebContents} wc the shell view's webContents
 * @param {Tabs} tabs
 * @param {Terminals} terminals
 * @param {Electron.Session} browseSession
 * @param {(() => Promise<string>) | null} [saveDiagnostics] Help › Save Diagnostics Bundle, without the Explorer window
 */
export function smoke(dir, wc, tabs, terminals, browseSession, saveDiagnostics = null) {
  const live = process.env.ACC_SMOKE_LIVE === '1';
  /** @type {{ name: string, result: 'pass' | 'fail' | 'skip' | 'warn', detail?: string }[]} */
  const results = [];
  /** Measurements that are noted, never passed or failed (the Cron list's timing). @type {Record<string, unknown>} */
  // How long this launch took to start, filled in as it goes (HOU-PERF-001).
  const notes = { startup: marks };
  /**
   * Write summary.json as it stands. After every check, with `complete: false`, so a run the
   * launcher's time limit kills still leaves each check it reached (AT-13 reads its own); at the end, `complete: true`.
   * @param {boolean} complete
   */
  const writeSummary = (complete) => {
    const count = (/** @type {string} */ r) => results.filter((x) => x.result === r).length;
    const summary = { live, complete, passed: count('pass'), failed: count('fail'), skipped: count('skip'), warnings: count('warn'), notes, checks: results };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
    return summary;
  };
  /**
   * @param {string} name
   * @param {unknown} ok
   * @param {unknown} [detail]
   * @param {{ live?: boolean, warnOnly?: boolean }} [opts] live: needs Cronsole; warnOnly: flaky, never fails the run
   */
  const check = (name, ok, detail, { live: needsLive = false, warnOnly = false } = {}) => {
    const result = ok ? 'pass' : warnOnly ? 'warn' : needsLive && !live ? 'skip' : 'fail';
    results.push({ name, result, ...(detail !== undefined && { detail: String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) }) });
    console.log(`[smoke] ${result.toUpperCase()} ${name}${ok ? '' : ` (${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 200)})`}`);
    writeSummary(false);
  };
  /** A screenshot, which can fail on a hidden or locked display; never fails the run. @param {string} file @param {Electron.WebContents} from */
  const shot = async (file, from) => {
    try {
      fs.writeFileSync(path.join(dir, file), (await from.capturePage()).toPNG());
    } catch (err) {
      check(`screenshot ${file}`, false, err instanceof Error ? err.message : err, { warnOnly: true });
    }
  };
  const finish = () => {
    const summary = writeSummary(true);
    const { failed } = summary;
    console.log(`[smoke] ${failed ? 'FAILED' : 'passed'}: ${summary.passed} passed, ${failed} failed, ${summary.skipped} skipped (live checks need --live), ${summary.warnings} warnings. ${path.join(dir, 'summary.json')}`);
    process.exitCode = failed ? 1 : 0;
    app.quit();
  };
  wc.on('console-message', (e) => console.log(`[shell:${e.level}] ${e.message}`));
  wc.on('preload-error', (_e, p, err) => console.log(`[shell:preload-error] ${p}: ${err.message}`));
  // Extension service workers log here, not to any page; the extension spike needs it.
  browseSession.serviceWorkers.on('console-message', (_e, d) => console.log(`[sw:${d.level}] ${d.sourceUrl}:${d.lineNumber} ${String(d.message).slice(0, 300)}`));
  wc.once('did-finish-load', async () => {
    try {
      await run();
      await windowSizes();
    } catch (err) {
      check('the run finished', false, err instanceof Error ? err.stack || err.message : err);
    }
    finish();
  });

  /**
   * The window-size pass, last because it shrinks the window: at the smallest size the window
   * allows, every sidebar tab, Settings and the palette fit across (nothing scrolls sideways or
   * sits past the edge), and Stop All is on screen with its whole label.
   */
  async function windowSizes() {
    const win = tabs.window;
    const [w, h] = win.getMinimumSize();
    win.setBounds({ x: 0, y: 0, width: w, height: h });
    // The worst case: the chat pane open beside the sidebar.
    if (await wc.executeJavaScript(`document.getElementById('app').classList.contains('no-chat')`)) wc.send('shortcut', 'toggle-chat');
    await new Promise((r) => setTimeout(r, 800));
    const probe = `(() => {
      const bad = [];
      const de = document.documentElement;
      if (de.scrollWidth > innerWidth + 1) bad.push('page ' + de.scrollWidth + '>' + innerWidth);
      // tall: also below the bottom edge; off for what sits in a pane that scrolls up and down.
      const out = (el, name, tall = true) => {
        if (!el || !el.offsetParent) return;
        const r = el.getBoundingClientRect();
        if (r.right > innerWidth + 1 || (tall && r.bottom > innerHeight + 1) || r.left < -1) bad.push(name + ' off screen ' + Math.round(r.left) + ',' + Math.round(r.right) + ',' + Math.round(r.bottom));
      };
      // Names the widest thing poking out, so a failure says what to fix.
      const across = (el, name) => {
        if (!el || !el.offsetParent || el.scrollWidth <= el.clientWidth + 1) return;
        const edge = el.getBoundingClientRect().left + el.clientWidth;
        const out = [...el.querySelectorAll('*')].filter((c) => c.offsetParent && c.getBoundingClientRect().right > edge + 1).sort((x, y) => y.getBoundingClientRect().width - x.getBoundingClientRect().width)[0];
        bad.push(name + ' scrolls sideways ' + el.scrollWidth + '>' + el.clientWidth + (out ? ' (' + out.tagName.toLowerCase() + (out.id ? '#' + out.id : '') + (out.className ? '.' + String(out.className).split(' ')[0] : '') + ' ' + Math.round(out.getBoundingClientRect().width) + 'px)' : ''));
      };
      const stop = document.getElementById('stop-all');
      out(stop, 'Stop All');
      if (stop && stop.scrollWidth > stop.clientWidth + 1) bad.push('Stop All label clipped');
      for (const b of document.querySelectorAll('#navbar button, #navbar input')) out(b, b.id || b.title || 'navbar control');
      across(document.getElementById('navbar'), 'navbar');
      for (const p of document.querySelectorAll('.panel:not([hidden])')) { across(p, p.id); for (const c of p.querySelectorAll('button, input, select')) out(c, p.id + ' ' + (c.id || c.textContent.trim().slice(0, 20)), false); }
      const prefs = document.getElementById('prefs');
      if (prefs && !prefs.hidden) { across(prefs, 'Settings'); for (const c of prefs.querySelectorAll('.prefs-section:first-of-type button, .prefs-section:first-of-type select')) out(c, 'Settings ' + (c.id || c.textContent.trim().slice(0, 20)), false); }
      const pal = document.getElementById('palette');
      if (pal && pal.open) out(pal, 'palette');
      return bad;
    })()`;
    /** @type {Record<string, string[]>} */
    const found = {};
    const panels = await wc.executeJavaScript(`[...document.querySelectorAll('.side-tabs [data-panel]')].map((b) => b.dataset.panel)`);
    for (const p of panels) {
      await wc.executeJavaScript(`document.querySelector('.side-tabs [data-panel="${p}"]').click()`);
      await new Promise((r) => setTimeout(r, 400));
      found[p] = await wc.executeJavaScript(probe);
    }
    await shot('small-sidebar.png', wc);
    wc.send('shortcut', 'settings');
    await new Promise((r) => setTimeout(r, 600));
    found.settings = await wc.executeJavaScript(probe);
    await shot('small-settings.png', wc);
    await wc.executeJavaScript(`document.getElementById('prefs-close')?.click()`);
    wc.send('shortcut', 'palette');
    await new Promise((r) => setTimeout(r, 400));
    found.palette = await wc.executeJavaScript(probe);
    await shot('small-palette.png', wc);
    await wc.executeJavaScript(`document.getElementById('palette').close()`);
    console.log(`[smoke] window layout=${JSON.stringify(await wc.executeJavaScript(`({ app: document.getElementById('app').className, cols: getComputedStyle(document.getElementById('app')).gridTemplateColumns, inner: innerWidth })`))}`);
    const problems = Object.entries(found).filter(([, b]) => b.length);
    console.log(`[smoke] window ${w}x${h}: ${JSON.stringify(Object.fromEntries(problems))}`);
    check(`at the smallest window (${w}×${h}) every sidebar tab, Settings and the palette fit, with Stop All on screen`, !problems.length, Object.fromEntries(problems));
  }

  async function run() {
    const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
    await wait(4000);
    // ACC_SMOKE_INSTALL=<id>,<id>: install Web Store extensions first (the extension spike).
    for (const id of (process.env.ACC_SMOKE_INSTALL || '').split(',').filter(Boolean)) {
      try {
        const ext = await installExtension(id, { session: browseSession });
        console.log(`[smoke] installed ${id}: ${ext?.name} ${ext?.version} (MV${ext?.manifest?.manifest_version})`);
      } catch (err) {
        console.log(`[smoke] install ${id} FAILED: ${err instanceof Error ? err.message : err}`);
      }
    }
    const tab = tabs.create(process.env.ACC_SMOKE_URL || 'https://example.com');
    await wait(Number(process.env.ACC_SMOKE_WAIT_MS || 16000));
    // Drive the sidebar the way a person would: expand the first root, then search.
    const checks = await wc.executeJavaScript(`(async () => {
      const first = document.querySelector('#panel-files .row');
      first?.click();
      const expanded = document.querySelectorAll('#panel-files .row').length;
      const s = document.getElementById('search');
      s.value = 'README';
      s.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 500));
      const results = document.querySelectorAll('#panel-search .row').length;
      const groups = [...document.querySelectorAll('#panel-search .group-title')].map((g) => g.textContent);
      const terminals = document.querySelectorAll('.term-tab').length;
      // Back from the search results to the tree.
      s.value = '';
      s.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 300));
      const tree = document.querySelector('#panel-files [role=tree]');
      // Open a folder from the keyboard, the way the tree's own keys do.
      tree?.querySelector('[role=treeitem][aria-expanded=false]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      const items = [...(tree?.querySelectorAll('[role=treeitem]') ?? [])];
      // Down moves to the next row the tree shows; End to its last.
      items[0]?.focus();
      items[0]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      const downMoved = document.activeElement === items.filter((i) => i.offsetParent)[1];
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      const endMoved = document.activeElement === items.filter((i) => i.offsetParent).at(-1);
      const treeInfo = { label: tree?.getAttribute('aria-label') ?? null, items: items.length, levels: [...new Set(items.map((i) => i.getAttribute('aria-level')))], expanded: items.filter((i) => i.hasAttribute('aria-expanded')).map((i) => i.getAttribute('aria-expanded')), tabStops: items.filter((i) => i.tabIndex === 0).length, downMoved, endMoved };
      const live = ['toasts', 'sr-status', 'sr-alert'].filter((id) => document.getElementById(id)?.matches('[role=status],[role=alert],[aria-live]') && document.getElementById(id).checkVisibility());
      const noisy = ['mcp-list', 'panel-dev', 'panel-agents', 'logs-list', 'panel-integrations'].filter((id) => document.getElementById(id)?.hasAttribute('aria-live'));
      const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? '';
      return { expandedRows: expanded, searchResults: results, groups, terminals, hubDot: document.getElementById('hub-status').className, live, noisy, tree: treeInfo, csp };
    })()`);
    console.log(`[smoke] shell checks=${JSON.stringify(checks)}`);
    check('a terminal opened at start', checks.terminals >= 1, checks);
    check('Hub: the Files tree loads and expands', checks.expandedRows > 1 && /ok/.test(checks.hubDot), checks);
    check('Hub: the search box finds README files', checks.searchResults > 0, checks);
    check('Files is a tree: treeitems with levels and open state, one Tab stop (HOU-UX-006)', checks.tree.label === 'Files' && checks.tree.items > 1 && checks.tree.levels.includes('2') && checks.tree.expanded.includes('true') && checks.tree.tabStops === 1 && checks.tree.downMoved && checks.tree.endMoved, checks.tree);
    check("the shell's CSP shuts base, forms, objects and frames (HOU-SEC-025)", ["base-uri 'none'", "form-action 'none'", "object-src 'none'", "frame-src 'none'", "script-src 'self'"].every((d) => checks.csp.includes(d)), checks.csp);
    check('the status and alert regions are rendered from load, and no list is a live region (HOU-UX-007)', checks.live.length === 3 && !checks.noisy.length, { live: checks.live, noisy: checks.noisy });
    fs.mkdirSync(dir, { recursive: true });
    await shot('tab.png', tab.view.webContents);
    console.log(`[smoke] tab url=${tab.view.webContents.getURL()} title=${tab.view.webContents.getTitle()}`);
    if (!process.env.ACC_SMOKE_URL) check('a tab loads example.com', /^https:\/\/example\.com/.test(tab.view.webContents.getURL()) && /Example/.test(tab.view.webContents.getTitle()), tab.view.webContents.getURL());
    console.log(`[smoke] tab bounds=${JSON.stringify(tab.view.getBounds())}`);
    // Downloads (main/downloads.js): a download lands in the Downloads folder (the run's own) under a free
    // name, marked as from the internet, and in Recent; Save page as writes the page and its folder.
    if (!process.env.ACC_SMOKE_URL) {
      const downloads = app.getPath('downloads');
      fs.mkdirSync(downloads, { recursive: true });
      fs.writeFileSync(path.join(downloads, 'acc-smoke.txt'), 'already here');
      const wcTab = tab.view.webContents;
      await wcTab.executeJavaScript(`(() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['acc-smoke download'])); a.download = 'acc-smoke.txt'; document.body.append(a); a.click(); a.remove(); })()`);
      const got = () => store.recent().find((r) => r.type === 'download' && r.target.endsWith('acc-smoke (1).txt'));
      for (let i = 0; i < 50 && !got(); i++) await wait(200);
      const file = got()?.target ?? '';
      const read = (/** @type {string} */ f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
      const dl = { file: path.basename(file), text: read(file), kept: read(path.join(downloads, 'acc-smoke.txt')), zone: read(`${file}:Zone.Identifier`) };
      const page = path.join(downloads, 'acc-smoke-page.html');
      await savePage(tabs.window, wcTab, page);
      const saved = { html: /Example Domain/.test(read(page)), recent: store.recent().some((r) => r.type === 'download' && r.target === page), zone: /ZoneId=3/.test(read(`${page}:Zone.Identifier`)) };
      console.log(`[smoke] downloads=${JSON.stringify({ dl, saved })}`);
      check('a download saves to Downloads without overwriting, marked as from the internet, and lands in Recent; Save page as writes the page',
        dl.file === 'acc-smoke (1).txt' && dl.text === 'acc-smoke download' && dl.kept === 'already here' && /ZoneId=3/.test(dl.zone)
          && saved.html && saved.recent && saved.zone, { dl, saved });
    }
    console.log(`[smoke] extensions=${JSON.stringify(listExtensions(browseSession))}`);
    // The MCP server as a client would find it: no token must fail, the file's token must work.
    try {
      const { url, token } = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'mcp.json'), 'utf8'));
      const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
      const without = (await fetch(url, { method: 'POST', body })).status;
      const withToken = (await fetch(url, { method: 'POST', body, headers: { Authorization: `Bearer ${token}` } })).status;
      console.log(`[smoke] mcp ${url} without-token=${without} with-token=${withToken}`);
      check('MCP refuses a call without the token and answers with it', without === 401 && withToken === 200, { without, withToken });

      // AT-13: a web page in a tab asks for the harness's control surfaces. The page is the real
      // example.com, so this runs with a web origin's rights. Nothing may come back readable.
      // The gateway comes in H3; the Control API is a named pipe whose token sits in the Core's
      // operator-only data folder, so the page tries that file, the MCP server and Houston's own pages.
      if (!process.env.ACC_SMOKE_URL) {
        const controlFile = `file:///${path.join(dataDir(), 'control.json').replaceAll('\\', '/')}`;
        const at13 = await tab.view.webContents.executeJavaScript(`(async () => {
          const read = async (u, init) => {
            try {
              const r = await fetch(u, init);
              // An opaque no-cors answer has status 0 and no body: the page learned nothing.
              return r.type === 'opaque' ? 'opaque' : 'read ' + r.status + ': ' + (await r.text()).slice(0, 60);
            } catch (e) { return 'refused: ' + e.message; }
          };
          const rpc = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
          return {
            mcp: await read(${JSON.stringify(url)}, { method: 'POST', body: rpc, headers: { 'content-type': 'application/json' } }),
            mcpNoCors: await read(${JSON.stringify(url)}, { method: 'POST', body: rpc, mode: 'no-cors' }),
            controlFile: await read(${JSON.stringify(controlFile)}),
            settings: await read('acc://settings/'),
            transcript: await read('acc://transcript/00000000-0000-0000-0000-000000000000'),
            session: await read('acc://session/00000000-0000-0000-0000-000000000000'),
          };
        })()`);
        // Last: try to navigate the tab to an app page; it must stay on the web page.
        await tab.view.webContents.executeJavaScript(`location.href = 'acc://settings/'`).catch(() => {});
        await wait(1500);
        at13.navigated = tab.view.webContents.getURL();
        console.log(`[smoke] at13=${JSON.stringify(at13)}`);
        check('AT-13: a web page can\'t read the MCP server, the Core\'s control file or Houston\'s own pages, nor navigate to one',
          [at13.mcp, at13.mcpNoCors, at13.controlFile, at13.settings, at13.transcript, at13.session].every((r) => !String(r).startsWith('read'))
            && /^https:\/\/example\.com/.test(at13.navigated), at13);
      }
      const call = (/** @type {string} */ name, /** @type {object} */ args) => fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } }),
      }).then((r) => r.json()).then((r) => r.result?.structuredContent ?? r);
      // Answer the confirm bar the way a person would, and say what it showed (null: no bar).
      const answerBar = async () => {
        await wait(500);
        return wc.executeJavaScript(`(() => {
          const bar = document.getElementById('confirm-bar');
          const text = bar.hidden ? null : { cmd: document.getElementById('confirm-cmd').textContent, where: document.getElementById('confirm-where').textContent };
          if (text) document.getElementById('confirm-run').click();
          return text;
        })()`);
      };
      // HOU-SEC-001: each new address waits on the bar, and the tab opens in the agent partition, without the
      // browse session's cookies; the same address again doesn't ask, another one on that host does.
      await browseSession.cookies.set({ url: 'https://example.org/', name: 'houston_smoke', value: 'signed-in' });
      const opening = call('open_tab', { url: 'example.org', background: true });
      const openBar = await answerBar();
      const opened = await opening;
      const sameUrl = call('open_tab', { url: 'example.org', background: true });
      const sameBar = await answerBar();
      const same = await sameUrl;
      const otherUrl = call('open_tab', { url: 'https://example.org/again', background: true });
      const otherBar = await answerBar();
      const again = await otherUrl;
      const agentTab = tabs.tabs.get(opened?.id);
      const agentCookies = agentTab ? await agentTab.view.webContents.session.cookies.get({ url: 'https://example.org/' }) : null;
      const cookieless = { partition: agentTab ? agentTab.view.webContents.session !== browseSession : null, cookies: agentCookies?.map((c) => c.name) ?? null, listed: (await call('list_tabs', {}))?.tabs?.find((/** @type {any} */ t) => t.id === opened?.id)?.cookieless };
      console.log(`[smoke] mcp open_tab bar=${JSON.stringify(openBar)} same=${JSON.stringify(sameBar)} other=${JSON.stringify(otherBar)} opened=${JSON.stringify(opened)} again=${JSON.stringify(again)} cookieless=${JSON.stringify(cookieless)}`);
      check('open_tab shows the whole address on the bar, opens on Run, asks again for a new address on the same host but not for the same one (HOU-SEC-001)',
        openBar?.cmd === 'https://example.org' && /without your cookies/.test(openBar.where) && Number.isInteger(opened?.id) && /example\.org/.test(opened?.url)
          && sameBar === null && Number.isInteger(same?.id) && otherBar?.cmd === 'https://example.org/again' && Number.isInteger(again?.id), { openBar, sameBar, otherBar, opened, same, again });
      check("an MCP client's tab has none of the browse session's cookies (HOU-SEC-001)", cookieless.partition === true && Array.isArray(cookieless.cookies) && !cookieless.cookies.includes('houston_smoke') && cookieless.listed === true, cookieless);
      const listed = await call('list_tabs', {});
      const found = await call('sidebar_search', { query: 'README', limit: 5 });
      const recent = await call('recent', { limit: 3 });
      console.log(`[smoke] mcp list_tabs=${JSON.stringify(listed)}`);
      check('list_tabs lists the opened tab', listed?.tabs?.some((/** @type {any} */ t) => t.id === opened?.id), listed);
      check('sidebar_search answers', Array.isArray(found?.bookmarks) && Array.isArray(found?.recent), found?.errors);
      check('Hub: sidebar_search finds files', found?.files?.length > 0, found?.errors);
      console.log(`[smoke] mcp sidebar_search files=${found.files?.length} bookmarks=${found.bookmarks?.length} recent=${found.recent?.length} errors=${JSON.stringify(found.errors)}`);
      console.log(`[smoke] mcp recent items=${recent.items?.length}`);
      // terminal_run waits on the confirm bar; click Run the way a person would.
      // Prints the URL the terminal was given, so shell.png shows ACC_MCP_URL arrived.
      const ran = call('terminal_run', { command: 'Write-Output "acc-smoke $env:ACC_MCP_URL"' });
      await wait(500);
      const shown = await wc.executeJavaScript(`(() => {
        const bar = document.getElementById('confirm-bar');
        const text = bar.hidden ? null : document.getElementById('confirm-cmd').textContent;
        const who = document.getElementById('confirm-who').textContent;
        const where = document.getElementById('confirm-where').textContent;
        document.getElementById('confirm-run').click();
        return { text, who, where };
      })()`);
      const ranOut = await ran;
      console.log(`[smoke] mcp terminal_run bar=${JSON.stringify(shown)} result=${JSON.stringify(ranOut)}`);
      check('terminal_run shows the exact command on the bar, who asked and that it runs uncontained, and runs on Run', shown?.text === 'Write-Output "acc-smoke $env:ACC_MCP_URL"' && shown.who === 'An MCP client that gave no name' && /runs as you, with no container/.test(shown.where) && ranOut?.ran === true, { shown, ranOut });
      // The loop closed: the terminal's output and the page's text, read back.
      // Wait for the output: a fresh PowerShell can take several seconds to print on a busy
      // machine. Polled from the buffer directly, so the MCP log gets one terminal_read.
      const printed = /acc-smoke http:\/\/127\.0\.0\.1:\d+\/mcp/;
      for (let i = 0; i < 30 && !printed.test(cleanOutput(terminals.read(ranOut?.terminal)?.raw || '')); i++) await wait(500);
      const output = await call('terminal_read', { lines: 5 });
      const sessions = await call('list_terminals', {});
      console.log(`[smoke] mcp list_terminals=${JSON.stringify(sessions)}`);
      // HOU-SEC-002: the user's own terminal (the one opened at start) is neither listed nor read until they share it.
      const own = terminals.listSessions().find((t) => !t.run && !t.agent);
      const ownBefore = own ? await call('terminal_read', { terminal: own.id, lines: 1 }) : null;
      if (own) terminals.setShared(own.id, true);
      const ownShared = own ? await call('terminal_read', { terminal: own.id, lines: 1 }) : null;
      const ownListed = own ? (await call('list_terminals', {}))?.terminals?.some((/** @type {any} */ t) => t.id === own.id) : null;
      if (own) terminals.setShared(own.id, false);
      const shareCheck = { own: own?.id ?? null, unlisted: !sessions?.terminals?.some((/** @type {any} */ t) => t.id === own?.id), before: JSON.stringify(ownBefore).slice(0, 160), shared: ownShared?.terminal ?? null, listed: ownListed };
      console.log(`[smoke] terminal share=${JSON.stringify(shareCheck)}`);
      check("the user's own terminal is left out of list_terminals and refused by terminal_read until they share it (HOU-SEC-002)",
        own !== undefined && shareCheck.unlisted && /isn't shared with agents/.test(shareCheck.before) && shareCheck.shared === own.id && shareCheck.listed === true, shareCheck);
      console.log(`[smoke] mcp terminal_read terminal=${output.terminal} text=${JSON.stringify(output.text?.slice(-200))}`);
      check('terminal_read reads back what the command printed, with the MCP address it was given', output.terminal === ranOut?.terminal && /acc-smoke http:\/\/127\.0\.0\.1:\d+\/mcp/.test(output.text || ''), output.text?.slice(-200));
      check('list_terminals shows the new terminal as active', sessions?.terminals?.some((/** @type {any} */ s) => s.id === ranOut?.terminal && s.active), sessions);
      // Managed runs: the run ends with its session, and its exit code is the result.
      // One that succeeds (the one above), one that fails with a code, one cancelled by
      // closing its terminal. Each needs a Run click, given the way a person would.
      const settle = async (/** @type {number} */ run) => {
        let s = null;
        for (let i = 0; i < 60; i++) {
          s = await call('run_status', { run, lines: 5 });
          if (s?.state && s.state !== 'running') break;
          await wait(250);
        }
        return s;
      };
      const clickRun = () => wc.executeJavaScript(`(() => { const b = document.getElementById('confirm-run'); const shown = !document.getElementById('confirm-bar').hidden; b.click(); return shown; })()`);
      const ok = await settle(ranOut?.run);
      const failing = call('terminal_run', { command: 'Write-Output ("about to " + "fail"); cmd /c exit 3' });
      await wait(500);
      await clickRun();
      const failed = await settle((await failing)?.run);
      const slow = call('terminal_run', { command: 'Start-Sleep -Seconds 60' });
      await wait(500);
      await clickRun();
      const slowRun = await slow;
      await wait(1500);
      const before = await call('run_status', { run: slowRun?.run });
      // The run tab's ×, the way a person cancels it.
      await wc.executeJavaScript(`[...document.querySelectorAll('#term-tabs .term-tab.run')].pop()?.querySelector('.close')?.click()`);
      const cancelled = await settle(slowRun?.run);
      const runRun = { ok, failed, before: before?.state, cancelled };
      console.log(`[smoke] runs=${JSON.stringify(runRun)}`);
      check('terminal_run returns a run id; run_status reports success, a failure\'s exit code, and a cancel from closing the terminal',
        ok?.state === 'succeeded' && ok.exitCode === 0 && /acc-smoke http:\/\/127\.0\.0\.1:\d+\/mcp/.test(ok.output)
        && failed?.state === 'failed' && failed.exitCode === 3 && /about to fail/.test(failed.output)
        && before?.state === 'running' && cancelled?.state === 'cancelled' && cancelled.exitCode === null, runRun);
      // The same three in the MCP panel's Agent work, newest first, each with how it ended.
      const work = await wc.executeJavaScript(`[...document.querySelectorAll('#panel-mcp .row.work')].slice(0, 3).map((r) => [r.className.split(' ').pop(), r.querySelector('.name').textContent, r.querySelector('.sub').textContent])`);
      console.log(`[smoke] work=${JSON.stringify(work)}`);
      check('the MCP panel lists each run under Agent work: what was asked and how it ended',
        JSON.stringify(work.map((/** @type {string[]} */ w) => w[0])) === '["cancelled","failed","succeeded"]'
        && work[0][1] === 'Start-Sleep -Seconds 60' && work[1][2] === 'failed (exit 3)' && work[2][2] === 'finished (exit 0)', work);
      // Run history: searching the MCP panel finds the failing run by its output (its
      // command builds the text, so only the output has it whole), and a click opens its
      // log as a script-free page. runs.json has all three.
      const history = await wc.executeJavaScript(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const box = document.getElementById('runs-search');
        box.value = 'about to fail';
        box.dispatchEvent(new Event('input'));
        await pause(600);
        const rows = [...document.querySelectorAll('#mcp-list .row.run')].map((r) => [r.querySelector('.name').textContent, r.querySelector('.sub').textContent]);
        document.querySelector('#mcp-list .row.run')?.click();
        box.value = '';
        box.dispatchEvent(new Event('input'));
        return { rows };
      })()`);
      for (let i = 0; i < 40 && !tabs.list().some((t) => t.url.startsWith('acc://runlog/')); i++) await wait(250);
      const runTab = tabs.list().find((t) => t.url.startsWith('acc://runlog/'));
      const runView = runTab && tabs.tabs.get(runTab.id);
      if (runView) {
        for (let i = 0; i < 40 && runView.view.webContents.isLoading(); i++) await wait(100);
        history.page = await runView.view.webContents.executeJavaScript(`({ url: location.href, h1: document.querySelector('h1')?.textContent, note: document.querySelector('.note')?.textContent, text: document.querySelector('pre')?.textContent ?? '', scripts: document.scripts.length })`);
        tabs.close(runTab.id);
      }
      const saved = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'runs.json'), 'utf8'));
      history.saved = saved.map((/** @type {any} */ r) => r.state);
      console.log(`[smoke] history=${JSON.stringify(history)}`);
      check('the MCP panel\'s run search finds a run by its output, and a click opens its log as a page; runs.json keeps the runs',
        history.rows.length === 1 && history.rows[0][0].includes('cmd /c exit 3') && /about to fail/.test(history.rows[0][1])
        && history.page?.url === `acc://runlog/${failed?.run}` && /failed \(exit 3\)/.test(history.page.note || '') && /about to fail/.test(history.page.text) && history.page.scripts === 0
        && JSON.stringify(history.saved.slice(-3)) === '["succeeded","failed","cancelled"]', history);
      console.log(`[smoke] terminal raw tail=${JSON.stringify(terminals.read()?.raw?.slice(-400))}`);
      // HOU-SEC-001: the user's own tab is read only after Run, once per page; the client's own tab at once.
      const reading = call('read_tab', { tab: tab.view.webContents.id });
      const readBar = await answerBar();
      const page = await reading;
      const rereading = call('read_tab', { tab: tab.view.webContents.id });
      const rereadBar = await answerBar();
      await rereading;
      const ownTab = opened?.id ? call('read_tab', { tab: opened.id }) : null;
      const ownBar = ownTab ? await answerBar() : 'no tab';
      const ownPage = ownTab ? await ownTab : null;
      console.log(`[smoke] mcp read_tab bar=${JSON.stringify(readBar)} reread=${JSON.stringify(rereadBar)} own=${JSON.stringify(ownBar)} title=${JSON.stringify(page.title)} chars=${page.text?.length} truncated=${page.truncated} start=${JSON.stringify(page.text?.slice(0, 60))}`);
      if (!process.env.ACC_SMOKE_URL) check('read_tab reads the page text', /Example Domain/.test(page.title || '') && page.text?.length > 0, page.title);
      check("read_tab asks before reading the user's own tab, once per page, and reads a tab the client opened at once (HOU-SEC-001)",
        /^https:\/\/example\.com/.test(String(readBar?.cmd)) && /read the text of your tab/.test(String(readBar?.where)) && rereadBar === null && ownBar === null && typeof ownPage?.text === 'string', { readBar, rereadBar, ownBar, ownPage: ownPage?.title });
      // cron_tasks answers with the list, or says what to set when Cronsole isn't configured.
      const cronOut = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cron_tasks', arguments: {} } }),
      }).then((r) => r.json());
      console.log(`[smoke] mcp cron_tasks tasks=${cronOut.result?.structuredContent?.tasks?.length ?? null} error=${JSON.stringify(cronOut.result?.isError ? cronOut.result.content?.[0]?.text?.slice(0, 80) : null)}`);
      check('cron_tasks answers with a list or says what to set', Array.isArray(cronOut.result?.structuredContent?.tasks) || cronOut.result?.isError === true, cronOut.error);
      check('Cronsole: cron_tasks lists tasks', cronOut.result?.structuredContent?.tasks?.length > 0, cronOut.result?.content?.[0]?.text?.slice(0, 120), { live: true });
      // Find in page on example.com: type a word and read the match count.
      tabs.activate(tab.id);
      const finder = await wc.executeJavaScript(`(async () => {
        document.getElementById('find-form').hidden = false;
        const i = document.getElementById('find-input');
        i.value = 'domain';
        i.dispatchEvent(new Event('input'));
        await new Promise((r) => setTimeout(r, 800));
        const count = document.getElementById('find-count').textContent;
        document.getElementById('find-close').click();
        return { count, hidden: document.getElementById('find-form').hidden };
      })()`);
      console.log(`[smoke] find=${JSON.stringify(finder)}`);
      if (!process.env.ACC_SMOKE_URL) check('find in page counts matches and closes', /^[1-9]\d*\/[1-9]\d*$/.test(finder.count) && finder.hidden, finder);
      // Browser actions on example.com, attached the way its right-click menu would: a field
      // added for the check (pinned on top: the page's own script draws over its middle),
      // filled, then the page's link clicked, each after Run on the bar.
      if (!process.env.ACC_SMOKE_URL) {
        const page = tab.view.webContents;
        const unattached = await call('tab_elements', {});
        tabs.setAgentTab(tab.id);
        await page.executeJavaScript(`document.body.insertAdjacentHTML('afterbegin', '<input aria-label="smoke field" style="position:fixed;top:8px;left:8px;z-index:2147483647">')`);
        const listed = await call('tab_elements', {});
        const field = listed?.elements?.find((/** @type {any} */ e) => e.label === 'smoke field');
        const link = listed?.elements?.find((/** @type {any} */ e) => e.tag === 'a');
        const shotOut = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'tab_screenshot', arguments: {} } }),
        }).then((r) => r.json());
        const image = shotOut.result?.content?.[0];
        /** Answer the bar with Run and say what it showed. */
        const runBar = () => wc.executeJavaScript(`(() => {
          const shown = document.getElementById('confirm-bar').hidden ? null : [document.getElementById('confirm-cmd').textContent, document.getElementById('confirm-where').textContent];
          document.getElementById('confirm-run').click();
          return shown;
        })()`);
        const filling = call('tab_fill', { ref: field?.ref, text: 'hello smoke' });
        await wait(500);
        const fillBar = await runBar();
        const filled = await filling;
        const value = await page.executeJavaScript(`document.querySelector('input[aria-label="smoke field"]')?.value`);
        const clicking = call('tab_click', { ref: link?.ref });
        await wait(500);
        const clickBar = await runBar();
        const clicked = await clicking;
        for (let i = 0; i < 40 && /^https:\/\/example\.com/.test(page.getURL()); i++) await wait(250);
        const after = page.getURL();
        console.log(`[smoke] tab actions unattached=${JSON.stringify(unattached?.result?.content?.[0]?.text ?? unattached)} elements=${JSON.stringify(listed?.elements)} image=${image?.type}:${image?.data?.length} fill=${JSON.stringify([fillBar, filled, value])} click=${JSON.stringify([clickBar, clicked])} after=${after}`);
        check('tab_elements needs an attached tab, then lists its field and link; tab_screenshot gives an image',
          /attached/.test(String(unattached?.result?.content?.[0]?.text)) && field?.fillable === true && link && image?.type === 'image' && image.data.length > 1000, { unattached, field, link, image: image?.type });
        check('tab_fill and tab_click show the element and host on the bar, then type and click for real',
          fillBar?.[0] === 'type "hello smoke" into text field "smoke field"' && /example\.com/.test(fillBar?.[1]) && filled?.filled === true && value === 'hello smoke'
          && /^click link /.test(clickBar?.[0]) && clicked?.clicked === true && !/^https:\/\/example\.com/.test(after), { fillBar, filled, value, clickBar, clicked, after });
        tabs.setAgentTab(null);
        page.navigationHistory.goBack();
        for (let i = 0; i < 40 && !/^https:\/\/example\.com/.test(page.getURL()); i++) await wait(250);
        await wait(1000);
      }
    } catch (err) {
      check('the MCP checks ran', false, err instanceof Error ? err.message : err);
    }
    // The shell menu's profiles, a non-PowerShell session, and a Files click landing
    // on a document page (the right-click menu itself is native and needs a person).
    const shellChecks = await wc.executeJavaScript(`(async () => {
      const shells = (await window.acc.info()).shells.map((s) => s.id);
      const cmd = await window.acc.term.create({ shell: 'cmd' });
      await window.acc.term.kill(cmd.id);
      const md = [...document.querySelectorAll('#panel-search .row')].find((r) => /\\.md$/i.test(r.querySelector('.name')?.textContent || ''));
      md?.click();
      return { shells, cmd: [cmd.shell, cmd.powershell], clicked: md?.querySelector('.name')?.textContent ?? null };
    })()`);
    // Project Hub renders the file first; give it up to 10 s rather than a fixed wait.
    for (let i = 0; i < 40 && !tabs.list().some((t) => t.url.startsWith('acc://doc/')); i++) await wait(250);
    await wait(1000);
    console.log(`[smoke] shells=${JSON.stringify(shellChecks)} tabs=${JSON.stringify(tabs.list().map((t) => t.url))}`);
    check('the shell menu offers PowerShell 7, and Command Prompt starts as not-PowerShell', shellChecks.shells.includes('pwsh') && shellChecks.cmd[1] === false, shellChecks);
    const doc = tabs.list().find((t) => t.url.startsWith('acc://doc/'));
    const docTab = doc && tabs.tabs.get(doc.id);
    if (docTab) {
      const page = await docTab.view.webContents.executeJavaScript(
        `({ title: document.title, headings: document.querySelectorAll('h1, h2').length, images: [...document.images].map((i) => [i.src.slice(0, 60), i.naturalWidth]).slice(0, 3), sidebar: Boolean(document.querySelector('aside, nav#sidebar')) })`);
      console.log(`[smoke] doc page=${JSON.stringify(page)}`);
      check('Hub: a Markdown file opens as a document page without a second sidebar', page.headings > 0 && !page.sidebar, page);
      await shot('doc.png', docTab.view.webContents);
    } else {
      check('Hub: a Markdown file opens as a document page', false, 'no acc://doc tab');
    }
    // Settings › Project Hub reads the built-in engine's folders and scan depth, and refuses a
    // network path before the scanner hears of it; Settings › Files › Dot-folders first saves
    // to layout.json. Nothing in the profile's Project Hub config is changed.
    await wc.executeJavaScript(`document.getElementById('settings-open').click()`);
    for (let i = 0; i < 60 && !(await wc.executeJavaScript(`Boolean(document.querySelector('#prefs-hub .pref-folder, #prefs-hub .pref-depth, #prefs-hub .pref-error'))`)); i++) await wait(250);
    const hubPrefs = await wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const box = document.getElementById('prefs-hub');
      const folders = box.querySelectorAll('.pref-folder').length;
      const depth = Number(box.querySelector('.pref-depth')?.value);
      const dir = box.querySelector('input[aria-label="Folder path"]');
      dir.value = '//server/share';
      [...box.querySelectorAll('button')].find((b) => b.textContent === 'Add folder').click();
      await pause(500);
      const refused = box.querySelector('.pref-error')?.textContent || '';
      dir.value = '';
      document.getElementById('pref-dotsFirst').click();
      await pause(500);
      const on = document.getElementById('pref-dotsFirst').checked;
      document.getElementById('pref-dotsFirst').click();
      await pause(500);
      const off = !document.getElementById('pref-dotsFirst').checked;
      // Panel layout presets (HOU-UX-009): Focus on the terminal sizes it past the default, Default puts it back.
      const termH = () => getComputedStyle(document.documentElement).getPropertyValue('--term-h').trim();
      document.querySelector('[data-preset="terminal"]')?.click();
      await pause(200);
      const focused = termH();
      document.querySelector('[data-preset="default"]')?.click();
      await pause(200);
      return { folders, depth, refused, on, off, presets: { focused, reset: termH() } };
    })()`).catch((/** @type {Error} */ err) => ({ error: err.message }));
    await wc.executeJavaScript(`document.getElementById('prefs-close')?.click()`);
    // Closing Settings gives focus back to what opened it (HOU-UX-016).
    hubPrefs.focusBack = await wc.executeJavaScript(`(async () => {
      const b = document.getElementById('settings-open');
      b.focus();
      b.click();
      for (let i = 0; i < 20 && document.getElementById('prefs').hidden; i++) await new Promise((r) => setTimeout(r, 100));
      document.getElementById('prefs-close')?.click();
      return document.activeElement?.id ?? null;
    })()`).catch((/** @type {Error} */ err) => err.message);
    console.log(`[smoke] hub settings=${JSON.stringify(hubPrefs)}`);
    check('Settings › Files: Focus on the terminal sizes the terminal panel, Default puts it back to 280 px and saves it (HOU-UX-009)',
      Boolean(hubPrefs.presets && parseInt(hubPrefs.presets.focused, 10) > 280 && hubPrefs.presets.reset === '280px' && store.layout().terminalHeight === 280), hubPrefs.presets);
    check('closing Settings gives focus back to the button that opened it (HOU-UX-016)', hubPrefs.focusBack === 'settings-open', hubPrefs.focusBack);
    // The bookmark manager does the same, opened as Ctrl+Shift+O opens it.
    await wc.executeJavaScript(`document.getElementById('settings-open').focus()`);
    wc.send('shortcut', 'bookmark-manager');
    const bmgr = await wc.executeJavaScript(`(async () => {
      for (let i = 0; i < 30 && document.activeElement?.id !== 'bmgr-search'; i++) await new Promise((r) => setTimeout(r, 100));
      const inside = document.activeElement?.id ?? null;
      document.getElementById('bmgr-close').click();
      return { inside, back: document.activeElement?.id ?? null };
    })()`).catch((/** @type {Error} */ err) => ({ error: err.message }));
    check('closing the bookmark manager gives focus back to what had it', bmgr.inside === 'bmgr-search' && bmgr.back === 'settings-open', bmgr);
    check("Settings shows Project Hub's folders and scan depth, and refuses a network folder before the scanner hears of it",
      hubPrefs.folders > 0 && hubPrefs.depth >= 1 && hubPrefs.depth <= 32 && /full path to a folder on this machine/.test(hubPrefs.refused), hubPrefs);
    check('Settings › Files › Dot-folders first saves and turns off again', hubPrefs.on === true && hubPrefs.off === true && store.layout().dotsFirst === false, hubPrefs);
    // View › Projects: Project Hub's overview from the last scan, no scripts; a README link on it opens as a document page in the same tab.
    Menu.getApplicationMenu()?.items.flatMap((m) => m.submenu?.items ?? []).find((m) => m.label === 'Projects')?.click();
    for (let i = 0; i < 40 && !tabs.list().some((x) => x.url.startsWith('acc://projects/')); i++) await wait(250);
    const pTab = tabs.list().find((x) => x.url.startsWith('acc://projects/'));
    const pView = pTab && tabs.tabs.get(pTab.id);
    /** @type {any} */
    let projects = { error: 'no acc://projects tab' };
    if (pView) {
      for (let i = 0; i < 40 && pView.view.webContents.isLoading(); i++) await wait(100);
      projects = await pView.view.webContents.executeJavaScript(`(() => {
        const a = document.querySelector('#readmes ~ ul a[href^="acc://doc/"]');
        const out = { h1: document.querySelector('h1')?.textContent, h2: [...document.querySelectorAll('h2')].map((h) => h.textContent), scripts: document.scripts.length, link: a?.getAttribute('href') ?? null };
        a?.click();
        return out;
      })()`);
      for (let i = 0; i < 40 && !pView.view.webContents.getURL().startsWith('acc://doc/'); i++) await wait(250);
      projects.after = pView.view.webContents.getURL();
      tabs.close(pTab.id);
    }
    console.log(`[smoke] projects=${JSON.stringify(projects)}`);
    check('View › Projects shows Project Hub\'s repos, CLI runtimes and READMEs with no scripts, and a README link on it opens the document in that tab',
      projects.h1 === 'Projects' && projects.scripts === 0 && ['Repos', 'CLI runtimes', 'READMEs'].every((h) => projects.h2?.includes(h))
      && Boolean(projects.link) && projects.after === projects.link, projects);
    // A new tab shows Home, as a tab in the strip; its ⚙ opens Settings at Start and new tab, its first
    // section; a section turned off there leaves Home when Settings closes, and comes back when turned on.
    // The close above told the window which tab is active now, on another channel than the click below:
    // a click that overtakes it shows Home, and the late 'tab:activated' hides it again. So wait for the strip.
    for (let i = 0; i < 40 && !(await wc.executeJavaScript(`document.querySelector('#tab-list .tab.active')?.dataset.id === '${tabs.activeId}'`)); i++) await wait(50);
    await wc.executeJavaScript(`document.getElementById('new-tab')?.click()`);
    await wait(300);
    const homePrefs = await wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const runsCard = () => document.querySelector('#home .home-card[aria-label="Scheduled runs"]');
      const shown = !document.getElementById('home').hidden && Boolean(document.querySelector('#tab-list .home-tab.active'));
      const cards = [...document.querySelectorAll('#home .home-card')].filter((c) => !c.hidden).map((c) => c.getAttribute('aria-label'));
      const btn = document.querySelector('#home .home-tool[aria-label^="Choose what Home shows"]');
      btn?.click();
      for (let i = 0; i < 20 && !document.getElementById('pref-homeSections-runs'); i++) await pause(100);
      const box = document.getElementById('pref-homeSections-runs');
      box?.click();
      await pause(500);
      const first = document.querySelector('#prefs-main h2')?.textContent;
      const open = !document.getElementById('prefs').hidden;
      const off = box ? !box.checked : null;
      document.getElementById('prefs-close')?.click();
      await pause(300);
      return { shown, cards, button: Boolean(btn), first, open, off, back: !document.getElementById('home').hidden, runsHidden: runsCard()?.hidden };
    })()`).catch((/** @type {Error} */ err) => ({ error: err.message }));
    homePrefs.saved = store.layout().homeSections;
    await wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('settings-open').click();
      for (let i = 0; i < 20 && !document.getElementById('pref-homeSections-runs'); i++) await pause(100);
      await pause(200);
      const box = document.getElementById('pref-homeSections-runs');
      if (box && !box.checked) box.click();
      await pause(500);
      document.getElementById('prefs-close')?.click();
    })()`);
    homePrefs.restored = store.layout().homeSections.includes('runs');
    // Whatever happened above, the rest of the run sees every section.
    if (!homePrefs.restored) store.saveLayout({ homeSections: HOME_SECTIONS.map(([id]) => id) });
    console.log(`[smoke] home prefs=${JSON.stringify(homePrefs)}`);
    check("a new tab shows Home, its ⚙ opens Start and new tab, and a section turned off there leaves Home",
      homePrefs.shown && Array.isArray(homePrefs.cards) && homePrefs.cards.includes('Workspaces') && homePrefs.cards.includes('Scheduled runs')
        && homePrefs.button && homePrefs.open && homePrefs.first === 'Start and new tab' && homePrefs.off === true && !homePrefs.saved?.includes('runs')
        && homePrefs.back && homePrefs.runsHidden === true && homePrefs.restored, homePrefs);
    // The MCP calls above, in the sidebar's MCP panel and at the end of mcp.log.
    const panel = await wc.executeJavaScript(`[...document.querySelectorAll('#panel-mcp .row.call .name')].map((n) => n.textContent.split(' ')[0])`);
    const logged = fs.readFileSync(path.join(app.getPath('userData'), 'logs', 'mcp.log'), 'utf8').trim().split('\n').slice(-20)
      .map((l) => { const e = JSON.parse(l); return `${e.tool || e.method}:${e.ok ? 'ok' : e.status || 'err'}`; });
    console.log(`[smoke] mcp log panel=${JSON.stringify(panel)} file=${JSON.stringify(logged)}`);
    check('MCP calls show in the panel and in mcp.log', panel.includes('terminal_run') && logged.some((/** @type {string} */ l) => l.startsWith('terminal_run:')), { panel, logged });
    // mcp.json holds the MCP token: the profile folder must have dropped %TEMP%'s / %APPDATA%'s inherited access (core/acl.js).
    if (process.platform === 'win32') {
      const acl = execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [app.getPath('userData')], { encoding: 'utf8', windowsHide: true });
      check("the app's folder, where mcp.json is, is the operator's and SYSTEM's alone: nothing inherited", !hasInherited(acl), { acl: acl.split('\n').length });
    }
    // The Chat tab: what it tells the user (model and missing variables only; the key never leaves main).
    // + page reads the active tab, so make that example.com rather than whatever an earlier check left.
    const example = tabs.list().find((t) => /^https:\/\/example\.com/.test(t.url));
    if (example) tabs.activate(example.id);
    await wait(300);
    const chatPanel = await wc.executeJavaScript(`(async () => {
      const s = document.getElementById('search');
      s.value = '';
      s.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 300));
      // The chat pane opens on the right, beside the sidebar, and the browser area gives up its width.
      const contentBefore = document.getElementById('content').getBoundingClientRect().width;
      if (document.getElementById('app').classList.contains('no-chat')) document.getElementById('chat-toggle').click();
      await new Promise((r) => setTimeout(r, 300));
      const pane = {
        width: Math.round(document.getElementById('chat-pane').getBoundingClientRect().width),
        shrunk: Math.round(contentBefore - document.getElementById('content').getBoundingClientRect().width),
        filesShown: !document.getElementById('panel-files').hidden && !document.getElementById('app').classList.contains('no-sidebar'),
        pressed: document.getElementById('chat-toggle').getAttribute('aria-pressed'),
      };
      // + page reads the active tab into the context tray; the row says what it is and
      // holds the exact text that would go; ✕ takes it out.
      const tray = document.getElementById('chat-tray');
      document.getElementById('chat-attach-page').click();
      for (let i = 0; i < 150 && tray.hidden; i++) await new Promise((r) => setTimeout(r, 100));
      const row = tray.querySelector('.tray-item');
      const shownRow = row && {
        label: row.querySelector('.tray-label').textContent,
        detail: row.querySelector('.tray-detail').textContent,
        exact: row.querySelector('pre').textContent.slice(0, 80),
        dest: document.getElementById('chat-tray-dest').textContent,
      };
      row?.querySelector('.tray-remove').click();
      return { info: await window.acc.chat.info(), pane, shownRow, removed: tray.hidden, shown: document.getElementById('chat-log').textContent.slice(-200) };
    })()`);
    console.log(`[smoke] chat=${JSON.stringify(chatPanel)}`);
    check('the Chat panel never gets the key', Array.isArray(chatPanel.info?.missing) && !('apiKey' in (chatPanel.info || {})), chatPanel.info);
    const pn = chatPanel.pane;
    check('💬 opens the chat pane on the right beside Files, and the browser area narrows to make room',
      pn.width >= 260 && Math.abs(pn.shrunk - pn.width - 4) <= 2 && pn.filesShown && pn.pressed === 'true', pn);
    const tr = chatPanel.shownRow;
    check('+ page puts the tab in the context tray with its exact text and destination, and ✕ removes it',
      Boolean(tr && tr.label.startsWith('Page: ') && /characters/.test(tr.detail) && tr.exact.startsWith('{') && /api\.anthropic\.com/.test(tr.dest) && chatPanel.removed), tr);
    // Conversations: scripts/smoke.js seeds an old chat.json, which should arrive as the
    // first listed conversation; then search, rename, New, open it again, delete it.
    if (process.env.ACC_SMOKE_SEEDED === '1') {
      const convRun = await wc.executeJavaScript(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const $ = (id) => document.getElementById(id);
        const names = () => [...document.querySelectorAll('#chat-conv-list .conv-row .conv-name')].map((e) => e.textContent);
        const search = async (q) => { $('chat-conv-search').value = q; $('chat-conv-search').dispatchEvent(new Event('input')); await pause(400); };
        $('chat-conv-title').click();
        await pause(400);
        const migrated = names();
        await search('RELEASE ship');
        const hit = { names: names(), snippet: document.querySelector('#chat-conv-list .conv-snippet')?.textContent || '' };
        await search('nothing-like-this');
        const miss = names().length;
        const { list } = await window.acc.chat.list('');
        await window.acc.chat.rename(list[0].id, 'Shipping notes');
        await search('');
        const renamed = names();
        $('chat-new').click();
        await pause(400);
        const fresh = { title: $('chat-conv-title').textContent, users: document.querySelectorAll('#chat-log .chat-msg.user').length };
        $('chat-conv-title').click();
        await pause(400);
        document.querySelector('#chat-conv-list .conv-row').click();
        await pause(400);
        const reopened = { title: $('chat-conv-title').textContent, log: $('chat-log').textContent.includes('how do I ship acme-api') };
        $('chat-conv-title').click();
        await pause(400);
        const del = document.querySelector('#chat-conv-list .conv-delete');
        del.click();
        const armed = del.textContent;
        del.click();
        await pause(500);
        const after = { names: names(), title: $('chat-conv-title').textContent };
        $('chat-conv-title').click();
        return { migrated, hit, miss, renamed, fresh, reopened, armed, after };
      })()`);
      const dataDir = app.getPath('userData');
      const files = { legacy: fs.existsSync(path.join(dataDir, 'chat.json')), index: fs.existsSync(path.join(dataDir, 'chats', 'default', 'index.json')) };
      console.log(`[smoke] conversations=${JSON.stringify(convRun)} files=${JSON.stringify(files)}`);
      check('an old chat.json becomes the first conversation; search, rename, New, reopen and delete work',
        convRun.migrated[0] === 'Smoke: how do I ship acme-api?' && convRun.hit.names.length === 1 && /release/i.test(convRun.hit.snippet) && convRun.miss === 0
        && convRun.renamed[0] === 'Shipping notes' && /^New conversation/.test(convRun.fresh.title) && convRun.fresh.users === 0
        && /^Shipping notes/.test(convRun.reopened.title) && convRun.reopened.log && convRun.armed === 'Delete?'
        && convRun.after.names.length === 0 && /^New conversation/.test(convRun.after.title) && !files.legacy && files.index, { convRun, files });
    }
    // The Cron tab (Cronsole's tasks through its MCP server, when HOUSTON_CRONSOLE_MCP is set):
    // the first task with recorded runs unfolds them and its newest opens as an acc://run
    // page; then Open Cronsole twice: one pinned tab, first in the strip, reused.
    const cronPanel = await wc.executeJavaScript(`(async () => {
      // Timing (a note, not a check): the click to the first rows on screen, then each filter keystroke to its redraw painted.
      const painted = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const clicked = performance.now();
      document.querySelector('.side-tabs [data-panel="cron"]').click();
      for (let i = 0; i < 1800 && !document.querySelector('#cron-list .row.task') && performance.now() - clicked < 30000; i++) await painted();
      const openMs = document.querySelector('#cron-list .row.task') ? Math.round(performance.now() - clicked) : null;
      const filter = document.getElementById('cron-filter');
      const keys = [];
      for (const typed of ['u', 'up', 'upd', 'upda', 'updat', 'update', 'updat', 'upda', 'upd', 'up', 'u', '']) {
        const t = performance.now();
        filter.value = typed;
        filter.dispatchEvent(new Event('input'));
        await painted();
        keys.push(Math.round(performance.now() - t));
      }
      for (let i = 0; i < 60 && /Asking/.test(document.getElementById('cron-list').textContent); i++) await new Promise((r) => setTimeout(r, 500));
      const docs = document.getElementById('cron-docs');
      docs.click();
      const docsRows = [...document.querySelectorAll('#cron-list .row.task')].map((r) => r.querySelector('.name').textContent);
      docs.click();
      const rows = [...document.querySelectorAll('#cron-list .row.task')];
      let runs = [];
      let runsNote = null;
      for (const row of rows.filter((r) => /Last run:/.test(r.title)).slice(0, 8)) {
        row.click();
        for (let i = 0; i < 40 && /Asking/.test(row.nextElementSibling?.textContent || ''); i++) await new Promise((r) => setTimeout(r, 250));
        runs = [...(row.nextElementSibling?.querySelectorAll('.row.run') || [])];
        if (runs.length) break;
        runsNote ??= row.nextElementSibling?.textContent.slice(0, 120) ?? null;
        row.click();
      }
      runs[0]?.click();
      await new Promise((r) => setTimeout(r, 2000));
      document.getElementById('cron-open').click();
      await new Promise((r) => setTimeout(r, 1500));
      document.getElementById('cron-open').click();
      await new Promise((r) => setTimeout(r, 500));
      const pinned = document.querySelectorAll('#tab-list .tab.pinned');
      return {
        info: await window.acc.cronsole.info(),
        tasks: rows.length,
        docsRows,
        docsPressed: docs.getAttribute('aria-pressed'),
        list: rows.length ? await window.acc.cronsole.tasks() : [],
        first: rows.slice(0, 3).map((r) => r.querySelector('.name').textContent + ' · ' + r.querySelector('.sub').textContent),
        note: rows.length ? null : document.getElementById('cron-list').textContent.slice(0, 200),
        runs: runs.slice(0, 2).map((r) => r.querySelector('.name').textContent),
        runsNote: runs.length ? null : runsNote,
        pinnedTabs: pinned.length,
        pinnedFirst: document.querySelector('#tab-list .tab') === pinned[0],
        badge: document.querySelector('.side-tabs [data-panel="cron"] .tab-badge')?.textContent ?? '0',
        failedActive: rows.filter((r) => r.classList.contains('failed') && /Status: ACTIVE/.test(r.title)).length,
        timing: { tasks: rows.length, openMs, keyMs: keys, keyMaxMs: Math.max(...keys), keyMedianMs: keys.toSorted((a, b) => a - b)[keys.length >> 1] },
      };
    })()`);
    notes.cronTiming = cronPanel.timing;
    console.log(`[smoke] cronsole=${JSON.stringify({ ...cronPanel, list: cronPanel.list.length })} tabs=${JSON.stringify(tabs.list().map((t) => t.url))}`);
    check('Cronsole: the Cron tab lists tasks and Open Cronsole keeps one pinned tab first', cronPanel.tasks > 0 && cronPanel.pinnedTabs === 1 && cronPanel.pinnedFirst, cronPanel.note ?? cronPanel.info, { live: true });
    const docsNames = docsTasks(cronPanel.list).map((t) => t.name);
    check('Cronsole: the Docs button shows only the docs upkeep tasks, and again all of them', cronPanel.tasks > 0 && cronPanel.docsPressed === 'false'
      && JSON.stringify(cronPanel.docsRows) === JSON.stringify(docsNames), { docsRows: cronPanel.docsRows, docsNames }, { live: true });
    check('Cronsole: the Cron tab\'s label counts the active tasks whose last run failed', cronPanel.tasks > 0 && cronPanel.badge === String(cronPanel.failedActive), { badge: cronPanel.badge, failedActive: cronPanel.failedActive }, { live: true });
    if (process.env.ACC_SMOKE_SEEDED) {
      const news = await wc.executeJavaScript(`(async () => {
        document.getElementById('search').value = '';
        document.getElementById('search').dispatchEvent(new Event('input'));
        document.querySelector('.side-tabs [data-panel="news"]').click();
        for (let i = 0; i < 40 && !document.querySelector('#news-list .row'); i++) await new Promise((r) => setTimeout(r, 100));
        const rows = [...document.querySelectorAll('#news-list .row')];
        rows[0]?.click();
        await new Promise((r) => setTimeout(r, 800));
        document.querySelector('.side-tabs [data-panel="files"]').click();
        return { shown: rows.map((r) => r.querySelector('.name').textContent), sources: document.getElementById('news-sources').textContent };
      })()`);
      // The tab lists its address once the page commits, which on a slow network can take seconds.
      const isOpen = () => tabs.list().some((t) => t.url === 'https://example.com/smoke-news');
      for (let i = 0; i < 50 && !isOpen(); i++) await wait(100);
      const opened = isOpen();
      check('the News tab lists a local Markdown source\'s headline, and a click opens it as a tab',
        news.shown[0] === 'Smoke headline' && news.sources === '1 source' && opened, { ...news, opened });
    }
    const run = tabs.list().find((t) => t.url.startsWith('acc://run/'));
    const runTab = run && tabs.tabs.get(run.id);
    if (runTab) {
      const page = await runTab.view.webContents.executeJavaScript(
        `({ title: document.title, facts: document.querySelector('.note')?.textContent, output: document.querySelector('pre')?.textContent.length ?? null, none: /no output/.test(document.body.textContent) })`);
      console.log(`[smoke] run page=${JSON.stringify(page)}`);
      check('Cronsole: a run opens as a page', Boolean(page.title), page, { live: true });
    }
    // The command palette: Ctrl+K's menu action opens it, typing filters, Enter runs the pick.
    // First the tab strip catches up with main: a tab opened just before (the News headline) reaches it a beat later.
    const stripTabs = () => wc.executeJavaScript(`document.querySelectorAll('#tab-list .tab[data-id]').length`);
    for (let i = 0; i < 40 && (await stripTabs()) !== tabs.list().length; i++) await wait(100);
    wc.send('shortcut', 'palette');
    await wait(500);
    await shot('palette.png', wc);
    const pal = await wc.executeJavaScript(`(async () => {
      const dlg = document.getElementById('palette');
      const input = document.getElementById('palette-input');
      const open = dlg.open;
      const all = document.querySelectorAll('#palette-list .pal-row').length;
      const kinds = [...document.querySelectorAll('#palette-list .pal-row .icon')].map((i) => i.textContent);
      input.value = 'show recent';
      input.dispatchEvent(new Event('input'));
      const first = document.querySelector('#palette-list .pal-row.active .name')?.textContent;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      return { open, all, tabs: kinds.filter((k) => k === '🌐').length, terminals: kinds.filter((k) => k === '>_').length, first, closed: !dlg.open,
        panel: document.querySelector('.side-tabs [aria-selected="true"]')?.dataset.panel };
    })()`);
    console.log(`[smoke] palette=${JSON.stringify(pal)}`);
    check('Ctrl+K opens the palette with tabs and terminals, and Enter runs the top match', pal.open && pal.tabs === tabs.list().length && pal.terminals > 0
      && pal.first === 'Show Recent' && pal.closed && pal.panel === 'recent', pal);
    // Every sidebar tab has its Show action, and it ranks first for its own name (UI/UX audit BUG-01).
    wc.send('shortcut', 'palette');
    await wait(300);
    const shows = await wc.executeJavaScript(`(() => {
      const input = document.getElementById('palette-input');
      const missing = [];
      const names = [...document.querySelectorAll('.side-tabs [data-panel]')].map((b) => b.getAttribute('aria-label'));
      for (const name of names) {
        input.value = 'show ' + name.toLowerCase();
        input.dispatchEvent(new Event('input'));
        if (document.querySelector('#palette-list .pal-row.active .name')?.textContent !== 'Show ' + name) missing.push(name);
      }
      document.getElementById('palette').close();
      return { names, missing };
    })()`);
    check('Ctrl+K has a Show action for every sidebar tab, first for its name (Show Agents too)', shows.names.length >= 12 && !shows.missing.length, shows);
    // One section at a time (HOU-UX-014): Agents holds its four tabs, and returns to the one it showed last.
    const sections = await wc.executeJavaScript(`(() => {
      const press = (g) => document.querySelector('.side-groups [data-group="' + g + '"]').click();
      press('agents');
      const inRow = [...document.querySelectorAll('.side-tabs [role="tab"]')].filter((b) => !b.hasAttribute('data-out')).map((b) => b.dataset.panel);
      const selected = document.querySelector('.side-tabs [aria-selected="true"]')?.dataset.panel;
      const pressed = document.querySelector('.side-groups [aria-pressed="true"]')?.dataset.group;
      press('work');
      return { inRow, selected, pressed, back: document.querySelector('.side-tabs [aria-selected="true"]')?.dataset.panel };
    })()`);
    check('The sidebar shows one section at a time, Agents with Agents, Activity, Logs and Integrations', sections.inRow.join() === 'agents,mcp,logs,integrations'
      && ['agents', 'mcp', 'logs', 'integrations'].includes(sections.selected) && sections.pressed === 'agents' && ['files', 'git', 'dev'].includes(sections.back), sections);
    // Address-bar suggestions: example.com is in Recent by now; typing lists it, the
    // arrow highlights it, Escape closes the list without navigating.
    if (!process.env.ACC_SMOKE_URL) {
      const sug = await wc.executeJavaScript(`(async () => {
        const input = document.getElementById('address');
        const box = document.getElementById('address-suggest');
        input.focus();
        input.value = 'example';
        input.dispatchEvent(new Event('input'));
        const urls = [...box.querySelectorAll('.pal-row .sub')].map((s) => s.textContent);
        const shown = !box.hidden && input.getAttribute('aria-expanded') === 'true';
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        const active = box.querySelector('.pal-row.active .sub')?.textContent;
        const described = input.getAttribute('aria-activedescendant');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const closed = box.hidden && input.getAttribute('aria-expanded') === 'false';
        input.blur();
        return { shown, urls, active, described, closed };
      })()`);
      console.log(`[smoke] suggest=${JSON.stringify(sug)}`);
      check('typing in the address bar suggests Recent pages; the arrow highlights one and Escape closes the list',
        sug.shown && sug.urls.some((/** @type {string} */ u) => /^https:\/\/example\.com/.test(u)) && sug.active === sug.urls[0] && sug.described === 'sug-0' && sug.closed, sug);
    }
    // Right-click menus: each surface's menu, as recorded instead of drawn. The terminal reads two
    // lines from the clipboard (stubbed in the page, so the system clipboard is left alone): its menu
    // names them and pastes nothing, since nothing is picked.
    smokeMenus.length = 0;
    const menuRun = await wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const right = async (el, shiftKey = false) => { el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, shiftKey })); await pause(500); return Boolean(el); };
      Object.defineProperty(navigator.clipboard, 'readText', { configurable: true, value: async () => 'Write-Output smoke-paste-1\\nWrite-Output smoke-paste-2' });
      const rowNamed = (host, name) => [...document.querySelectorAll(host + ' .row')].find((r) => r.querySelector('.name')?.textContent === name);
      // Shift: the menu whatever Settings › Terminal says a plain right-click does.
      const pane = document.querySelector('#term-host .term-pane:not([hidden])');
      const got = { terminal: await right(pane, true) };
      got.pasted = /smoke-paste/.test(pane?.querySelector('.xterm-rows')?.textContent ?? '');
      delete navigator.clipboard.readText;
      got.tab = await right(document.querySelector('#tab-list .tab[data-id]:not(.pinned)'));
      document.querySelector('.side-tabs [data-panel="bookmarks"]').click();
      for (let i = 0; i < 30 && !rowNamed('#bookmark-tree', 'Smoke mark'); i++) await pause(100);
      got.bookmark = await right(rowNamed('#bookmark-tree', 'Smoke mark'));
      document.querySelector('.side-tabs [data-panel="recent"]').click();
      await pause(200);
      got.recent = await right([...document.querySelectorAll('#panel-recent .row')].find((r) => /^https:\\/\\/example\\.com/.test(r.title)));
      const box = document.getElementById('address').getBoundingClientRect();
      return { got, address: { x: Math.round(box.left + 20), y: Math.round(box.top + box.height / 2) } };
    })()`);
    // The address bar's menu is the shell's own edit menu, which only a real right-click opens.
    const at = menuRun.address;
    wc.focus();
    wc.sendInputEvent({ type: 'mouseDown', x: at.x, y: at.y, button: 'right', clickCount: 1 });
    wc.sendInputEvent({ type: 'mouseUp', x: at.x, y: at.y, button: 'right', clickCount: 1 });
    await wait(600);
    const menus = { ...menuRun.got, shown: smokeMenus.map((m) => [...m]) };
    const [termMenu, tabMenuShown, markMenuShown, recentMenu, editMenu] = menus.shown;
    const plain = (/** @type {string[] | undefined} */ m) => (m ?? []).map((l) => l.replace(/ \(off\)$/, ''));
    console.log(`[smoke] menus=${JSON.stringify(menus)}`);
    check("right-click menus: the terminal's previews a two-line paste and pastes nothing unpicked; a tab's, a Bookmarks row's, a Recent row's and the address bar's edit menu",
      menus.terminal && menus.tab && menus.bookmark && menus.recent && !menus.pasted && menus.shown.length === 5
        && termMenu?.[0] === 'Paste 2 lines: Write-Output smoke-paste-1' && termMenu.includes('Select all')
        && ['Reload', 'Duplicate', 'Copy address', 'Close'].every((l) => tabMenuShown?.includes(l))
        && ['Open in new tab', 'Copy address', 'Rename…', 'Delete'].every((l) => markMenuShown?.includes(l))
        && ['Open in new tab', 'Copy address'].every((l) => recentMenu?.includes(l))
        && plain(editMenu).join() === 'cut,copy,paste,-,selectAll', menus);

    // The tab strip: a drag moves a tab past another, Pin puts it with the pinned ones and saves it so,
    // Mute silences its page; main's order (list_tabs, the saved tabs) follows the strip each time.
    const strip = (/** @type {string} */ step) => wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const ids = () => [...document.querySelectorAll('#tab-list .tab[data-id]')].map((el) => Number(el.dataset.id));
      const [a, b] = window.smokeStrip ??= [...document.querySelectorAll('#tab-list .tab:not(.pinned)')].slice(0, 2);
      if (!b) return { ids: ids() };
      const id = Number(a.dataset.id);
      const drag = (after) => {
        const r = b.getBoundingClientRect();
        a.dispatchEvent(new DragEvent('dragstart', { bubbles: true }));
        b.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, clientX: after ? r.right - 2 : r.left + 2 }));
        a.dispatchEvent(new DragEvent('dragend', { bubbles: true }));
      };
      if (${JSON.stringify(step)} === 'drag') drag(true);
      if (${JSON.stringify(step)} === 'back') drag(false);
      if (${JSON.stringify(step)} === 'pin') { await window.acc.tabs.pin(id, true); await window.acc.tabs.mute(id, true); }
      if (${JSON.stringify(step)} === 'unpin') { await window.acc.tabs.pin(id, false); await window.acc.tabs.mute(id, false); }
      await pause(300);
      return { id, other: Number(b.dataset.id), ids: ids(), pinned: a.classList.contains('pinned'), muted: a.classList.contains('muted'), close: getComputedStyle(a.querySelector('.close')).display };
    })()`);
    const mainTabs = () => tabs.list().map((t) => t.id).join();
    const stripStart = await strip('');
    const stripDrag = await strip('drag');
    const dragOrder = mainTabs();
    await strip('back');
    const stripPin = await strip('pin');
    const pinTab = tabs.tabs.get(stripPin.id);
    const pinState = { order: mainTabs(), muted: pinTab?.view.webContents.isAudioMuted(), saved: pinTab ? tabs.snapshot().pinned.includes(pinTab.view.webContents.getURL()) : false };
    const stripEnd = await strip('unpin');
    console.log(`[smoke] strip=${JSON.stringify({ stripStart, stripDrag, dragOrder, stripPin, pinState, stripEnd })}`);
    check('the tab strip: a drag moves a tab past the next, Pin and Mute mark it, save it pinned and silence it, and main keeps the strip\'s order',
      stripDrag.ids?.indexOf(stripDrag.id) === stripDrag.ids?.indexOf(stripDrag.other) + 1 && dragOrder === stripDrag.ids.join()
        && stripPin.pinned && stripPin.muted && stripPin.close === 'none' && stripPin.ids.join() === stripStart.ids.join() && pinState.order === stripPin.ids.join() && pinState.muted === true && pinState.saved
        && !stripEnd.pinned && !stripEnd.muted && stripEnd.ids.join() === stripStart.ids.join() && pinTab?.view.webContents.isAudioMuted() === false,
      { stripStart, stripDrag, dragOrder, stripPin, pinState, stripEnd });

    // A terminal tab renamed in place: double-click, type, Enter; its own menu offers Rename… and the shell's title back.
    smokeMenus.length = 0;
    const termRename = await wc.executeJavaScript(`(async () => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const tab = document.querySelector('#term-tabs .term-tab.active');
      const title = () => tab.querySelector('.title').textContent;
      const before = title();
      tab.querySelector('.title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const box = tab.querySelector('.term-name-edit');
      if (!box) return { before, box: false };
      box.value = '  smoke\\tbuild  ';
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await pause(100);
      const named = title();
      tab.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      await pause(300);
      return { before, box: true, named, gone: !tab.querySelector('.term-name-edit') };
    })()`);
    const tabMenu = smokeMenus[0] ?? [];
    console.log(`[smoke] term rename=${JSON.stringify(termRename)} menu=${JSON.stringify(tabMenu)}`);
    check("a terminal tab is renamed in place with a double-click, and its menu offers Rename… and the shell's title back",
      termRename.box && termRename.named === 'smoke build' && termRename.gone && termRename.before !== termRename.named
        && tabMenu.join() === "Rename…,Use the shell's title,Close", { ...termRename, tabMenu });

    // Terminal search: with a terminal focused, Ctrl+F searches its buffer instead of the page.
    await wc.executeJavaScript(`document.querySelector('#term-host .term-pane:not([hidden]) textarea')?.focus()`);
    wc.send('shortcut', 'find');
    await wait(300);
    const tfind = await wc.executeJavaScript(`(async () => {
      const input = document.getElementById('find-input');
      const placeholder = input.placeholder;
      // A word the terminal shows: a shell's prompt or a run's output, whichever is active. A new shell may not have printed yet.
      const rows = () => document.querySelector('#term-host .term-pane:not([hidden]) .xterm-rows')?.textContent.trim() ?? '';
      for (let i = 0; i < 50 && !/[A-Za-z]{4,}/.test(rows()); i++) await new Promise((r) => setTimeout(r, 100));
      const shown = rows().slice(0, 80);
      input.value = shown.match(/[A-Za-z]{4,}/)?.[0] ?? 'nothing-shown';
      input.dispatchEvent(new Event('input'));
      await new Promise((r) => setTimeout(r, 300));
      const count = document.getElementById('find-count').textContent;
      const marks = document.querySelectorAll('#term-host .xterm-find-result-decoration, #term-host .xterm-find-active-result-decoration').length;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 100));
      return { shown, word: input.value, placeholder, count, marks, closed: document.getElementById('find-form').hidden, refocused: document.activeElement?.closest('#term-host') !== null };
    })()`);
    console.log(`[smoke] terminal find=${JSON.stringify(tfind)}`);
    check('Ctrl+F in a focused terminal searches its output, counts the matches, and Escape returns focus to it',
      tfind.placeholder === 'Find in terminal' && /^[1-9]\d*\/[1-9]\d*$/.test(tfind.count) && tfind.closed && tfind.refocused, tfind);
    // Connections: the status dot opens it, every row has a state, and Retry rechecks one row.
    const conn = await wc.executeJavaScript(`(async () => {
      const wait = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 100)); };
      const dlg = document.getElementById('connections');
      document.getElementById('hub-status').click();
      // Each group fills in on its own; Cronsole's (listing every task) is the slow one.
      const settled = () => dlg.querySelector('.conn-row') && !dlg.querySelector('.conn-row.checking');
      for (let i = 0; i < 300 && !settled(); i++) await new Promise((r) => setTimeout(r, 100));
      const rows = [...dlg.querySelectorAll('.conn-row')].map((r) => r.dataset.id + ':' + r.className.replace('conn-row ', ''));
      dlg.querySelector('.conn-row[data-id="mcp"] .conn-retry')?.click();
      await new Promise((r) => setTimeout(r, 50));
      await wait(settled);
      const mcpAfter = dlg.querySelector('.conn-row[data-id="mcp"]')?.className;
      const open = dlg.open;
      document.getElementById('connections-close').click();
      return { open, rows, mcpAfter, closed: !dlg.open };
    })()`);
    console.log(`[smoke] connections=${JSON.stringify(conn)}`);
    const ids = conn.rows.map((/** @type {string} */ r) => r.split(':').slice(0, -1).join(':'));
    check('the status dot opens Connections: the Core, Hub, Cronsole, each shell, chat and MCP, and Retry rechecks a row',
      conn.open && conn.closed && ['core', 'hub', 'cronsole', 'shell:pwsh', 'chat', 'mcp'].every((id) => ids.includes(id))
      && conn.rows.includes('mcp:ok') && conn.mcpAfter === 'conn-row ok', conn);
    // A workspace round trip: its own tabs and terminal, and everything back on return.
    const spaceRun = await wc.executeJavaScript(`(async () => {
      const seen = () => ({
        // Page tabs only: Home, Settings and Bookmarks sit in the strip too (data-id is a page tab's).
        tabs: document.querySelectorAll('#tab-list .tab[data-id]').length,
        terms: [...document.querySelectorAll('#term-tabs .term-tab')].filter((t) => !t.hidden).map((t) => t.title),
      });
      // Poll rather than guess: a fresh shell can take a few seconds to start on a busy machine.
      const settle = async (/** @type {(s: any) => boolean} */ done) => {
        for (let i = 0; i < 100 && !done(seen()); i++) await new Promise((r) => setTimeout(r, 100));
        await new Promise((r) => setTimeout(r, 500));
        return seen();
      };
      const before = seen();
      const added = await window.acc.workspace.add({ folder: ${JSON.stringify(os.tmpdir())}, name: 'Smoke space' });
      const inside = { active: added.active, ...(await settle((s) => s.tabs === 0 && s.terms.length > 0)), button: document.getElementById('workspace').textContent };
      await window.acc.workspace.switch('default');
      const back = await settle((s) => s.tabs === before.tabs && s.terms.length === before.terms.length);
      const left = (await window.acc.workspace.remove(added.active)).list.length;
      return { before, inside, back, left };
    })()`);
    console.log(`[smoke] workspace=${JSON.stringify(spaceRun)} sessions=${terminals.listSessions().length}`);
    check('a workspace switch swaps the tabs and terminals, and switching back restores them',
      spaceRun.inside.active === 'smoke-space' && spaceRun.inside.tabs === 0 && spaceRun.inside.terms.length === 1 && spaceRun.inside.terms[0] === os.tmpdir()
      && /Smoke space/.test(spaceRun.inside.button) && spaceRun.back.tabs === spaceRun.before.tabs
      && spaceRun.back.terms.length === spaceRun.before.terms.length && spaceRun.left === 1
      && terminals.listSessions().length === spaceRun.before.terms.length + 1, spaceRun);
    // The Git tab on a throwaway repo: one staged, one unstaged and one untracked file,
    // opened as a workspace; a click opens the diff as an acc://git page. The repo sits in
    // the throwaway profile, which scripts/smoke.js deletes once the app has quit (Windows
    // won't let it go while the app runs); with --profile it falls back to the temp folder.
    const repo = process.env.HOUSTON_USER_DATA
      ? fs.mkdtempSync(path.join(app.getPath('userData'), 'git-'))
      : fs.mkdtempSync(path.join(os.tmpdir(), 'acc-git-'));
    let gitRun = null;
    try {
      const g = (/** @type {string[]} */ ...a) => execFileSync('git', ['-c', 'user.name=smoke', '-c', 'user.email=smoke@example.invalid', ...a], { cwd: repo, stdio: 'pipe' });
      g('init', '-q', '-b', 'smoke-branch');
      fs.writeFileSync(path.join(repo, 'staged.txt'), 'one\n');
      fs.writeFileSync(path.join(repo, 'edited.txt'), 'before\n');
      g('add', '.');
      g('commit', '-q', '-m', 'first');
      fs.writeFileSync(path.join(repo, 'staged.txt'), 'one\ntwo\n');
      g('add', 'staged.txt');
      fs.writeFileSync(path.join(repo, 'edited.txt'), 'after <b>\n');
      fs.writeFileSync(path.join(repo, 'new.txt'), 'brand new\n');
      gitRun = await wc.executeJavaScript(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const added = await window.acc.workspace.add({ folder: ${JSON.stringify(repo)}, name: 'Git smoke' });
        await pause(1500);
        document.querySelector('.side-tabs [data-panel="git"]').click();
        for (let i = 0; i < 50 && !document.querySelector('#git-list .git-file'); i++) await pause(100);
        const rows = [...document.querySelectorAll('#git-list .git-file')].map((r) => r.querySelector('.icon').textContent + ' ' + r.querySelector('.name').textContent);
        const groups = [...document.querySelectorAll('#git-list .git-group')].map((g) => g.textContent);
        const branch = document.getElementById('git-branch').textContent;
        [...document.querySelectorAll('#git-list .git-file')].find((r) => r.textContent.includes('edited.txt'))?.click();
        return { ws: added.active, rows, groups, branch };
      })()`);
      for (let i = 0; i < 40 && !tabs.list().some((t) => t.url.startsWith('acc://git/')); i++) await wait(250);
      const gitTab = tabs.list().find((t) => t.url.startsWith('acc://git/'));
      const view = gitTab && tabs.tabs.get(gitTab.id);
      if (view) {
        for (let i = 0; i < 40 && view.view.webContents.isLoading(); i++) await wait(100);
        gitRun.page = await view.view.webContents.executeJavaScript(
          `({ url: location.href, title: document.title, add: [...document.querySelectorAll('pre.diff .add')].map((e) => e.textContent), del: [...document.querySelectorAll('pre.diff .del')].map((e) => e.textContent), scripts: document.scripts.length })`);
      }
      await wc.executeJavaScript(`(async () => { await window.acc.workspace.switch('default'); await window.acc.workspace.remove(${JSON.stringify('git-smoke')}); })()`).catch(() => {});
    } catch (err) {
      gitRun = { error: err instanceof Error ? err.message : String(err) };
    } finally {
      // The workspace opened a shell in the repo; it holds the folder until it's gone.
      const held = terminals.listSessions().filter((s) => s.ws === 'git-smoke');
      for (const s of held) terminals.kill(s.id);
      console.log(`[smoke] git: closed ${held.length} terminal(s) in the repo`);
      if (!process.env.HOUSTON_USER_DATA) {
        try {
          fs.rmSync(repo, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        } catch (err) {
          console.warn(`[smoke] couldn't remove ${repo}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    console.log(`[smoke] git=${JSON.stringify(gitRun)}`);
    const gp = gitRun?.page;
    check('the Git tab lists a repo\'s staged, unstaged and untracked files, and a click opens the diff as a script-free page',
      Boolean(gitRun?.branch?.includes('smoke-branch') && gitRun.rows.includes('M staged.txt') && gitRun.rows.includes('M edited.txt') && gitRun.rows.includes('? new.txt')
        && gp && /edited\.txt\?area=unstaged$/.test(gp.url) && gp.add.includes('+after <b>') && gp.del.includes('-before') && gp.scripts === 0), gitRun);
    // The Dev tab on a throwaway package: `npm run dev` starts a tiny server that prints
    // its address. Start from the row, wait for ready, fetch it, open the log page, then
    // Stop and check the port is closed. Same folder rules as the Git check.
    const pkg = process.env.HOUSTON_USER_DATA
      ? fs.mkdtempSync(path.join(app.getPath('userData'), 'dev-'))
      : fs.mkdtempSync(path.join(os.tmpdir(), 'acc-dev-'));
    /** @type {any} */
    let devRun = null;
    try {
      fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'dev-smoke', private: true, scripts: { dev: 'node server.js', build: 'echo no' } }));
      fs.writeFileSync(path.join(pkg, 'server.js'), "require('http').createServer((q, r) => r.end('acc-dev-smoke')).listen(0, '127.0.0.1', function () { console.log('  Local: http://127.0.0.1:' + this.address().port + '/'); });\n");
      devRun = await wc.executeJavaScript(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        await window.acc.workspace.add({ folder: ${JSON.stringify(pkg)}, name: 'Dev smoke' });
        await pause(1500);
        document.querySelector('.side-tabs [data-panel="dev"]').click();
        for (let i = 0; i < 50 && !document.querySelector('#dev-list .dev-server'); i++) await pause(100);
        const scripts = [...document.querySelectorAll('#dev-list .dev-server .name')].map((n) => n.textContent);
        [...document.querySelectorAll('#dev-list .dev-server .acts button')].find((b) => b.textContent === 'Start')?.click();
        let s = null;
        for (let i = 0; i < 150 && s?.state !== 'ready'; i++) { await pause(200); s = (await window.acc.dev.info()).servers[0]; }
        await pause(300);
        const row = document.querySelector('#dev-list .dev-server');
        [...row.querySelectorAll('.acts button')].find((b) => b.textContent === 'Log')?.click();
        return { scripts, server: s, sub: row.querySelector('.sub').textContent, buttons: [...row.querySelectorAll('.acts button')].map((b) => b.textContent) };
      })()`);
      if (devRun.server?.url) devRun.body = await fetch(devRun.server.url).then((r) => r.text(), (e) => `fetch failed: ${e.message}`);
      for (let i = 0; i < 40 && !tabs.list().some((t) => t.url.startsWith('acc://dev/')); i++) await wait(250);
      const logTab = tabs.list().find((t) => t.url.startsWith('acc://dev/'));
      const view = logTab && tabs.tabs.get(logTab.id);
      if (view) {
        for (let i = 0; i < 40 && view.view.webContents.isLoading(); i++) await wait(100);
        devRun.page = await view.view.webContents.executeJavaScript(`({ url: location.href, text: document.querySelector('pre')?.textContent ?? '', scripts: document.scripts.length })`);
      }
      devRun.after = await wc.executeJavaScript(`(async () => {
        const pause = (ms) => new Promise((r) => setTimeout(r, ms));
        const first = (await window.acc.dev.info()).servers[0];
        await window.acc.dev.restart(first.id);
        let s = null;
        for (let i = 0; i < 150 && !(s?.state === 'ready' && s.pid !== first.pid); i++) { await pause(200); s = (await window.acc.dev.info()).servers[0]; }
        const restarted = { state: s?.state, newPid: Boolean(s?.pid && s.pid !== first.pid), sameId: s?.id === first.id };
        await window.acc.dev.stop(first.id);
        for (let i = 0; i < 100 && s?.state !== 'stopped'; i++) { await pause(100); s = (await window.acc.dev.info()).servers[0]; }
        return { ...s, restarted };
      })()`);
      if (devRun.after?.url) devRun.closed = await fetch(devRun.after.url).then(() => false, () => true);
      await wc.executeJavaScript(`(async () => { await window.acc.workspace.switch('default'); await window.acc.workspace.remove('dev-smoke'); })()`).catch(() => {});
    } catch (err) {
      devRun = { error: err instanceof Error ? err.message : String(err) };
    } finally {
      for (const s of terminals.listSessions().filter((t) => t.ws === 'dev-smoke')) terminals.kill(s.id);
      if (!process.env.HOUSTON_USER_DATA) {
        try {
          fs.rmSync(pkg, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
        } catch (err) {
          console.warn(`[smoke] couldn't remove ${pkg}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    console.log(`[smoke] dev=${JSON.stringify(devRun)}`);
    check('the Dev tab starts a package.json dev script, shows its address once it\'s up, opens its log, and Restart and Stop work',
      Boolean(devRun?.scripts?.join() === 'dev' && devRun.server?.state === 'ready' && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(devRun.server.url)
        && devRun.sub === devRun.server.url && devRun.buttons.includes('Stop') && devRun.body === 'acc-dev-smoke'
        && devRun.page && /^acc:\/\/dev\/\d+$/.test(devRun.page.url) && devRun.page.text.includes('Local: http://127.0.0.1:') && devRun.page.scripts === 0
        && devRun.after?.restarted?.state === 'ready' && devRun.after.restarted.newPid && devRun.after.restarted.sameId
        && devRun.after.state === 'stopped' && devRun.closed === true), devRun);
    // The Agents tab against a throwaway Core, never the operator's: an identity with a write
    // grant on a folder outside the profile (sessions are denied the profile), Start from its
    // row, type into the contained shell, then Stop from the session row. Windows only.
    if (process.platform === 'win32') {
      /** @type {any} */
      let agentRun = null;
      const root = path.join(fileURLToPath(new URL('../../.test-tmp/', import.meta.url)), `smoke-agents-${process.pid}`);
      const coreDir = path.join(root, 'core');
      const ws = path.join(root, 'ws');
      const saved = process.env.HOUSTON_CORE_DATA;
      /** @type {import('node:child_process').ChildProcess | null} */
      let coreProc = null;
      try {
        fs.mkdirSync(ws, { recursive: true });
        const node = onPath('node.exe');
        if (!node) throw new Error('node.exe is not on PATH, so no Core can start');
        // src/main/core.js reads this at every call, so the window talks to this Core.
        process.env.HOUSTON_CORE_DATA = coreDir;
        coreProc = spawn(node, [fileURLToPath(new URL('../../core/main.js', import.meta.url))], {
          env: { ...process.env, HOUSTON_SESSION_TEMP: path.join(root, 'sessions') }, stdio: 'ignore', windowsHide: true,
        });
        for (let i = 0; i < 150 && !fs.existsSync(path.join(coreDir, 'control.json')); i++) await wait(100);
        // As the window: its key pairs this Core, so grant.add and identity.activate run without a card (HOU-SEC-004).
        const ctl = (/** @type {string} */ m, /** @type {object} */ p) => core.call(m, p, 30_000);
        await ctl('identity.create', { id: 'local:smoke-shell', kind: 'ai-agent', displayName: 'Smoke shell' });
        await ctl('grant.add', { identity: 'local:smoke-shell', resource: `file:${ws.replaceAll('\\', '/')}/**`, permission: 'write' });
        // Two hosts the operator is asked about: one gets Deny, the other Allow for this session.
        for (const host of ['example.org:443', 'example.com:443']) await ctl('grant.add', { identity: 'local:smoke-shell', resource: `net:${host}`, permission: 'connect', effect: 'ask' });
        await ctl('identity.activate', { id: 'local:smoke-shell' });
        agentRun = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          await window.acc.workspace.add({ folder: ${JSON.stringify(ws)}, name: 'Agents smoke' });
          await pause(1500);
          document.querySelector('.side-tabs [data-panel="agents"]').click();
          // Its own row: the list can still hold the real Core's rows from an earlier load until this one answers.
          const own = () => [...document.querySelectorAll('#agents-list .dev-server')].find((r) => r.querySelector('.name')?.textContent === 'Smoke shell');
          for (let i = 0; i < 100 && !own(); i++) await pause(100);
          const row = own();
          const before = { name: row?.querySelector('.name').textContent, sub: row?.querySelector('.sub').textContent, buttons: [...(row?.querySelectorAll('.acts button') ?? [])].map((b) => b.textContent),
            // Without hover or focus: Start, Suspend and the … menu are all in view (HOU-UX-005, HOU-UX-006).
            shown: [...(row?.querySelectorAll('.acts button') ?? [])].filter((b) => b.offsetParent).map((b) => b.textContent) };
          [...(row?.querySelectorAll('.acts button') ?? [])].find((b) => b.textContent === 'Start')?.click();
          let tab = null;
          for (let i = 0; i < 150 && !(tab = document.querySelector('.term-tab.agent.active')); i++) await pause(200);
          return { before, tab: tab?.querySelector('.title').textContent ?? null };
        })()`);
        const t = terminals.listSessions().find((s) => s.session);
        if (!t) throw new Error('no contained session tab');
        agentRun.sessionId = t.session;
        // Typed with a variable cut to nothing, so the echoed command line can't pass for the output.
        const lines = () => cleanOutput(terminals.read(t.id)?.raw ?? '').split(/\r?\n/).map((l) => l.trim());
        // The container takes a moment to start; type once cmd shows its prompt.
        for (let i = 0; i < 100 && !lines().some((l) => l.endsWith('>')); i++) await wait(100);
        agentRun.prompt = lines().some((l) => l.endsWith('>'));
        // Typed in the tab's terminal, run in the container, and seen from outside it: the file it wrote.
        const proof = path.join(ws, 'agent-smoke.txt');
        terminals.write(t.id, 'echo agent-smoke-ok> agent-smoke.txt\r');
        for (let i = 0; i < 100 && !fs.existsSync(proof); i++) await wait(100);
        await wait(200);
        agentRun.wrote = fs.existsSync(proof) ? fs.readFileSync(proof, 'utf8').trim() : null;
        // A made-up key printed in the session: its transcript must hold only the marker (checked below).
        terminals.write(t.id, 'echo sk-ant-api03-SMOKEsmokeSMOKEsmoke0123456789\r');

        // The approval inbox: a request to an `ask` host waits on a card in the bar.
        /** @param {string} button @returns {Promise<any>} what the card said, after clicking */
        const answerCard = (button) => wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const bar = document.getElementById('approval-bar');
          for (let i = 0; i < 100 && bar.hidden; i++) await pause(100);
          const card = { shown: !bar.hidden, who: document.getElementById('approval-who').textContent, what: document.getElementById('approval-what').textContent,
            where: document.getElementById('approval-where').textContent, left: document.getElementById('approval-left').textContent, focus: document.activeElement?.id,
            sessionHidden: document.getElementById('approval-session').hidden, note: document.getElementById('approval-note').textContent };
          document.getElementById(${JSON.stringify(button)}).click();
          return card;
        })()`);
        const fileText = async (/** @type {string} */ f) => {
          for (let i = 0; i < 150 && !fs.existsSync(path.join(ws, f)); i++) await wait(100);
          await wait(200);
          return fs.existsSync(path.join(ws, f)) ? fs.readFileSync(path.join(ws, f), 'utf8').trim() : null;
        };
        terminals.write(t.id, 'curl.exe -s -o NUL -w "%{http_connect}" https://example.org/ > deny.txt\r');
        agentRun.denyCard = await answerCard('approval-deny');
        agentRun.denied = await fileText('deny.txt');
        // Two identical requests: the first asks, the second goes on the session allow.
        terminals.write(t.id, 'curl.exe -s -o NUL https://example.com/ & curl.exe -s -o NUL https://example.com/ & echo done> allow.txt\r');
        agentRun.allowCard = await answerCard('approval-session');
        agentRun.allowed = await fileText('allow.txt');
        const asked = (await ctl('audit.query', { type: 'approval.requested' })).events;
        const decided = (await ctl('audit.query', { type: 'approval.decided' })).events;
        agentRun.approvals = { asked: asked.map((/** @type {any} */ e) => e.resource.id), decided: decided.map((/** @type {any} */ e) => `${e.resource.id} ${e.approval.answer} ${e.decision.result}`) };
        agentRun.barAfter = await wc.executeJavaScript(`document.getElementById('approval-bar').hidden`);
        // A call without the window's key, as ctl or a host-run server would make it: a card here, no "this session", and Deny refuses it (HOU-SEC-004).
        const keyless = callControl(coreDir, 'grant.add', { identity: 'local:smoke-shell', resource: 'net:smoke.invalid:443', permission: 'connect' }, { timeoutMs: 30_000 }).then(() => 'ran', (/** @type {any} */ e) => e.code);
        agentRun.controlCard = await answerCard('approval-deny');
        agentRun.controlCard.outcome = await keyless;
        // The folder the Core started it in, as main recorded it from session.list.
        agentRun.cwd = t.cwd;
        agentRun.after = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const stop = () => [...document.querySelectorAll('#agents-list .dev-server .acts button')].find((x) => x.textContent === 'Stop');
          for (let i = 0; i < 50 && !stop(); i++) await pause(100);
          stop()?.click();
          let info = null;
          for (let i = 0; i < 100; i++) { info = await window.acc.agents.info(); if (!info.rows?.[0]?.sessions.length) break; await pause(100); }
          for (let i = 0; i < 50 && !document.querySelector('.term-tab.agent.exited'); i++) await pause(100);
          return { sessions: info?.rows?.[0]?.sessions.length ?? null, exited: Boolean(document.querySelector('.term-tab.agent.exited')) };
        })()`);
        const { events } = await ctl('audit.query', { type: 'session.end' });
        agentRun.ended = events.map((/** @type {any} */ e) => e.decision?.reasons?.[0] ?? e.outcome?.error_code);

        // Stop All: two running sessions, the navbar button, and nothing running within 5 s.
        agentRun.stopAll = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          await window.acc.agents.start('local:smoke-shell');
          await window.acc.agents.start('local:smoke-shell');
          const running = (await window.acc.agents.info()).rows?.[0]?.sessions.length ?? null;
          const t0 = Date.now();
          document.getElementById('stop-all').click();
          let left = null;
          for (let i = 0; i < 100; i++) { left = (await window.acc.agents.info()).rows?.[0]?.sessions.length; if (left === 0) break; await pause(50); }
          const ms = Date.now() - t0;
          let toast = null;
          let el = null;
          for (let i = 0; i < 50 && !el; i++) { el = [...document.querySelectorAll('#toasts > .toast')].find((d) => d.querySelector('.toast-text')?.textContent.startsWith('Stop All:')) ?? null; if (!el) await pause(100); }
          toast = el?.querySelector('.toast-text')?.textContent ?? null;
          // Its result stays until it's closed (HOU-UX-016): still there past the 6 s a note gets, then the × takes it.
          if (el) await pause(6500);
          const kept = Boolean(el?.isConnected);
          el?.querySelector('.toast-close')?.click();
          return { running, left, ms, toast, kept, closed: Boolean(el && !el.isConnected) };
        })()`);
        agentRun.stopAll.audit = (await ctl('audit.query', { type: 'stop.all' })).events.map((/** @type {any} */ e) => `${e.identity.subject} ${e.decision.reasons[0]}`);
        agentRun.stopAll.key = Menu.getApplicationMenu()?.getMenuItemById('stop-all')?.accelerator ?? null;

        // The Logs tab over what all of the above wrote: every event, then only denials, then one session.
        agentRun.logs = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const names = () => [...document.querySelectorAll('#logs-list .row.log .name')].map((n) => n.textContent);
          const settle = async (before) => { for (let i = 0; i < 50 && names().join() === before; i++) await pause(100); await pause(200); return names(); };
          document.querySelector('.side-tabs [data-panel="logs"]').click();
          const all = await settle('');
          const sel = (f) => document.getElementById('logs-' + f);
          const identities = [...sel('identity').options].map((o) => o.value);
          const sessions = sel('session').options.length - 1;
          sel('result').value = 'deny';
          sel('result').dispatchEvent(new Event('change'));
          const denied = await settle(all.join());
          const deniedClasses = [...document.querySelectorAll('#logs-list .row.log')].map((r) => r.className);
          // Why? on the denied example.org connect: the decision and the grant that would open it (HOU-AIMCP-006).
          const whyOf = (r) => [...r.querySelectorAll('.acts button')].find((b) => b.textContent === 'Why?');
          const whyRow = [...document.querySelectorAll('#logs-list .row.log')].find((r) => /example\.org:443/.test(r.querySelector('.name')?.textContent ?? '') && whyOf(r));
          if (whyRow) whyOf(whyRow).click();
          for (let i = 0; i < 50 && !document.querySelector('#logs-list .log-why'); i++) await new Promise((r) => setTimeout(r, 100));
          const why = document.querySelector('#logs-list .log-why')?.textContent ?? '';
          sel('result').value = '';
          sel('result').dispatchEvent(new Event('change'));
          await settle(denied.join());
          const only = [...document.querySelectorAll('#logs-list .row.log .acts button')].find((b) => b.textContent === 'Only this session');
          only?.click();
          const one = await settle(all.join());
          const first = document.querySelector('#logs-list .row.log');
          first?.click();
          const detail = document.querySelector('#logs-list .log-detail')?.textContent ?? '';
          return { all: all.length, stopAll: all.includes('stop.all sessions') && all[0] === 'session.end', identities, sessions, denied, deniedClasses, oneSession: sel('session').value !== '' && one.length > 0 && one.length < all.length, detail: detail.includes('"event_id"'), why };
        })()`);
        // The first session's transcript, from its session.start row's Transcript button.
        await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const sel = document.getElementById('logs-session');
          sel.value = ${JSON.stringify(t.session)};
          sel.dispatchEvent(new Event('change'));
          const find = () => [...document.querySelectorAll('#logs-list .row.log')].find((r) => r.title.includes(${JSON.stringify(`session ${t.session}`)}) && r.querySelector('.name').textContent === 'session.start');
          for (let i = 0; i < 50 && !find(); i++) await pause(100);
          const row = find();
          [...(row?.querySelectorAll('.acts button') ?? [])].find((b) => b.textContent === 'Transcript')?.click();
        })()`);
        for (let i = 0; i < 40 && !tabs.list().some((x) => x.url.startsWith('acc://transcript/')); i++) await wait(250);
        const tTab = tabs.list().find((x) => x.url.startsWith('acc://transcript/'));
        const tView = tTab && tabs.tabs.get(tTab.id);
        if (tView) {
          for (let i = 0; i < 40 && tView.view.webContents.isLoading(); i++) await wait(100);
          agentRun.transcript = await tView.view.webContents.executeJavaScript(`({ url: location.href, h1: document.querySelector('h1')?.textContent, text: document.querySelector('pre')?.textContent ?? '', scripts: document.scripts.length })`);
          tabs.close(tTab.id);
        }

        // Settings: the button opens the pane over the main area; a checkbox saves through main (close
        // to tray off, then on again, in layout.json), a bad value is refused with the reason, and the
        // pane's link opens every control as a page, the Core's rows from this Core.
        await wc.executeJavaScript(`document.getElementById('settings-open').click()`);
        for (let i = 0; i < 40 && await wc.executeJavaScript(`document.getElementById('prefs').hidden`); i++) await wait(100);
        agentRun.pane = await wc.executeJavaScript(`(async () => {
          const $ = (id) => document.getElementById(id);
          const h2 = [...document.querySelectorAll('#prefs-main h2')].map((h) => h.textContent);
          $('pref-closeToTray').click();
          await new Promise((r) => setTimeout(r, 500));
          return { h2, off: $('pref-closeToTray').checked };
        })()`);
        agentRun.pane.savedOff = store.layout().closeToTray === false;
        Object.assign(agentRun.pane, await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const $ = (id) => document.getElementById(id);
          $('pref-closeToTray').click();
          await pause(500);
          const feed = $('pref-feedIndex').closest('.pref');
          $('pref-feedIndex').value = 'index.json';
          feed.querySelector('button').click();
          await pause(500);
          const readOnly = [...document.querySelectorAll('#prefs-security dt')].map((d) => d.textContent);
          document.querySelector('#prefs-security button.linkish').click();
          return { on: $('pref-closeToTray').checked, refused: feed.querySelector('.pref-error').textContent, readOnly, closed: $('prefs').hidden };
        })()`));
        agentRun.pane.savedOn = store.layout().closeToTray === true;
        for (let i = 0; i < 40 && !tabs.list().some((x) => x.url.startsWith('acc://settings/')); i++) await wait(250);
        const sTab = tabs.list().find((x) => x.url.startsWith('acc://settings/'));
        const sView = sTab && tabs.tabs.get(sTab.id);
        if (sView) {
          for (let i = 0; i < 40 && sView.view.webContents.isLoading(); i++) await wait(100);
          agentRun.settings = await sView.view.webContents.executeJavaScript(`({
            h2: [...document.querySelectorAll('h2')].map((h) => h.textContent),
            rows: Object.fromEntries([...document.querySelectorAll('tbody tr')].map((r) => [r.cells[0].textContent, r.cells[1].textContent])),
            scripts: document.scripts.length,
          })`);
          tabs.close(sTab.id);
        }
        agentRun.settingsKey = Menu.getApplicationMenu()?.items.flatMap((m) => m.submenu?.items ?? []).find((m) => m.label === 'Settings')?.accelerator ?? null;

        // Health: Help › Health opens every check with this Core's own; the bundle is scrubbed JSON.
        Menu.getApplicationMenu()?.items.flatMap((m) => m.submenu?.items ?? []).find((m) => m.label === 'Health')?.click();
        for (let i = 0; i < 40 && !tabs.list().some((x) => x.url.startsWith('acc://health/')); i++) await wait(250);
        const hTab = tabs.list().find((x) => x.url.startsWith('acc://health/'));
        const hView = hTab && tabs.tabs.get(hTab.id);
        if (hView) {
          for (let i = 0; i < 40 && hView.view.webContents.isLoading(); i++) await wait(100);
          agentRun.health = await hView.view.webContents.executeJavaScript(`({
            rows: Object.fromEntries([...document.querySelectorAll('tbody tr')].filter((r) => r.cells.length === 4).map((r) => [r.cells[1].textContent, r.cells[0].textContent])),
            scripts: document.scripts.length,
            copy: document.querySelector('pre')?.textContent ?? '',
            selectAll: document.querySelector('pre') ? getComputedStyle(document.querySelector('pre')).userSelect : '',
          })`);
          agentRun.health.copyHome = agentRun.health.copy.toLowerCase().includes(os.homedir().toLowerCase());
          tabs.close(hTab.id);
        }
        try {
          const file = await saveDiagnostics?.();
          const text = file ? fs.readFileSync(file, 'utf8') : '';
          const b = JSON.parse(text);
          agentRun.bundle = { checks: b.checks?.length, coreLog: Array.isArray(b.core?.log), home: text.toLowerCase().includes(os.homedir().toLowerCase().replaceAll('\\', '\\\\')) };
        } catch (err) {
          agentRun.bundle = { error: err instanceof Error ? err.message : String(err) };
        }

        // The Integrations tab over this Core: a server registered with ctl (after Settings, which counts identities), then Install and Pin pressed in the tab.
        const stub = fileURLToPath(new URL('../../tests/core/stub-mcp-server.js', import.meta.url));
        await ctl('mcp.add', { name: 'smoke-stub', transport: 'host', command: `"${node}" "${stub}"` });
        await ctl('memory.add', { text: 'Smoke: the workspace is a scratch folder.' });
        await ctl('standing.create', { id: 'smoke-nightly', identity: 'local:smoke-shell', workspace: ws, command: 'cmd.exe /d /c exit 0', maxMinutes: 5, expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
        agentRun.integrations = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const until = async (ok) => { for (let i = 0; i < 300 && !ok(); i++) await pause(100); return ok(); };
          const row = () => [...document.querySelectorAll('#integrations-list .row')].find((r) => r.querySelector('.name')?.textContent === 'smoke-stub');
          const buttons = () => [...(row()?.querySelectorAll('.acts button') ?? [])];
          const press = (start) => buttons().find((b) => b.textContent.startsWith(start))?.click();
          document.querySelector('.side-tabs [data-panel="integrations"]').click();
          await until(row);
          const before = { buttons: buttons().map((b) => b.textContent), runs: row()?.nextElementSibling?.querySelector('.sub')?.textContent ?? '' };
          press('Install');
          await until(() => buttons().some((b) => b.textContent.startsWith('Pin')));
          const names = [...document.querySelectorAll('#integrations-list .row .name')].map((n) => n.textContent);
          const read = { buttons: buttons().map((b) => b.textContent), tools: names.filter((n) => ['echo', 'env', 'big'].includes(n)).sort() };
          // A click on a tool's row shows it whole: description and input schema, as text.
          const echo = [...document.querySelectorAll('#integrations-list .row')].find((r) => r.querySelector('.name')?.textContent === 'echo');
          echo?.click();
          read.detail = echo?.nextElementSibling && !echo.nextElementSibling.hidden ? echo.nextElementSibling.textContent : '';
          read.expanded = echo?.getAttribute('aria-expanded');
          read.pinNote = [...document.querySelectorAll('#integrations-list .panel-note')].map((n) => n.textContent).find((t) => t.startsWith('Pin lets')) ?? '';
          // Remove asks in a sentence under the row and waits: still there past the old 4 s, Esc cancels, focus back on the row (HOU-UX-013).
          press('Remove');
          const bar = () => (row()?.nextElementSibling?.classList.contains('confirm-inline') ? row()?.nextElementSibling : null);
          const asked = { text: bar()?.querySelector('span')?.textContent ?? '', said: document.getElementById('sr-status')?.textContent ?? '', focus: document.activeElement?.textContent ?? '' };
          await pause(4500);
          asked.stillThere = Boolean(bar());
          bar()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
          asked.closed = !bar();
          asked.focusRow = document.activeElement === row();
          read.confirm = asked;
          press('Pin');
          await until(() => /tools served/.test(row()?.querySelector('.sub')?.textContent ?? ''));
          const pinned = row()?.querySelector('.sub')?.textContent ?? '';
          // The standing grant: Pause, then Resume.
          const grant = () => [...document.querySelectorAll('#integrations-list .row')].find((r) => r.querySelector('.name')?.textContent === 'smoke-nightly');
          const grantButtons = () => [...(grant()?.querySelectorAll('.acts button') ?? [])].map((b) => b.textContent);
          const grantBefore = { sub: grant()?.querySelector('.sub')?.textContent ?? '', buttons: grantButtons() };
          grant()?.querySelector('.acts button')?.click();
          await until(() => grantButtons().join() === 'Resume,Revoke');
          const grantPaused = grant()?.querySelector('.sub')?.textContent ?? '';
          grant()?.querySelector('.acts button')?.click();
          await until(() => grantButtons().join() === 'Pause,Revoke');
          return { before, read, pinned, grantBefore, grantPaused, sections: [...document.querySelectorAll('#integrations-list .group-title')].map((g) => g.textContent) };
        })()`);
        agentRun.integrations.state = (await ctl('mcp.get', { name: 'smoke-stub' })).state;
        agentRun.integrations.grantStatus = (await ctl('standing.get', { id: 'smoke-nightly' })).status;
        agentRun.integrations.grantChanges = (await ctl('audit.query', { type: 'standing.change' })).events.map((/** @type {any} */ e) => e.action);
        await shot('integrations.png', wc);

        // The Feed (H6): its categories, Add as discovered registers the item's server with the Core; Home's feed card
        // shows the advisory for smoke-stub (installed: registered just above) and not the one for a tool that isn't.
        if (process.env.ACC_SMOKE_SEEDED) {
          agentRun.feed = await wc.executeJavaScript(`(async () => {
            const pause = (ms) => new Promise((r) => setTimeout(r, ms));
            document.querySelector('.side-tabs [data-panel="feed"]').click();
            for (let i = 0; i < 50 && !document.querySelector('#feed-list .group-title'); i++) await pause(100);
            const groups = [...document.querySelectorAll('#feed-list .group-title')].map((g) => g.textContent);
            const row = [...document.querySelectorAll('#feed-list .row')].find((r) => r.querySelector('.name')?.textContent === 'Smoke MCP server');
            const rowKeys = [row?.tabIndex, row?.getAttribute('role'), row?.getAttribute('aria-label')];
            [...(row?.querySelectorAll('.acts button') ?? [])].find((b) => b.textContent === 'Add as discovered')?.click();
            await pause(1500);
            // The Feed tab's Home button: Home's feed card lists the advisory for what's installed.
            document.getElementById('feed-start').click();
            // Home asks the Core again at most every 30 s; Refresh asks now, with smoke-stub just installed.
            document.querySelector('#home .home-tool[aria-label="Refresh Home"]')?.click();
            const feedCard = () => document.querySelector('#home .home-card[aria-label="Feed"]');
            for (let i = 0; i < 80 && !/smoke-stub/.test(feedCard()?.textContent ?? ''); i++) await pause(250);
            return { groups, rowKeys, home: !document.getElementById('home').hidden, feedCard: feedCard()?.textContent ?? '' };
          })()`);
          agentRun.feed.discovered = await ctl('mcp.get', { name: 'smoke-feed-mcp' }).then((s) => s.state, (e) => e.message);
        }

        // The Identity Center (H5): Reviewed (in the row's … menu), Suspend and Activate from the Agents tab change the Core;
        // Identities opens the page, a script-free acc:// page with a section for the identity.
        smokePicks.push('Mark reviewed');
        const menusBefore = smokeMenus.length;
        agentRun.lifecycle = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await pause(100); return ok(); };
          document.querySelector('.side-tabs [data-panel="agents"]').click();
          const row = () => [...document.querySelectorAll('#agents-list .dev-server')].find((r) => r.querySelector('.name')?.textContent === 'Smoke shell');
          const buttons = () => [...(row()?.querySelectorAll('.acts button') ?? [])];
          const press = (label) => buttons().find((b) => b.textContent === label)?.click();
          await until(() => buttons().some((b) => b.textContent === '…'));
          const before = buttons().map((b) => b.textContent);
          press('…');
          await pause(800);
          press('Suspend');
          await until(() => buttons().some((b) => b.textContent === 'Activate'));
          const suspended = { sub: row()?.querySelector('.sub')?.textContent ?? '', buttons: buttons().map((b) => b.textContent) };
          press('Activate');
          await until(() => buttons().some((b) => b.textContent === 'Suspend'));
          document.getElementById('agents-identities').click();
          return { before, suspended };
        })()`);
        for (let i = 0; i < 40 && !tabs.list().some((x) => x.url.startsWith('acc://identities/')); i++) await wait(250);
        const iTab = tabs.list().find((x) => x.url.startsWith('acc://identities/'));
        const iView = iTab && tabs.tabs.get(iTab.id);
        if (iView) {
          for (let i = 0; i < 40 && iView.view.webContents.isLoading(); i++) await wait(100);
          agentRun.lifecycle.page = await iView.view.webContents.executeJavaScript(`({
            h1: document.querySelector('h1')?.textContent, h2: [...document.querySelectorAll('h2')].map((h) => h.textContent),
            h3: [...document.querySelectorAll('h3')].map((h) => h.textContent), text: document.body.innerText, scripts: document.scripts.length,
          })`);
          tabs.close(iTab.id);
        }
        agentRun.lifecycle.menu = smokeMenus[menusBefore] ?? null;
        const me = await ctl('identity.get', { id: 'local:smoke-shell' });
        agentRun.lifecycle.core = { status: me.status, reviewBy: me.reviewBy, actions: (await ctl('audit.query', { type: 'identity.lifecycle' })).events.map((/** @type {any} */ e) => e.action) };

        // New agent (HOU-UX-001): the dialog makes a shell identity with a write grant on this workspace and starts it.
        agentRun.newAgent = await wc.executeJavaScript(`(async () => {
          const pause = (ms) => new Promise((r) => setTimeout(r, ms));
          document.querySelector('.side-tabs [data-panel="agents"]').click();
          document.getElementById('agents-new').click();
          const dlg = document.getElementById('new-agent');
          for (let i = 0; i < 50 && !dlg.open; i++) await pause(100);
          const b = document.getElementById('new-agent-backend');
          b.value = '';
          b.dispatchEvent(new Event('change'));
          const n = document.getElementById('new-agent-name');
          n.value = 'Smoke new';
          n.dispatchEvent(new Event('input'));
          await pause(600);
          const plan = [...document.querySelectorAll('#new-agent-plan li')].map((li) => li.textContent);
          const button = document.getElementById('new-agent-create').textContent;
          const focused = document.activeElement?.id;
          document.getElementById('new-agent-create').click();
          const row = () => [...document.querySelectorAll('#agents-list .dev-server .name')].find((x) => x.textContent === 'Smoke new');
          for (let i = 0; i < 100 && !(row() && !dlg.open && document.querySelector('.term-tab.active')?.textContent.includes('Smoke new')); i++) await pause(100);
          return { plan, button, focused, closed: !dlg.open, row: Boolean(row()), tab: document.querySelector('.term-tab.active')?.textContent ?? '', problem: document.getElementById('new-agent-problem').textContent };
        })()`);
        const made = await ctl('identity.get', { id: 'local:smoke-new' }).catch((e) => ({ error: e.message }));
        const reach = await ctl('identity.reach', { id: 'local:smoke-new' }).catch(() => ({ types: {} }));
        agentRun.newAgent.core = { status: made.status, grants: Object.entries(reach.types ?? {}).flatMap(([type, by]) => Object.entries(/** @type {any} */ (by)).flatMap(([effect, list]) => /** @type {any[]} */ (list).map((g) => `${type}:${g.resource} ${g.permission} ${effect}`))) };
        for (const x of (await ctl('session.list')).filter((/** @type {any} */ x) => x.identity === 'local:smoke-new')) await ctl('session.stop', { id: x.id });

        // Profiles (H5): another profile's identity is not listed here, and Start refuses it whatever the renderer sends.
        await ctl('profile.create', { id: 'smoke-lab', displayName: 'Smoke lab' });
        await ctl('identity.create', { id: 'local:smoke-lab-agent', kind: 'ai-agent', displayName: 'Lab agent', profile: 'smoke-lab' });
        agentRun.profiles = await wc.executeJavaScript(`(async () => {
          const p = await window.acc.profile.info();
          const a = await window.acc.agents.info();
          const start = await window.acc.agents.start('local:smoke-lab-agent').then(() => 'started', (e) => String(e.message || e));
          return { active: p.active, list: p.list.map((x) => x.id), agents: a.rows.map((r) => r.name), start, button: document.getElementById('workspace').textContent };
        })()`);
        await wc.executeJavaScript(`(async () => { await window.acc.workspace.switch('default'); await window.acc.workspace.remove('agents-smoke'); })()`).catch(() => {});
      } catch (err) {
        agentRun = { ...agentRun, error: err instanceof Error ? err.message : String(err) };
      } finally {
        // The contained session's tab, and the plain terminal the workspace switch opened in its folder.
        for (const s of terminals.listSessions().filter((x) => x.session || x.ws === 'agents-smoke')) terminals.kill(s.id);
        await wc.executeJavaScript(`document.querySelectorAll('.term-tab.agent .close').forEach((b) => b.click())`).catch(() => {});
        coreProc?.kill();
        await wait(500);
        if (saved === undefined) delete process.env.HOUSTON_CORE_DATA; else process.env.HOUSTON_CORE_DATA = saved;
        try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch (err) { console.warn(`[smoke] couldn't remove ${root}: ${err instanceof Error ? err.message : err}`); }
      }
      console.log(`[smoke] agents=${JSON.stringify(agentRun)}`);
      check('the Agents tab starts a contained shell for an identity in the workspace folder, types into it, and Stop ends it',
        Boolean(agentRun?.before?.name === 'Smoke shell' && agentRun.before.buttons.includes('Start') && agentRun.before.shown?.join() === 'Start,Suspend,…' && /Smoke shell/.test(agentRun.tab ?? '')
          && agentRun.prompt && agentRun.wrote === 'agent-smoke-ok' && agentRun.cwd?.toLowerCase() === ws.toLowerCase()
          && agentRun.after?.sessions === 0 && agentRun.after.exited && agentRun.ended?.includes('stopped')), agentRun);
      check('the approval bar shows the exact request, identity and workspace; Deny refuses it, Allow for this session lets the same request through again without asking',
        Boolean(agentRun?.denyCard?.shown && agentRun.denyCard.who === 'local:smoke-shell' && agentRun.denyCard.what === 'connect to example.org:443'
          && agentRun.denyCard.where?.toLowerCase().includes(ws.toLowerCase()) && /^denies in \d+ s$/.test(agentRun.denyCard.left) && agentRun.denyCard.focus === 'approval-deny'
          && agentRun.denied === '403' && agentRun.allowCard?.what === 'connect to example.com:443' && agentRun.allowed === 'done'
          && agentRun.approvals?.asked.join() === 'example.org:443,example.com:443'
          && agentRun.approvals.decided.join() === 'example.org:443 deny deny,example.com:443 session allow' && agentRun.barAfter === true), agentRun);
      check('a Control API call without the window\'s key (ctl, a host-run server) waits on a card naming a program running as you, with no "this session", and Deny refuses it',
        Boolean(agentRun?.controlCard?.shown && agentRun.controlCard.who === 'A program running as you' && agentRun.controlCard.what?.startsWith("call the Core's grant.add with ")
          && agentRun.controlCard.what.includes('net:smoke.invalid:443') && agentRun.controlCard.sessionHidden === true && /^No answer = not run/.test(agentRun.controlCard.note ?? '')
          && agentRun.controlCard.outcome === 'denied'), agentRun?.controlCard);
      check('Stop All on the navbar ends every running session within 5 s, says how many, and is audited; the menu gives it Ctrl+Shift+Backspace',
        Boolean(agentRun?.stopAll?.running === 2 && agentRun.stopAll.left === 0 && agentRun.stopAll.ms < 5000
          && agentRun.stopAll.toast === 'Stop All: stopped 2 agent sessions.' && agentRun.stopAll.kept && agentRun.stopAll.closed && agentRun.stopAll.audit?.join() === 'local:operator 2 running'
          && agentRun.stopAll.key === 'CmdOrCtrl+Shift+Backspace'), agentRun?.stopAll);
      const lg = agentRun?.logs;
      check('the Logs tab lists the audit log newest first, filters by decision and by session, and shows an event whole on a click',
        Boolean(lg?.all > 5 && lg.stopAll && lg.identities.includes('local:smoke-shell') && lg.sessions === 3
          && lg.denied.includes('egress.connect example.org:443') && lg.deniedClasses.every((/** @type {string} */ c) => c.endsWith(' deny'))
          && lg.oneSession && lg.detail), lg);
      // The operator denied example.org at a card: Why? names the ask grant that put the card up.
      check('Why? on a denied row says what decided it and what would change it (HOU-AIMCP-006)',
        Boolean(/^ask: ask grant \(net:example\.org:443\)/.test(lg?.why ?? '') && /It asks: the operator answers a card/.test(lg.why)), lg?.why);
      const st = agentRun?.settings;
      const pn = agentRun?.pane;
      check('Settings opens a pane: a checkbox saves through main and a bad value is refused with the reason; the agent controls are read-only there',
        Boolean(pn && pn.h2.join() === 'Start and new tab,General,Browser,Files,Terminal,Sources,Project Hub,Remote window,Agents and security' && pn.off === false && pn.savedOff && pn.on === true && pn.savedOn
          && /absolute path/.test(pn.refused) && pn.readOnly.includes('Hard denies') && !pn.readOnly.includes('Close to tray') && pn.closed), pn);
      check('the pane\'s link opens every control under its scope (global, profile, workspace, session) with its value now, the Core\'s from the Core; Ctrl+, on the menu',
        Boolean(st && st.scripts === 0 && st.h2.join() === 'Global,Profile: Default,Workspace: Agents smoke,Session'
          && st.rows['Log limits'] === '100 MB a transcript, 5 GB for transcripts and the audit log together; oldest transcripts deleted first, then the oldest audit segments' && st.rows['Running agent sessions'] === '0 sessions'
          && st.rows['Agent identities and grants']?.startsWith('2 identities, 3 grants (2 ask)') && st.rows.Folder?.toLowerCase() === ws.toLowerCase()
          && agentRun.settingsKey === 'CmdOrCtrl+,'), { ...st, key: agentRun?.settingsKey });
      const hl = agentRun?.health;
      check('Help › Health shows every check with the Core\'s audit chain and storage, and as text to copy; the copy and the diagnostics bundle have the user folder scrubbed',
        Boolean(hl && hl.scripts === 0 && hl.rows['Houston Core'] === '✓' && /^Houston health: /.test(hl.copy) && /\n✓ Audit chain: /.test(hl.copy)
          && hl.selectAll === 'all' && hl.copyHome === false && hl.copy.includes('%USERPROFILE%') && hl.rows['Audit chain'] === '✓' && hl.rows['Core storage'] === '✓' && hl.rows['MCP server'] === '✓'
          && agentRun.bundle?.checks > 5 && agentRun.bundle.coreLog && agentRun.bundle.home === false), { ...hl, bundle: agentRun?.bundle });
      const ig = agentRun?.integrations;
      const cf = ig?.read?.confirm;
      check('Integrations: Pin says what it allows, and Remove asks in a sentence that stays until Esc, then focus is back on the row (HOU-UX-013)',
        Boolean(/^Pin lets this server's 3 tools run/.test(ig?.read?.pinNote ?? '') && /^Remove smoke-stub\?/.test(cf?.text ?? '') && cf?.said === cf?.text && cf?.focus === 'Cancel' && cf?.stillThere && cf?.closed && cf?.focusRow),
        { pinNote: ig?.read?.pinNote, confirm: cf });
      check('the Integrations tab shows a registered server\'s command before it runs, installs it, lists the tools a pin would serve, shows one whole on a click, and pins them',
        Boolean(ig?.before?.buttons.join() === 'Install,Remove' && ig.before.runs.includes('stub-mcp-server.js') && ig.read.tools.join() === 'big,echo,env'
          && ig.read.expanded === 'true' && /^Echo the text back\.\n\nInput schema: \{[\s\S]*"text"/.test(ig.read.detail ?? '')
          && ig.read.buttons[0] === 'Pin 3 tools' && /^3 tools served · last start \d+\.\d s ok$/.test(ig.pinned) && ig.state === 'pinned'
          // Install asked first: the server runs as you (HOU-SEC-004).
          && smokeDialogs.includes('Run smoke-stub outside a container?')
          // Local models depend on the machine, so that group is left out of the comparison.
          && ig.sections.filter((x) => !x.startsWith('Local models')).join() === 'MCP servers (1, ⚠ 1 unconfined),Secrets (0),Standing grants (1),Memory (0 waiting, 1 approved),Agent backends (2)'), ig);
      const fd = agentRun?.feed;
      if (fd) {
        check("the Feed tab shows each category, Add as discovered registers the item's MCP server as discovered, and Home shows the advisory for an installed tool only",
          Boolean(fd.groups?.join() === 'Advisories (2),MCP servers (1)' && fd.discovered === 'discovered' && fd.home
            && fd.feedCard.includes('smoke-stub') && !fd.feedCard.includes('not-installed-tool')
            && fd.rowKeys[0] === 0 && fd.rowKeys[1] === 'button' && fd.rowKeys[2]?.includes('Smoke MCP server')), fd);
      }
      check('the Integrations tab lists a standing grant with who it runs as, and Pause and Resume change it in the Core',
        Boolean(ig?.grantBefore?.sub === 'local:smoke-shell · up to 5 min' && ig.grantBefore.buttons.join() === 'Pause,Revoke' && /^paused/.test(ig.grantPaused)
          && ig.grantStatus === 'active' && ig.grantChanges?.join() === 'standing.create,standing.pause,standing.resume'), ig);
      const na = agentRun?.newAgent;
      check('New agent makes an identity that may change only this folder, activates it and starts it (HOU-UX-001)',
        Boolean(na && na.plan.length === 1 && /nowhere else/.test(na.plan[0]) && na.button === 'Create and start' && na.focused === 'new-agent-name' && na.closed && na.row
          && /Smoke new/.test(na.tab) && na.core?.status === 'active' && na.core.grants.length === 1 && /^file:.*\/\*\* write allow$/.test(na.core.grants[0])), na);
      const lc = agentRun?.lifecycle;
      const due = lc?.core?.reviewBy ? Math.round((Date.parse(lc.core.reviewBy) - Date.now()) / 86_400_000) : null;
      check('the Agents tab keeps Start and Suspend in sight, marks an identity reviewed from its … menu, suspends and activates it in the Core, and opens the Identity Center with its grants and reach',
        Boolean(lc?.before?.join() === 'Start,Suspend,…' && /^Mark reviewed: due again in 90 days \(now: [^)]+\),Open in the Identity Center,-,Retire…/.test(lc.menu?.join() ?? '') && lc.suspended.buttons[0] === 'Activate' && /suspended/.test(lc.suspended.sub)
          && lc.core.status === 'active' && due === 90 && lc.core.actions.slice(-3).join() === 'identity.review,identity.suspend,identity.activate'
          && lc.page?.h1 === 'Identity Center' && lc.page.scripts === 0 && lc.page.h2.includes('Smoke shell')
          && lc.page.h3.includes('What it can reach') && lc.page.text.includes('due in 90 days')), lc && { ...lc, page: lc.page && { ...lc.page, text: lc.page.text.slice(0, 400) } });
      const pr = agentRun?.profiles;
      check('the window runs as one profile: the 🧭 menu lists the Core\'s profiles, the Agents tab shows only this profile\'s identities, and Start refuses another profile\'s',
        Boolean(pr?.active === 'default' && pr.list.join() === 'default,smoke-lab' && pr.agents.includes('Smoke shell') && !pr.agents.includes('Lab agent')
          && /belongs to profile smoke-lab/.test(pr.start) && !pr.button.includes('·')), pr);
      const tr = agentRun?.transcript;
      check('a session\'s transcript opens from the Logs tab as a script-free page, with what it printed and a typed key replaced by its marker',
        Boolean(tr?.url?.endsWith(String(agentRun?.sessionId)) && tr.h1 === 'Session transcript' && tr.scripts === 0
          && /# session .* · local:smoke-shell/.test(tr.text) && tr.text.includes('agent-smoke-ok') && tr.text.includes('[REDACTED:anthropic-key]')
          && !tr.text.includes('SMOKEsmoke') && /# ended: stopped/.test(tr.text)), { ...tr, text: tr?.text?.slice(-600) });
    }
    // Last, so it shows terminal_run's output in the terminal.
    await wait(1500);
    await shot('shell.png', wc);
    console.log(`[smoke] screenshots in ${dir}`);
  }
}
