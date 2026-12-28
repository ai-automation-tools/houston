// The tab and terminal IPC: what the shell may ask of the browser tabs and the terminals, each
// argument by name and coerced (HOU-SEC-009), and the start-up restore of last session's tabs.
// Split from main.js (HOU-ARCH-001).
import os from 'node:os';
import { terminalStart } from '../../shared/prefs.js';
import { toUrl } from '../../shared/url.js';

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   on: (channel: string, fn: (...args: any[]) => void) => void,
 *   tabs: any, terminals: any, tracker: { cancel: (terminal: number) => void },
 *   store: { layout: () => any, addRecent: (item: object) => unknown },
 *   workspaces: { active: string, restore: (start: boolean) => void },
 *   send: (channel: string, ...args: any[]) => void,
 *   sidebarFolders: () => Promise<{ dir: string }[]>,
 *   focusShell: () => void, openExternal: (url: string) => unknown,
 *   ready: Promise<unknown>, waitMs?: number, restoreTabs?: boolean,
 * }} deps `ready`: the shells listed and the MCP server up, which a terminal waits for at most `waitMs`;
 *   `restoreTabs`: false for a smoke run, which neither restores nor saves the profile's tabs
 */
export function registerTabIpc({ handle, on, tabs, terminals, tracker, store, workspaces, send, sidebarFolders, focusShell, openExternal, ready, waitMs = 2000, restoreTabs = true }) {
  handle('tabs:create', (input) => tabs.create(toUrl(String(input || 'about:blank'))).id);
  handle('tabs:activate', (id) => tabs.activate(Number(id)));
  handle('tabs:close', (id) => tabs.close(Number(id)));
  handle('tabs:navigate', (input) => tabs.navigate(toUrl(String(input))));
  handle('tabs:command', (action) => tabs.command(action));
  // The strip's own menu and drags: a tab id and yes or no, or the ids in their new order.
  handle('tabs:mute', (id, on) => tabs.setMuted(Number(id), on === true));
  handle('tabs:pin', (id, on) => tabs.setPinned(Number(id), on === true));
  handle('tabs:order', (ids) => tabs.setOrder(ids));
  // Electron's findNext means "start a new session": true as the text changes, false to step.
  handle('tabs:find', (text, forward, newSession) => tabs.find(String(text).slice(0, 1000), { forward: forward !== false, findNext: Boolean(newSession) }));
  handle('tabs:stopFind', () => tabs.stopFind());
  on('tabs:bounds', (rect) => tabs.setBounds(rect));
  // Whatever covers the page takes the keyboard too: a hidden view keeps focus otherwise
  // (Ctrl+D on a page, then typing in the ☆ form, typed into the page).
  on('tabs:hidden', (hidden) => {
    tabs.setHidden(Boolean(hidden));
    if (hidden) focusShell();
  });
  // The shell asks once its tab listeners are wired. The smoke run neither restores
  // nor saves, so it can't disturb the real profile's tabs.
  let restored = !restoreTabs;
  // Answers how many tabs it opened: with none, the shell shows Home.
  handle('tabs:restore', () => {
    if (restored) return 0;
    restored = true;
    // Settings › Start and new tab: Home instead of the last session's tabs.
    workspaces.restore(store.layout().startTab === 'start');
    return tabs.list().length;
  });
  handle('tabs:openExternal', (url) => {
    const u = String(url);
    if (/^https?:/i.test(u)) return openExternal(u);
  });

  handle('term:create', async (opts) => {
    // The window no longer waits for these at load (HOU-PERF-001); a terminal does, at most 2 s, so the
    // first one still has the MCP address and a WSL default shell is in the list.
    await Promise.race([ready, new Promise((r) => setTimeout(r, waitMs))]);
    // No folder named (a workspace without one): Settings › Terminal › Terminals open in.
    const cwd = opts?.cwd || terminalStart(store.layout().terminalFolder, await sidebarFolders(), os.homedir());
    // Each field by name: a `run` from the renderer would start a managed run with no confirm (HOU-SEC-009).
    const t = terminals.create({ cwd, cols: opts?.cols, rows: opts?.rows, auto: !opts?.cwd, shell: opts?.shell ?? store.layout().defaultShell, ws: workspaces.active });
    send('recent:changed', store.addRecent({ type: 'terminal', target: t.cwd, label: t.cwd }));
    return t;
  });
  on('term:write', (id, data) => terminals.write(Number(id), data));
  // The terminals running now, each with its recent output: the remote window attaches them (ADR-007).
  handle('term:list', () => terminals.listSessions().filter((s) => !s.exited).map((s) => ({ ...s, backlog: terminals.read(s.id)?.raw ?? '' })));
  // The terminal tab's 'Let agents read this terminal' (HOU-SEC-002): an id and yes or no, nothing else.
  handle('term:share', (id, on) => terminals.setShared(Number(id), on === true));
  on('term:active', (id) => { terminals.activeId = Number.isInteger(id) ? id : null; });
  on('term:resize', (id, cols, rows) => terminals.resize(Number(id), cols, rows));
  // Closing a run's terminal before it ends is its Cancel.
  handle('term:kill', (id) => {
    tracker.cancel(Number(id));
    terminals.kill(Number(id));
  });
}
