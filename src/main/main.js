// Houston: main process. One BaseWindow holding the shell UI (sidebar, tab
// strip, terminal panel) as a WebContentsView, with a WebContentsView per browser tab
// stacked over the shell's content area.

import { app, BaseWindow, Menu, Notification, Tray, WebContentsView, dialog, ipcMain, nativeTheme, net, protocol, session, shell } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { appendLog, logCrashes, logError } from './applog.js';
import { mark } from './startup.js';
import { builtIn, hub, importHub, subscribeHubEvents } from './hub.js';
import { chat } from './chat.js';
import { cronsole } from './cronsole.js';
import { mcpLog, startMcp } from './mcp.js';
import { store } from './store.js';
import { activeProfile, setNextProfile } from './profile.js';
import { browsePartition, switchWarning } from '../shared/profiles.js';
import { Tabs } from './tabs.js';
import { setupDownloads, showDownload } from './downloads.js';
import { Terminals, ptyDrainMs } from './terminal.js';
import { extensionsMenu, listExtensions, setupExtensions } from './extensions.js';
import { loadBlocker } from './adblock.js';
import { smokeDialogs, smokeMenus } from './smokemenus.js';
import { serveDocs, invalidateDocsIndex } from './docs.js';
import { diffPage as gitDiff, status as gitStatus } from './git.js';
import { DevServers } from './devservers.js';
import { fileListing, isLocalFileUrl, toUrl } from '../shared/url.js';
import { chromeUserAgent, cleanSavedTabs, savedActiveIndex } from '../shared/session.js';
import { allTools } from '../shared/tools.js';
import { conptyInfo } from '../shared/shells.js';
import { elementLine, pageHost } from '../shared/pageactions.js';
import { Confirmations } from '../shared/confirm.js';
import { Runs, changedFiles, runIdFromUrl, runInfo, runRows, runStateText } from '../shared/runs.js';
import { docPage, escapeHtml, runLogPage } from '../shared/docs.js';
import { cleanOutput } from '../shared/output.js';
import { Activity, activityRows } from '../shared/activity.js';
import { menuItems } from '../shared/menu.js';
import { rootFolders } from '../shared/tree.js';
import { visitItem } from '../shared/recent.js';
import { COLLECTION_PREFIX, isBrowserSource } from '../shared/bookmarks.js';
import { bookmarkOp, bookmarks } from './bookmarks.js';
import { isPermissionAllowed } from '../shared/permissions.js';
import { mergeNews, parseNews } from '../shared/news.js';
import { addWorkspace, drivePath, removeWorkspace, saveWorkspace, workspaceSummary } from '../shared/workspaces.js';
import { chatRow, coreRow, cronsoleRow, hubRow, mcpRow, shellRows } from '../shared/connections.js';
import { core } from './core.js';
import { coreSettings, createAgents, identitiesPage, integrations, transcriptPage } from './agents.js';
import { unconfinedInstallWarning } from '../shared/integrations.js';
import { feed, homeInfo } from './feed.js';
import { controls, settingsBody } from '../shared/scopes.js';
import { PANE_ROWS, layoutPatch, prefChange, terminalStart } from '../shared/prefs.js';
import { bundleName, coreHealthRows, diagnosticsBundle, healthBody } from '../shared/health.js';
import { tailLines } from '../../core/health.js';
import { secureDirOnce } from '../../core/acl.js';
import { appSecretValues, childEnv, renamedWarnings } from './env.js';
import { watchApprovals } from './approvals.js';
import { STOP_ALL_DEADLINE_MS, isCoreCommandLine, stopAllText } from '../shared/stopall.js';
import { dataDir as coreDataDir } from '../../core/client.js';
import { describeAsk } from '../shared/approvals.js';
import { conversationText, isConversationId, removeConversation, renameConversation, searchConversations, titleFrom, touchConversation } from '../shared/conversations.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const execFileAsync = promisify(execFile);
const ROOT = path.resolve(HERE, '..', '..');
const CONFIRM_TIMEOUT_MS = 5 * 60 * 1000;
const TERM_WAIT_MS = 2000;

// acc://shell/... serves the shell UI. Mapped prefixes only, and every resolved path is
// checked to stay under its folder, so a crafted URL can't read anything else on disk.
const SERVE = [
  ['/vendor/xterm/', path.join(ROOT, 'node_modules', '@xterm', 'xterm')],
  ['/vendor/addon-fit/', path.join(ROOT, 'node_modules', '@xterm', 'addon-fit')],
  ['/vendor/addon-search/', path.join(ROOT, 'node_modules', '@xterm', 'addon-search')],
  ['/shared/', path.join(ROOT, 'src', 'shared')],
  ['/', path.join(ROOT, 'src', 'renderer')],
];

protocol.registerSchemesAsPrivileged([
  { scheme: 'acc', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// ACC_USER_DATA: run on another profile (npm run smoke's throwaway one). Before the
// single-instance lock, which is per profile, so a smoke run works beside the real app.
// The data folder keeps its first name while the app is called Houston (productName), until the
// move is decided before the installer (HOU-DEVEX-002). ACC_USER_DATA is the old name of HOUSTON_USER_DATA.
app.setPath('userData', process.env.HOUSTON_USER_DATA || process.env.ACC_USER_DATA || path.join(app.getPath('appData'), 'ai-command-center'));
// A smoke run's downloads stay in its throwaway profile, out of the real Downloads folder.
if (process.env.ACC_SMOKE_DIR) app.setPath('downloads', path.join(app.getPath('userData'), 'downloads'));

// A smoke run keeps painting and running timers while its window is covered or minimized,
// so its checks don't depend on the desktop being left alone. The real app keeps Chromium's
// throttling, which saves power when it's in the background.
if (process.env.ACC_SMOKE_DIR) {
  for (const s of ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling']) app.commandLine.appendSwitch(s);
}

// The active profile's browser storage (H5): another profile's cookies and sign-ins are never loaded.
// After the userData folder is final: profile.json is read from it.
const BROWSE_PARTITION = browsePartition(activeProfile());

// Before any renderer or service worker starts: they read navigator.userAgent from this.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback);

/**
 * A native context menu. A smoke run records its items (label or role, a disabled one marked)
 * in smokeMenus and closes it at once instead of drawing a menu nothing could click.
 * @param {Electron.MenuItemConstructorOptions[]} template
 * @param {() => void} [closed]
 */
function showMenu(template, closed) {
  if (process.env.ACC_SMOKE_DIR) {
    smokeMenus.push(template.map((i) => (i.type === 'separator' ? '-' : `${i.label ?? i.role}${i.enabled === false ? ' (off)' : ''}`)));
    closed?.();
    return;
  }
  Menu.buildFromTemplate(template).popup({ callback: closed });
}

// One instance: a second launch focuses the first, or with --quit (Start-Houston.ps1
// -Quit, the Stop-Houston task) makes it quit as File → Quit does; --quit with nothing
// running just ends. exit(), not quit(): quit() is async, so whenReady would still run and
// start a second MCP server over the first's mcp.json.
if (!app.requestSingleInstanceLock() || process.argv.includes('--quit')) app.exit(0);

/** @type {BaseWindow | null} */
let win = null;
/** @type {WebContentsView | null} */
let shellView = null;
/** @type {Awaited<ReturnType<typeof startMcp>> | null} */
let mcp = null;
/** The active workspace's conversations; set once the store is readable. @type {import('../shared/conversations.js').ConversationIndex} */
let convs;
const cron = cronsole();
/** @type {(() => void) | null} */
let stopEvents = null;
/** @type {Tray | null} */
let tray = null;
/** Writes the diagnostics bundle and returns its path; set once the window is up. @type {(() => Promise<string>) | null} */
let saveDiagnostics = null;
// Set on a real quit (File → Quit, the tray's Quit, a smoke run's app.quit()), so the
// window's close goes through instead of hiding to the tray.
let quitting = false;

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * A bar is waiting and the window isn't in front: flash the taskbar button and show a Windows
 * notification, so a card doesn't deny unseen (HOU-UX-002). It has no buttons: the answer
 * stays in the window, and clicking it only brings the window forward.
 * @param {string} body
 */
function nudge(body) {
  if (!win || win.isDestroyed() || (win.isVisible() && win.isFocused())) return;
  win.flashFrame(true);
  win.once('focus', () => win?.flashFrame(false));
  // ponytail: Windows shows the toast only for an app with a Start-menu AppUserModelID, which an
  // unpackaged run lacks; the flash always works. The installer (HOU-RELEASE-004) sets one.
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: 'Houston is waiting for your answer', body: body.length > 200 ? `${body.slice(0, 199)}…` : body });
  n.on('click', showWindow);
  n.show();
}

/**
 * Closing the window hides it to the tray (layout.json's closeToTray, on by default), or quits.
 * @param {boolean} on
 */
function setCloseToTray(on) {
  store.saveLayout({ closeToTray: on });
  const item = Menu.getApplicationMenu()?.getMenuItemById('close-to-tray');
  if (item) item.checked = on;
  tray?.setContextMenu(trayMenu());
}

/**
 * Shows or hides the window's menu bar (layout.json's menuBar). Hidden or not, the menu stays
 * set, so its shortcuts keep working; only Alt's showing it changes.
 * @param {import('../shared/prefs.js').LayoutPrefs['menuBar']} mode
 */
function applyMenuBar(mode) {
  if (!win) return;
  win.setAutoHideMenuBar(mode === 'alt');
  win.setMenuBarVisibility(mode === 'always');
}

function trayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Show Houston', click: showWindow },
    { label: 'Stop all agent sessions', click: () => stopAllSessions() },
    { label: 'Close to tray', type: 'checkbox', checked: store.layout().closeToTray, click: (mi) => setCloseToTray(mi.checked) },
    { type: 'separator' },
    { label: 'Quit Houston', click: () => app.quit() },
  ]);
}

// ponytail: the tray borrows the Electron binary's own icon; ship an .ico when the app gets one.
async function createTray() {
  tray = new Tray(await app.getFileIcon(process.execPath, { size: 'small' }));
  tray.setToolTip('Houston');
  tray.setContextMenu(trayMenu());
  tray.on('click', showWindow);
}

// The hotkey for Stop All; the toolbar button's title in index.html names it too.
const STOP_ALL_KEY = 'CmdOrCtrl+Shift+Backspace';

/**
 * Stop All (SEC-10): end every session the Core runs. The hotkey, the tray and the toolbar button
 * all land here, in the main process; the tray needs no page, so it works with the window hung.
 * A Core that doesn't answer in STOP_ALL_DEADLINE_MS is ended with its whole process tree, which
 * ends every container it runs (HOU-SEC-005). The window shows the result; with the window
 * hidden, a Windows notification does (HOU-UX-011).
 * @returns {Promise<import('../shared/stopall.js').StopAllResult>}
 */
async function stopAllSessions() {
  /** @type {import('../shared/stopall.js').StopAllResult} */
  let r;
  try {
    r = await core.call('stop.all', {}, STOP_ALL_DEADLINE_MS);
  } catch (e) {
    const err = /** @type {Error & { code?: string }} */ (e);
    r = err.code === 'ENOENT' ? { error: 'The Houston Core is not running, so no agent session is either.' }
      : err.code === 'ETIMEDOUT' ? await endCore()
        : { error: err.message };
  }
  send('agents:stopped', r);
  send('agents:changed');
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) {
    if (Notification.isSupported()) new Notification({ title: 'Houston', body: stopAllText(r) }).show();
  }
  return r;
}

/**
 * Stop All's out-of-band path: end the Core process control.json names, and every process under
 * it (its containers' brokers and what runs in them), with taskkill. Only when that pid's command
 * line is the Core's (isCoreCommandLine), so a reused pid is never touched; another app's
 * containers aren't under it.
 * @returns {Promise<import('../shared/stopall.js').StopAllResult>}
 */
async function endCore() {
  const sys = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  const opts = { env: childEnv(process.env), windowsHide: true, timeout: 10_000 };
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(coreDataDir(), 'control.json'), 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) throw new Error('control.json names no pid');
    const { stdout } = await execFileAsync(path.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], opts);
    if (!isCoreCommandLine(stdout.trim())) throw new Error(`process ${pid} isn't the Core, so nothing was ended`);
    await execFileAsync(path.join(sys, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], opts);
    appendLog('app.log', `${new Date().toISOString()} stop-all no answer in ${STOP_ALL_DEADLINE_MS} ms, ended the Core (pid ${pid}) and its process tree\n`);
    return { forced: true };
  } catch (e) {
    return { error: `the Core didn't answer in 5 s, and ending it failed: ${/** @type {Error} */ (e).message}` };
  }
}

/** @param {string} channel @param {...unknown} args */
function send(channel, ...args) {
  if (channel === 'term:data') mark('termData');
  if (shellView && !shellView.webContents.isDestroyed()) shellView.webContents.send(channel, ...args);
}

function serveShell() {
  protocol.handle('acc', (req) => {
    const url = new URL(req.url);
    if (url.host !== 'shell') return new Response('not found', { status: 404 });
    const pathname = decodeURIComponent(url.pathname);
    for (const [prefix, dir] of SERVE) {
      if (!pathname.startsWith(prefix)) continue;
      const file = path.resolve(dir, pathname.slice(prefix.length) || 'index.html');
      if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return new Response('not found', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    }
    return new Response('not found', { status: 404 });
  });
}

/**
 * Accept IPC only from the shell UI. Browser tabs run untrusted pages; they have no
 * preload that exposes these channels, and this check refuses them even if they did.
 * @param {Electron.IpcMainInvokeEvent | Electron.IpcMainEvent} e
 */
function fromShell(e) {
  // The shell's main frame on acc://shell, not just its webContents: a subframe can't speak for it.
  return shellView !== null && e.sender === shellView.webContents
    && e.senderFrame === shellView.webContents.mainFrame && Boolean(e.senderFrame?.url.startsWith('acc://shell/'));
}

/**
 * @param {string} channel
 * @param {(...args: any[]) => unknown} fn
 */
function handle(channel, fn) {
  ipcMain.handle(channel, (e, ...args) => {
    if (!fromShell(e)) throw new Error('refused');
    return fn(...args);
  });
}

/** @param {string} channel @param {(...args: any[]) => void} fn */
function on(channel, fn) {
  ipcMain.on(channel, (e, ...args) => { if (fromShell(e)) fn(...args); });
}

const NEWS_TIMEOUT_MS = 15_000;
const NEWS_MAX_BYTES = 2_000_000;

/**
 * One News source's text: an http(s) address fetched with a deadline and a size cap, or
 * a local `.md` path from settings.json read from disk. Node's fetch, so no browse-session cookies go with it.
 * @param {string} url
 */
async function readNewsSource(url) {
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

/** @param {Electron.MenuItemConstructorOptions[]} [extensions] the Extensions submenu, once they're set up */
function buildMenu(extensions = [{ label: 'Loading…', enabled: false }]) {
  /** @param {string} label @param {string | undefined} accelerator @param {string} action */
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => send('shortcut', action) });
  /** Edit's items name their keys but don't take them (registerAccelerator: false): Ctrl+C has to stay a terminal's interrupt. @param {string} label @param {string} accelerator @param {Electron.MenuItemConstructorOptions['role']} role */
  const edit = (label, accelerator, role) => ({ label, accelerator, role, registerAccelerator: false });
  // Laid out like VS Code's menus: File, Edit, View, Go, Terminal, then Extensions and Help.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        // Ctrl+L and Ctrl+R are left off the menus on purpose: in PowerShell they clear
        // the screen and search history. Browser tabs map them in tabs.js instead.
        item('New Tab', 'CmdOrCtrl+T', 'new-tab'),
        item('Reopen Closed Tab', 'CmdOrCtrl+Shift+T', 'reopen-tab'),
        { type: 'separator' },
        item('Add a Workspace…', undefined, 'add-workspace'),
        { type: 'separator' },
        item('Save Page As…', 'CmdOrCtrl+S', 'save-page'),
        { type: 'separator' },
        item('Bookmark This Page…', 'CmdOrCtrl+D', 'bookmark-page'),
        item('Bookmark Manager', 'CmdOrCtrl+Shift+O', 'bookmark-manager'),
        { type: 'separator' },
        item('Settings', 'CmdOrCtrl+,', 'settings'),
        { type: 'separator' },
        item('Close Tab', 'CmdOrCtrl+W', 'close-tab'),
        { id: 'close-to-tray', label: 'Close to Tray', type: 'checkbox', checked: store.layout().closeToTray, click: (mi) => setCloseToTray(mi.checked) },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        edit('Undo', 'CmdOrCtrl+Z', 'undo'),
        edit('Redo', 'CmdOrCtrl+Y', 'redo'),
        { type: 'separator' },
        edit('Cut', 'CmdOrCtrl+X', 'cut'),
        edit('Copy', 'CmdOrCtrl+C', 'copy'),
        edit('Paste', 'CmdOrCtrl+V', 'paste'),
        edit('Select All', 'CmdOrCtrl+A', 'selectAll'),
        { type: 'separator' },
        item('Find in Page', 'CmdOrCtrl+F', 'find'),
        item('Search Everything', 'CmdOrCtrl+Shift+F', 'focus-search'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Command Palette…', 'CmdOrCtrl+K', 'palette'),
        { type: 'separator' },
        item('Sidebar', 'CmdOrCtrl+B', 'toggle-sidebar'),
        item('Terminal', 'CmdOrCtrl+`', 'toggle-terminal'),
        item('Chat', 'CmdOrCtrl+Shift+L', 'toggle-chat'),
        { type: 'separator' },
        item('Reload Page', 'F5', 'reload'),
        { type: 'separator' },
        item('Zoom In', 'CmdOrCtrl+=', 'zoom-in'),
        { ...item('Zoom In', 'CmdOrCtrl+Plus', 'zoom-in'), visible: false },
        item('Zoom Out', 'CmdOrCtrl+-', 'zoom-out'),
        item('Reset Zoom', 'CmdOrCtrl+0', 'zoom-reset'),
      ],
    },
    {
      label: 'Go',
      submenu: [
        item('Back', undefined, 'back'),
        item('Forward', undefined, 'forward'),
        item('Go to Address Bar', 'Alt+D', 'focus-address'),
        { type: 'separator' },
        item('Next Tab', 'Ctrl+Tab', 'next-tab'),
        item('Previous Tab', 'Ctrl+Shift+Tab', 'prev-tab'),
        {
          label: 'Switch to Tab',
          // Chrome's rule: Ctrl+1 to Ctrl+8 pick that tab, Ctrl+9 the last.
          submenu: [...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => item(`Tab ${n}`, `CmdOrCtrl+${n}`, `tab-${n}`)), item('Last Tab', 'CmdOrCtrl+9', 'tab-last')],
        },
      ],
    },
    {
      label: 'Terminal',
      submenu: [
        item('New Terminal', 'CmdOrCtrl+Shift+`', 'new-terminal'),
        { type: 'separator' },
        { id: 'stop-all', label: 'Stop All Agent Sessions', accelerator: STOP_ALL_KEY, click: () => stopAllSessions() },
      ],
    },
    { label: 'Extensions', submenu: extensions },
    {
      label: 'Help',
      submenu: [
        item('Houston Docs', 'F1', 'docs'),
        { type: 'separator' },
        item('Connections', undefined, 'connections'),
        item('Health', undefined, 'health'),
        {
          label: 'Save Diagnostics Bundle',
          click: () => saveDiagnostics?.().then((file) => shell.showItemInFolder(file), (err) => logError('diagnostics', err)),
        },
        { type: 'separator' },
        item('Toggle Page Developer Tools', 'F12', 'devtools'),
        { label: 'Toggle Shell Developer Tools', accelerator: 'CmdOrCtrl+Shift+I', click: () => shellView?.webContents.toggleDevTools() },
      ],
    },
  ]));
}

async function createWindow() {
  const layout = store.layout();
  win = new BaseWindow({ width: 1500, height: 950, minWidth: 800, minHeight: 480, title: 'Houston', autoHideMenuBar: layout.menuBar === 'alt', backgroundColor: '#0b0d10' });

  shellView = new WebContentsView({
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload', 'shell.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // The shell loads only acc://shell files from this repo. Its preload needs
      // require() for <browser-action-list>, which a sandboxed preload can't do.
      sandbox: false,
    },
  });
  win.contentView.addChildView(shellView);
  const fit = () => {
    if (!win || !shellView) return;
    const { width, height } = win.getContentBounds();
    shellView.setBounds({ x: 0, y: 0, width, height });
  };
  win.on('resize', fit);
  applyMenuBar(layout.menuBar);
  fit();

  // Nothing in the shell navigates away or opens windows; links go to tabs.
  shellView.webContents.on('will-navigate', (e) => e.preventDefault());
  shellView.webContents.setWindowOpenHandler(({ url }) => {
    tabs.create(url);
    return { action: 'deny' };
  });
  // The shell's own text fields (address bar, search, chat, Settings) get the usual edit menu.
  // Rows and the terminal cancel their contextmenu event themselves, so they never reach this.
  shellView.webContents.on('context-menu', (_e, params) => {
    if (!params.isEditable) return;
    const f = params.editFlags;
    showMenu([
      { role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste },
      { type: 'separator' }, { role: 'selectAll', enabled: f.canSelectAll },
    ]);
  });

  const browseSession = session.fromPartition(BROWSE_PARTITION);
  // Pages are untrusted: deny every permission but the few in src/shared/permissions.js.
  // Without these handlers Electron grants whatever a page asks for.
  browseSession.setPermissionRequestHandler((_wc, permission, callback) => callback(isPermissionAllowed(permission)));
  browseSession.setPermissionCheckHandler((_wc, permission) => isPermissionAllowed(permission));
  browseSession.setDevicePermissionHandler(() => false);
  // Every file: request in a tab, a page's image as much as a navigation: one naming a host
  // (an SMB sign-in that sends the user's NTLM hash) is refused, a folder gets a plain listing,
  // and anything else is read as Chromium would.
  browseSession.protocol.handle('file', async (req) => {
    if (!isLocalFileUrl(req.url)) return new Response(null, { status: 403 });
    const where = fileURLToPath(req.url);
    if (fs.statSync(where, { throwIfNoEntry: false })?.isDirectory()) {
      const entries = (await fs.promises.readdir(where, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() }));
      return new Response(fileListing(req.url, entries), { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } });
    }
    return net.fetch(req, { bypassCustomProtocolHandlers: true });
  });
  const devs = new DevServers(send);
  serveDocs(browseSession, {
    run: { title: 'Cronsole run', render: (url) => cron.page(url) },
    git: { title: 'Git diff', render: (url) => gitDiff(current().folder, url) },
    dev: { title: 'Dev server', render: async (url) => devs.page(url) },
    runlog: { title: 'Run', render: async (url) => runLog(url) },
    transcript: { title: 'Transcript', render: transcriptPage },
    settings: { title: 'Settings', render: () => settingsPage() },
    health: { title: 'Health', render: async () => docPage({ title: 'Health', trail: 'Houston › Health', body: healthBody(await healthSnapshot(), escapeHtml, { home: os.homedir(), secrets: appSecretValues() }) }) },
    identities: { title: 'Identity Center', render: () => identitiesPage() },
  });
  // Hub rescans on its own; reload the tree and drop the doc index when it says so.
  stopEvents = subscribeHubEvents(() => {
    invalidateDocsIndex();
    send('hub:changed');
  });
  setupDownloads({ session: browseSession, send });
  const tabs = new Tabs({
    window: win,
    session: browseSession,
    send,
    onVisit: (url, title) => { const item = visitItem(url, title); if (item) send('recent:changed', store.addRecent(item)); },
  });
  const terminals = new Terminals(send);
  // terminal_run's runs: a run ends when its session exits, and that exit code is its result.
  // runs.json keeps the history across restarts (the smoke run's is on its throwaway profile).
  const runs = new Runs(store.runs());
  const saveRuns = () => {
    try {
      store.saveRuns(runs.list);
    } catch (err) {
      logError('runs.json', err);
    }
    send('runs:changed');
  };
  /** The workspace repo's files by git status, or null outside a repo. @param {string} dir */
  const gitFiles = (dir) => gitStatus(dir).then((st) => (st.repo ? st.files : null), () => null);
  /** Each running run's git status from just before it started. @type {Map<number, Promise<import('../shared/git.js').GitFile[] | null>>} */
  const beforeRun = new Map();
  // The MCP panel's agent work: every ask from the confirm bar to its end.
  const activity = new Activity();
  const workChanged = () => send('activity:changed', activityRows(activity.list));
  /** @param {import('../shared/runs.js').Run | undefined} r */
  const runEnded = async (r) => {
    if (!r) return;
    if (activity.runEnded(r)) workChanged();
    saveRuns();
    const before = beforeRun.get(r.run);
    beforeRun.delete(r.run);
    if (!before) return;
    r.changed = changedFiles(await before, await gitFiles(r.cwd));
    saveRuns();
  };
  /** The active profile and the Core's list, for the 🧭 menu and Settings. The list is just the active one when the Core is down. */
  const profileInfo = async () => {
    const id = activeProfile();
    const list = process.platform === 'win32' ? await core.call('profile.list', {}, 3000).catch(() => null) : null;
    const all = /** @type {{ id: string, displayName: string, preset?: string | null }[]} */ (list ?? [{ id, displayName: id }]).map((p) => ({ id: p.id, displayName: p.displayName, preset: p.preset ?? null }));
    return { active: id, name: all.find((p) => p.id === id)?.displayName ?? id, list: all };
  };
  /** The acc://settings/ page: every control, its value now, its scope and where it's changed. */
  const settingsData = async () => {
    const settings = store.settings();
    const layout = store.layout();
    const ws = current();
    return {
      quickLinks: settings.quickLinks.length, newsSources: settings.newsSources.length, feedIndex: settings.feedIndex, bookmarkSource: layout.bookmarkSource,
      adBlock: layout.adBlock, closeToTray: layout.closeToTray,
      chat: conversation.info(), cronsole: cron.info(), mcpUrl: mcp?.url ?? '',
      workspaces: spaces.list.length,
      workspace: { name: ws.name, folder: ws.folder ?? '', tabs: tabs.list().length, terminals: terminals.listSessions().filter((t) => t.ws === spaces.active).length },
      core: await coreSettings(),
      profile: await profileInfo(),
    };
  };
  const settingsPage = async () => docPage({ title: 'Settings', trail: 'Houston › Settings', body: settingsBody(await settingsData(), escapeHtml) });

  /** The acc://runlog/<id> page. @param {string} url */
  const runLog = (url) => {
    const id = runIdFromUrl(url);
    const r = id === null ? undefined : runs.get(id);
    if (!r) throw new Error('No run has this address. Only the last 50 are kept.');
    const raw = r.state === 'running' ? terminals.read(r.terminal)?.raw ?? '' : r.output ?? '';
    const ms = runInfo(r).durationMs;
    return runLogPage({
      run: r.run,
      command: r.command,
      cwd: r.cwd,
      state: runStateText(r),
      started: new Date(r.startedAt).toLocaleString(),
      took: ms === null ? null : `${(ms / 1000).toFixed(1)} s`,
      changed: r.changed,
      output: cleanOutput(raw).trimEnd(),
    });
  };
  terminals.onExit = (id, code) => runEnded(runs.end(id, code, terminals.read(id)?.raw ?? undefined));

  // Workspaces (workspaces.json): switching swaps the tabs and the conversation, and shows
  // that workspace's terminals. Terminals keep running while hidden; a workspace's saved
  // folders open as fresh shells, so a switch never re-runs a command.
  let spaces = store.workspaces();
  /** Workspaces shown this run: their saved terminal folders follow the live ones. */
  const visited = new Set([spaces.active]);
  const current = () => spaces.list.find((w) => w.id === spaces.active) ?? spaces.list[0];
  // The smoke run neither restores nor saves, so it can't disturb the real profile.
  const persistSpaces = () => { if (!process.env.ACC_SMOKE_DIR) store.saveWorkspaces(spaces); };
  persistSpaces();
  /** The workspace whose saved tabs Home stood in for at start (Start and new tab: Home). */
  let unopened = '';
  /** Fold the open tabs and this run's terminal folders into the saved state. */
  const snapshot = () => {
    const { urls, active } = tabs.snapshot();
    const kept = cleanSavedTabs(urls);
    // Left on Home, the workspace keeps the tabs it never reopened, as every other one does.
    // ponytail: a tab opened and closed again between snapshots still counts as never opened.
    if (kept.length) unopened = '';
    const keep = spaces.active === unopened;
    // Dropped entries (blank pages) shift the index; point it at the same URL if kept.
    if (!keep) spaces = saveWorkspace(spaces, spaces.active, { tabs: kept, activeTab: active >= 0 ? kept.indexOf(urls[active]) : -1 });
    for (const id of visited) spaces = saveWorkspace(spaces, id, { terminals: terminals.folders(id) });
  };
  /** @param {import('../shared/workspaces.js').Workspace} w */
  const openTabs = (w) => {
    // acc://start/ was the start page until Home replaced it (2026-12-03): a saved one isn't reopened.
    const created = w.tabs.filter((url) => !/^acc:\/\/start\//i.test(url)).map((url) => tabs.create(url, { activate: false }));
    const i = savedActiveIndex(w.activeTab, created.length);
    if (i >= 0) tabs.activate(created[i].id);
  };
  /** What the shell gets: the list, and the active one's folder and terminal folders. */
  const workspaceInfo = () => {
    const w = current();
    return { ...workspaceSummary(spaces), folder: w.folder, terminals: w.terminals, live: terminals.folders(w.id).length > 0 };
  };
  /** @param {string} id */
  const switchTo = (id) => {
    if (id === spaces.active) return workspaceInfo();
    if (!spaces.list.some((w) => w.id === id)) throw new Error(`No workspace ${id}`);
    if (conversation.busy) throw new Error('Wait for the chat to answer, or press Stop, before switching.');
    snapshot();
    unopened = '';
    spaces = { ...spaces, active: id };
    visited.add(id);
    persistSpaces();
    tabs.closeAll();
    openTabs(current());
    convs = store.conversations(id);
    conversation.reload();
    const out = workspaceInfo();
    send('workspace:changed', out);
    return out;
  };
  handle('workspace:info', () => workspaceInfo());
  handle('profile:info', () => profileInfo());
  // Switching relaunches: every file, the browser partition and every Core query start over in the new profile.
  handle('profile:switch', async (id) => {
    const want = String(id);
    if (want === activeProfile()) return false;
    const known = await core.call('profile.list').catch(() => []);
    const target = known.find((/** @type {any} */ p) => p.id === want);
    if (!target) throw new Error(`The Core has no profile ${want}. Make one with npm run ctl -- profile.create.`);
    // What would close is said first, Cancel the default (HOU-UX-012). A smoke run records it and goes on.
    const warn = switchWarning({ name: target.displayName ?? want, terminals: terminals.sessions.size, devServers: [...devs.servers.values()].filter((d) => d.child).length });
    if (warn) {
      const go = process.env.ACC_SMOKE_DIR ? (smokeDialogs.push(warn.message), true)
        : (await dialog.showMessageBox(/** @type {any} */ (win), { type: 'question', ...warn, buttons: ['Cancel', 'Switch and restart'], defaultId: 0, cancelId: 0, noLink: true })).response === 1;
      if (!go) return false;
    }
    setNextProfile(want);
    app.relaunch();
    app.quit();
    return true;
  });
  handle('workspace:switch', (id) => switchTo(String(id)));
  handle('workspace:add', (input) => {
    const { folder, name, hubId } = input && typeof input === 'object' ? input : {};
    const dir = drivePath(folder);
    if (!dir || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not a folder: ${folder}`);
    const added = addWorkspace(spaces, { folder: dir, name, hubId });
    spaces = added.state;
    persistSpaces();
    return switchTo(added.id);
  });
  // Add a workspace (Home, the 🧭 menu): Windows' own folder dialog, opened in the sidebar's first
  // folder. Only the folder the user picks comes back; workspace:add checks it again.
  handle('workspace:pick', async () => {
    const start = (await sidebarFolders())[0]?.dir;
    const r = await dialog.showOpenDialog(/** @type {any} */ (win), { title: 'Open a folder as a workspace', properties: ['openDirectory'], ...(start ? { defaultPath: start } : {}) });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  handle('workspace:remove', (id) => {
    const target = String(id);
    if (target === spaces.active) switchTo(spaces.list[0].id);
    spaces = removeWorkspace(spaces, target);
    visited.delete(target);
    store.removeChats(target);
    persistSpaces();
    const out = workspaceInfo();
    send('workspace:changed', out);
    return out;
  });

  /** @param {string} id @param {'code' | 'reveal' | 'default'} how @param {string} label */
  const openInHub = async (id, how, label) => {
    await hub.open(id, how);
    send('recent:changed', store.addRecent({ type: 'file', target: id, label }));
  };

  // terminal_run, cron_run, tab_click and tab_fill: the shell shows the command, the task's
  // name or the page action and answers yes or no. What runs and where stays here; the
  // answer can't change it.
  /** @type {Confirmations<boolean>} */
  const confirmations = new Confirmations({
    show: (ask) => {
      send('mcp:confirm', ask);
      nudge(`${ask.client ? `"${ask.client}"` : 'An MCP client'} wants an answer on the confirm bar (denied in ${Math.round(CONFIRM_TIMEOUT_MS / 60_000)} min)`);
    },
    cancel: (id) => send('mcp:cancel', id),
    timeoutMs: CONFIRM_TIMEOUT_MS,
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
  /** Hosts the user let MCP clients open tabs on, until Houston restarts. */
  const openHosts = new Set();
  /** @param {number} id @param {'started' | 'succeeded' | 'failed'} state @param {unknown} [err] */
  const workEnded = (id, state, err) => {
    activity.settle(id, state, err === undefined ? null : err instanceof Error ? err.message : String(err));
    workChanged();
  };

  // The MCP server starts once there are tabs for its tools to look at.
  /** @type {import('../shared/tools.js').Sources} */
  const sources = {
    listTabs: () => tabs.list(),
    readTab: (id) => tabs.text(id),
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
    // An MCP client's first tab on a host waits for Run, so an agent can't load a logged-in page and
    // read it back, or carry what it read out in a URL, without the user seeing where (HOU-SEC-001).
    // Run allows the host until Houston restarts.
    openTab: async (url, activate, signal, client) => {
      const host = new URL(url).host;
      if (!openHosts.has(host)) {
        const w = await askFor({ kind: 'page', asked: `open ${url}`, target: host }, { open: url, page: host, client }, signal);
        if (!w) return null;
        workEnded(w.id, 'succeeded');
        openHosts.add(host);
      }
      return tabs.create(url, { activate });
    },
    openFile: (id, how) => openInHub(id, how, id.split('/').pop() || id),
    // The command and folder are fixed here, before the bar shows them. On Run this opens
    // the run's own PowerShell session there, which runs exactly that and ends; the shell
    // only attaches a tab to it.
    runCommand: async (command, cwd, signal, client) => {
      const dir = cwd ?? terminals.defaultFolder(current().folder);
      if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`cwd is not a folder: ${dir}`);
      const w = await askFor({ kind: 'command', asked: command, target: dir }, { command, cwd: dir, client }, signal);
      if (!w) return null;
      // Read git status before the command can touch anything, to list what it changed.
      const before = gitFiles(dir);
      await before;
      let t;
      try {
        t = terminals.create({ cwd: dir, ws: spaces.active, run: command });
      } catch (err) {
        workEnded(w.id, 'failed', err);
        throw err;
      }
      const r = runs.start({ terminal: t.id, command, cwd: t.cwd });
      beforeRun.set(r.run, before);
      saveRuns();
      activity.ranAs(w.id, r.run);
      workChanged();
      send('term:opened', t);
      return { run: r.run, terminal: t.id, cwd: t.cwd };
    },
    // While it runs, its output is the terminal's; once it ends, what the run kept.
    runStatus: (id) => {
      const r = runs.get(id);
      return r && { info: runInfo(r), raw: r.state === 'running' ? terminals.read(r.terminal)?.raw ?? '' : r.output ?? '' };
    },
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
  // The Core's gateway serves this server to sessions (core.js offerMcp); a Core that starts after the app is told at its next Connections check.
  let mcpOffered = false;
  const offerMcp = () => { if (mcp && !mcpOffered) core.offerMcp(mcp, (e) => logError('core.offerMcp', e)).then((ok) => { mcpOffered = ok; }); };
  const callLog = mcpLog(send);
  handle('mcp:log', () => callLog.entries);
  handle('activity:list', () => activityRows(activity.list));
  handle('runs:list', (query) => runRows(runs.list, typeof query === 'string' ? query.slice(0, 200) : ''));
  // Terminals get the address and token, so `claude` in one can reach the app (README,
  // "Drive the app from Claude Code"). The shell loads after this, so even the first has them.
  const mcpReady = startMcp(allTools(sources), (e) => callLog.add(e))
    .then((m) => {
      mcp = m;
      // HOUSTON_APP_MCP_* is the name (the window's own server; HOUSTON_MCP_* is a session's gateway). ACC_MCP_* stays one more release (HOU-DEVEX-002).
      terminals.env = { HOUSTON_APP_MCP_URL: m.url, HOUSTON_APP_MCP_TOKEN: m.token, ACC_MCP_URL: m.url, ACC_MCP_TOKEN: m.token };
      console.log(`[mcp] listening on ${m.url}`);
      offerMcp();
    })
    .catch((err) => console.error('[mcp] failed to start; the app runs without it:', err));

  // The chat panel: Claude with this app's MCP server as its tools. Each workspace has
  // its own conversations (shared/conversations.js); `convs.active` is the open one,
  // null for a new one until its first message.
  convs = store.conversations(spaces.active);
  const conversation = chat({
    mcp: () => mcp,
    send,
    load: () => store.chat(spaces.active, convs.active),
    save: (m) => {
      if (!m.length) return;
      convs = touchConversation(convs, m, Date.now());
      store.saveChat(spaces.active, /** @type {string} */ (convs.active), m);
      store.saveConversations(spaces.active, convs);
    },
  });
  /** The Chat tab's list, every word of `query` matched against names and text. @param {unknown} query */
  const conversationList = (query) => {
    const q = typeof query === 'string' ? query.slice(0, 200) : '';
    const items = convs.list.map((e) => ({ ...e, text: q.trim() ? conversationText(store.chat(spaces.active, e.id)) : '' }));
    return { active: convs.active, name: convs.list.find((e) => e.id === convs.active)?.name ?? '', list: searchConversations(items, q) };
  };
  /** Change which conversation is open, then load it; never while Claude is answering. @param {(ix: typeof convs) => typeof convs} change */
  const switchConversation = (change) => {
    if (conversation.busy) throw new Error('Wait for the answer to the last message, or press Stop.');
    convs = change(convs);
    store.saveConversations(spaces.active, convs);
    conversation.reload();
    return conversationList('');
  };
  handle('chat:info', () => conversation.info());
  handle('chat:attach', (kind) => conversation.attach(kind));
  handle('chat:send', (text, ids) => conversation.send(text, ids));
  handle('chat:stop', () => conversation.stop());
  handle('chat:list', (query) => conversationList(query));
  handle('chat:new', () => switchConversation((ix) => ({ ...ix, active: null })));
  handle('chat:open', (id) => switchConversation((ix) => {
    if (!ix.list.some((e) => e.id === id)) throw new Error('No such conversation.');
    return { ...ix, active: /** @type {string} */ (id) };
  }));
  handle('chat:rename', (id, name) => {
    convs = renameConversation(convs, id, name, isConversationId(id) ? titleFrom(store.chat(spaces.active, String(id))) : '');
    store.saveConversations(spaces.active, convs);
    return conversationList('');
  });
  handle('chat:delete', (id) => {
    const out = switchConversation((ix) => removeConversation(ix, id));
    store.deleteChat(spaces.active, String(id));
    return out;
  });

  // Cronsole: its task list through its own MCP server, its UI in a pinned tab.
  handle('cronsole:info', () => cron.info());
  handle('cronsole:tasks', () => cron.tasks());
  handle('cronsole:history', (taskId) => cron.history(taskId));
  // The identity and standing grant a task runs under (H4): its command's --grant, then the Core's record of it.
  handle('cronsole:grant', async (taskId) => {
    const id = await cron.grant(taskId);
    if (!id) return null;
    try {
      return { id, standing: await core.call('standing.get', { id }) };
    } catch (e) {
      const code = /** @type {any} */ (e).code;
      return { id, error: code === 'not_found' ? 'the Core has no standing grant by that name' : code === 'ENOENT' ? 'the Houston Core is not running' : code === 'unknown_method' ? 'the Core runs older code: restart it' : /** @type {Error} */ (e).message };
    }
  });

  // The Git tab: the active workspace's repo, read-only (src/main/git.js).
  handle('git:status', () => gitStatus(current().folder));

  // The Dev tab: servers started from the active workspace's package.json scripts
  // (src/main/devservers.js). The folder is always the workspace's; the renderer names a script.
  handle('dev:info', () => ({ folder: current().folder, ...devs.scripts(current().folder), servers: devs.list() }));
  handle('dev:start', (script) => devs.start(current().folder, String(script)));
  handle('dev:stop', (id) => devs.stop(Number(id)));
  handle('dev:restart', (id) => devs.restart(Number(id)));

  // The Connections view: the Core, Hub, Cronsole, each shell, the chat model and the MCP server.
  // Given a row's id it checks that one again (Retry), given a group ('shells') every row in it, and with none, all of them.
  /**
   * The Connections rows. Given a row's id it checks that one again (Retry), given a group ('shells') every row in it, and with none, all of them.
   * @param {string} [id]
   */
  const connectionRows = async (id) => {
    const want = (/** @type {string} */ key) => !id || id === key || (key === 'shells' && String(id).startsWith('shell:'));
    const cronRow = async () => {
      const info = cron.info();
      if (!info.configured) return cronsoleRow(info, null);
      try {
        return cronsoleRow(info, { count: (await cron.tasks()).length });
      } catch (err) {
        return cronsoleRow(info, { error: err instanceof Error ? err.message : String(err) });
      }
    };
    const groups = await Promise.all([
      want('core') ? core.status().then((s) => { if (s && !('error' in s)) offerMcp(); return [coreRow(s)]; }) : [],
      want('hub') ? hub.health().then((h) => [hubRow(h)]) : [],
      want('cronsole') ? cronRow().then((r) => [r]) : [],
      want('shells') ? shellRows(terminals.rescanShells()) : [],
      want('chat') ? [chatRow(conversation.info())] : [],
      want('mcp') ? [mcpRow(mcp)] : [],
    ]);
    return groups.flat().filter((r) => !id || r.id === id || (id === 'shells' && r.id.startsWith('shell:')));
  };
  handle('connections:check', (id) => connectionRows(id));

  // The health screen (acc://health/) and the diagnostics bundle: the Connections rows, the Core's own checks, the versions.
  const LOG_LINES = 200;
  /** @param {number} [log] core.log lines to ask the Core for */
  const coreHealth = (log = 0) => (process.platform !== 'win32' ? Promise.resolve(null)
    : core.call('core.health', { log }, 30_000).catch((/** @type {Error & { code?: string }} */ e) => ({ error: e.message, code: e.code })));
  /** @param {number} [log] */
  // The commit it runs from: there are no tagged versions yet, so the version alone says little (HOU-RELEASE-002).
  // An installed build has no .git: npm run dist stamps buildCommit into its package.json (ADR-006).
  const built = /** @type {{ buildCommit?: string }} */ (JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))).buildCommit;
  const commit = () => (built ? Promise.resolve(built) : execFileAsync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { env: childEnv(process.env), windowsHide: true, timeout: 5000 })
    .then(({ stdout }) => stdout.trim(), () => 'unknown'));
  const healthSnapshot = async (log = 0) => {
    const [rows, h, sha] = await Promise.all([connectionRows(), coreHealth(log), commit()]);
    const info = {
      Houston: `${app.getVersion()} (${sha})`, Electron: process.versions.electron, Chromium: process.versions.chrome, Node: process.versions.node,
      Windows: `${os.version()} (${os.release()})`, Profile: activeProfile(), 'Data folder': app.getPath('userData'),
      Licence: 'GPL-3.0-or-later; third-party licences in THIRD_PARTY_NOTICES.txt on each release, or npm run notices',
    };
    return { app: info, rows: [...rows, ...coreHealthRows(h)], core: h };
  };
  saveDiagnostics = async () => {
    const now = new Date();
    const { app: info, rows, core: h } = await healthSnapshot(LOG_LINES);
    const text = diagnosticsBundle({
      created: now.toISOString(), app: info, rows, core: h, appLog: tailLines(path.join(app.getPath('userData'), 'logs', 'app.log'), LOG_LINES),
    }, { home: os.homedir(), secrets: appSecretValues() });
    const dir = path.join(app.getPath('userData'), 'diagnostics');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, bundleName(now));
    fs.writeFileSync(file, text);
    return file;
  };

  // Not waiting for the WSL distributions: the shell list is asked for when the menu opens (HOU-PERF-001).
  handle('app:shells', () => terminals.ready.then(() => terminals.list()));
  handle('app:info', () => Promise.resolve(({
    quickLinks: store.settings().quickLinks,
    versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
    shell: terminals.shell,
    shells: terminals.list(),
    windowsPty: conptyInfo(process.platform, os.release()),
    layout,
    browsePartition: BROWSE_PARTITION,
  })).finally(() => mark('appInfo')));
  // Pane sizes and open panes only: a preference goes through prefs:set and its checks (HOU-SEC-009).
  handle('layout:save', (patch) => store.saveLayout(layoutPatch(patch)));

  handle('hub:health', () => hub.health());
  // The Files tree's top-level folders, from the sidebar's last scan, for where a terminal
  // starts. Before the first scan comes back, Hub gets two seconds; then it's the home folder.
  /** @type {{ name: string, dir: string }[]} */
  let sidebarRoots = [];
  const sidebarFolders = async () => {
    if (!sidebarRoots.length) {
      const s = await Promise.race([hub.scan(false), new Promise((resolve) => setTimeout(resolve, 2000, null))]).catch(() => null);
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
    const sources = store.settings().newsSources;
    const results = await Promise.all(sources.map(async (s) => {
      try {
        return { label: s.label, items: parseNews(await readNewsSource(s.url), s.label) };
      } catch (err) {
        return { label: s.label, items: [], error: err instanceof Error ? err.message : String(err) };
      }
    }));
    return {
      sources: results.map(({ label, items, error }) => ({ label, count: items.length, error })),
      items: mergeNews(results.map((r) => r.items)),
    };
  });

  handle('tabs:create', (input) => tabs.create(toUrl(String(input || 'about:blank'))).id);
  handle('tabs:activate', (id) => tabs.activate(Number(id)));
  handle('tabs:close', (id) => tabs.close(Number(id)));
  handle('tabs:navigate', (input) => tabs.navigate(toUrl(String(input))));
  handle('tabs:command', (action) => tabs.command(action));
  // Electron's findNext means "start a new session": true as the text changes, false to step.
  handle('tabs:find', (text, forward, newSession) => tabs.find(String(text).slice(0, 1000), { forward: forward !== false, findNext: Boolean(newSession) }));
  handle('tabs:stopFind', () => tabs.stopFind());
  on('tabs:bounds', (rect) => tabs.setBounds(rect));
  // Whatever covers the page takes the keyboard too: a hidden view keeps focus otherwise
  // (Ctrl+D on a page, then typing in the ☆ form, typed into the page).
  on('tabs:hidden', (hidden) => {
    tabs.setHidden(Boolean(hidden));
    if (hidden) shellView?.webContents.focus();
  });
  // The shell asks once its tab listeners are wired. The smoke run neither restores
  // nor saves, so it can't disturb the real profile's tabs.
  let restored = Boolean(process.env.ACC_SMOKE_DIR);
  // Answers how many tabs it opened: with none, the shell shows Home.
  handle('tabs:restore', () => {
    if (restored) return 0;
    restored = true;
    // Settings › Start and new tab: Home instead of the last session's tabs.
    if (store.layout().startTab === 'start') { unopened = spaces.active; return 0; }
    openTabs(current());
    return tabs.list().length;
  });
  handle('tabs:openExternal', (url) => {
    const u = String(url);
    if (/^https?:/i.test(u)) return shell.openExternal(u);
  });

  handle('term:create', async (opts) => {
    // The window no longer waits for these at load (HOU-PERF-001); a terminal does, at most 2 s, so the
    // first one still has the MCP address and a WSL default shell is in the list.
    await Promise.race([Promise.all([terminals.ready, mcpReady]), new Promise((r) => setTimeout(r, TERM_WAIT_MS))]);
    // No folder named (a workspace without one): Settings › Terminal › Terminals open in.
    const cwd = opts?.cwd || terminalStart(store.layout().terminalFolder, await sidebarFolders(), os.homedir());
    // Each field by name: a `run` from the renderer would start a managed run with no confirm (HOU-SEC-009).
    const t = terminals.create({ cwd, cols: opts?.cols, rows: opts?.rows, auto: !opts?.cwd, shell: opts?.shell ?? store.layout().defaultShell, ws: spaces.active });
    send('recent:changed', store.addRecent({ type: 'terminal', target: t.cwd, label: t.cwd }));
    return t;
  });
  on('term:write', (id, data) => terminals.write(Number(id), data));
  on('term:active', (id) => { terminals.activeId = Number.isInteger(id) ? id : null; });
  on('term:resize', (id, cols, rows) => terminals.resize(Number(id), cols, rows));
  // Closing a run's terminal before it ends is its Cancel.
  handle('term:kill', (id) => {
    runEnded(runs.cancel(Number(id), terminals.read(Number(id))?.raw ?? undefined));
    terminals.kill(Number(id));
  });

  // The Agents tab: the renderer names an identity or a session; the Core decides (agents.js).
  const agents = createAgents({ terminals, send, workspace: () => ({ id: spaces.active, folder: current().folder }) });
  handle('agents:info', () => agents.info());
  handle('agents:start', (identity) => agents.start(identity));
  handle('agents:open', (session) => agents.open(session));
  handle('agents:stop', (session) => agents.stop(session));
  handle('agents:lifecycle', (identity, action) => agents.lifecycle(identity, action));
  handle('agents:stopAll', () => stopAllSessions());
  handle('agents:plan', (draft) => agents.plan(draft));
  handle('agents:create', (input) => agents.create(input));
  // New agent's folder: Windows' own dialog; only the folder picked comes back, and create checks it again.
  handle('agents:pickFolder', async () => {
    const r = await dialog.showOpenDialog(/** @type {any} */ (win), { title: 'Choose the folder this agent may read and change', properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  });
  handle('logs:query', (filter) => agents.logs(filter));
  handle('logs:explain', (req) => agents.explain(req));
  handle('integrations:info', () => integrations.info());
  handle('integrations:install', async (name) => {
    // A server that will run as you is confirmed on its own, Cancel first (HOU-SEC-004).
    const warn = unconfinedInstallWarning(await integrations.get(name));
    const buttons = ['Cancel', 'Run it outside a container'];
    // A smoke run records it and answers Run, instead of drawing a box nothing could click.
    const answer = !warn ? 1 : process.env.ACC_SMOKE_DIR ? (smokeDialogs.push(warn.message), 1)
      : (await dialog.showMessageBox(/** @type {any} */ (win), { type: 'warning', ...warn, buttons, defaultId: 0, cancelId: 0, noLink: true })).response;
    if (answer !== 1) return false;
    return integrations.install(name);
  });
  handle('integrations:pin', (name, hash) => integrations.pin(name, hash));
  handle('integrations:disable', (name) => integrations.disable(name));
  handle('integrations:remove', (name) => integrations.remove(name));
  handle('integrations:deleteSecret', (name) => integrations.deleteSecret(name));
  handle('integrations:pauseGrant', (id) => integrations.pauseGrant(id));
  handle('integrations:resumeGrant', (id) => integrations.resumeGrant(id));
  handle('integrations:revokeGrant', (id) => integrations.revokeGrant(id));
  handle('integrations:reviewMemory', (id, decision) => integrations.reviewMemory(id, decision));
  // The Core's approval inbox: what's waiting, and the operator's answer (approvals.js).
  const approvals = watchApprovals(send, undefined, (a) => nudge(`${a.identity} wants to ${describeAsk(a)} (denied in ${Math.round((Date.parse(a.expiresAt) - Date.now()) / 60_000) || 1} min)`));
  handle('approvals:list', () => approvals.list());
  handle('approvals:decide', (id, answer) => approvals.decide(id, answer));

  handle('mcp:answer', (id, answer) => confirmations.settle(Number(id), answer === true));

  // A native menu, so it draws over the browser view instead of under it.
  handle('menu:popup', (items) => new Promise((resolve) => {
    const template = menuItems(items).map((i) => (i === '-'
      ? { type: /** @type {const} */ ('separator') }
      : { label: i.label, click: () => resolve(i.id) }));
    // ponytail: on Windows the close callback can fire before the click, so give the
    // click a moment to win; a picked item always resolves first if it fires at all.
    showMenu(template, () => setTimeout(() => resolve(null), 100));
  }));

  handle('recent:list', () => store.recent());
  // A download enters Recent only from downloads.js, since Show in folder trusts that entry.
  handle('recent:add', (item) => { if (item?.type === 'download') throw new Error('Only a download adds a download.'); return store.addRecent(item); });
  handle('recent:clear', () => { const list = store.clearRecent(); send('recent:changed', list); return list; });
  handle('downloads:show', (file) => showDownload(file));

  handle('ext:list', () => listExtensions(browseSession));

  win.on('close', (e) => {
    snapshot();
    persistSpaces();
    // Hidden, not closed: terminals, dev servers and the MCP server keep running.
    if (!quitting && tray && store.layout().closeToTray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    terminals.killAll();
    devs.stopAll();
    win = null;
    shellView = null;
  });

  // Extensions before the shell loads, so <browser-action-list> finds them on first paint.
  try {
    await setupExtensions({ browseSession, shellSession: shellView.webContents.session, window: win, tabs });
  } catch (err) {
    console.error('[extensions] setup failed; browsing still works without them:', err);
  }

  /** @type {import('@ghostery/adblocker-electron').ElectronBlocker | null} */
  let blocker = null;
  const window = win;
  /** @returns {Electron.MenuItemConstructorOptions} */
  const adBlockItem = () => ({
    label: blocker ? 'Block ads and trackers' : 'Block ads and trackers (loading lists…)',
    type: 'checkbox',
    checked: store.layout().adBlock,
    enabled: blocker !== null,
    click: (/** @type {Electron.MenuItem} */ mi) => {
      store.saveLayout({ adBlock: mi.checked });
      if (mi.checked) blocker?.enableBlockingInSession(browseSession);
      else blocker?.disableBlockingInSession(browseSession);
    },
  });
  // A tick later: during 'extension-unloaded' the extension is still in the list.
  const rebuild = () => setImmediate(() => buildMenu([adBlockItem(), { type: 'separator' }, ...extensionsMenu(browseSession, tabs, window)]));
  rebuild();
  // Installs from the Web Store and removals change the list.
  browseSession.extensions.on('extension-loaded', rebuild);
  browseSession.extensions.on('extension-unloaded', rebuild);
  // In the background: a first run downloads the lists, and browsing shouldn't wait for that.
  loadBlocker().then((b) => {
    blocker = b;
    if (store.layout().adBlock) b.enableBlockingInSession(browseSession);
    rebuild();
  }, (err) => console.error('[adblock] filter lists failed to load; browsing without blocking:', err));

  // The Settings pane (src/renderer/prefs.js): the app's preferences, each change checked by
  // prefChange() and applied here; the agent and security controls come back read-only.
  const prefs = async () => {
    const l = store.layout();
    const raw = store.rawSettings();
    const s = store.settings();
    return {
      closeToTray: l.closeToTray, adBlock: l.adBlock, theme: l.theme, startTab: l.startTab, startTerminal: l.startTerminal, tabLabels: l.tabLabels, menuBar: l.menuBar, dotsFirst: l.dotsFirst, browserBookmarks: l.browserBookmarks, homeSections: l.homeSections,
      termRightClick: l.termRightClick, termCopyOnSelect: l.termCopyOnSelect, termConfirmPaste: l.termConfirmPaste, termFontSize: l.termFontSize, termCursor: l.termCursor, termCursorBlink: l.termCursorBlink, termScrollback: l.termScrollback,
      defaultShell: terminals.list().some((t) => t.id === l.defaultShell) ? l.defaultShell : terminals.list()[0]?.id ?? '',
      shells: terminals.list(),
      terminalFolder: l.terminalFolder, terminalFolders: await sidebarFolders(), home: os.homedir(),
      hubImportable: await hub.importable(),
      quickLinks: Array.isArray(raw.quickLinks) ? s.quickLinks : [],
      quickLinksShown: s.quickLinks,
      newsSources: s.newsSources,
      feedIndex: s.feedIndex ?? '',
      readOnly: controls(await settingsData()).filter((c) => !PANE_ROWS.has(c.label)),
    };
  };
  handle('prefs:get', prefs);
  handle('prefs:set', async (key, value) => {
    const c = prefChange(String(key), value, { shells: terminals.list().map((t) => t.id) });
    if (c.file === 'settings') store.saveSetting(c.key, c.value);
    else if (c.key === 'closeToTray') setCloseToTray(Boolean(c.value));
    else store.saveLayout({ [c.key]: c.value });
    if (c.key === 'theme') nativeTheme.themeSource = store.layout().theme;
    if (c.key === 'menuBar') applyMenuBar(store.layout().menuBar);
    if (c.key === 'adBlock') {
      if (c.value) blocker?.enableBlockingInSession(browseSession);
      else blocker?.disableBlockingInSession(browseSession);
      rebuild();
    }
    return prefs();
  });
  // Project Hub's own settings (its folders and scan depth), changed from here only, by the
  // built-in engine; src/shared/hubsettings.js checks each request first, and the scanner checks it again.
  handle('prefs:hub', () => hub.settings());
  handle('prefs:hub-folder', (input) => hub.folder(input));
  handle('prefs:hub-depth', (input) => hub.scanDepth(input));
  // The one-time import of a separate Hub's config (ADR-005): the renderer only clicks; main
  // opens the file dialog, and nothing the renderer sends names a file.
  handle('prefs:hub-import', () => importHub(async () => {
    const r = await dialog.showOpenDialog(/** @type {any} */ (win), { title: "Import Project Hub's config", properties: ['openFile'], filters: [{ name: 'Project Hub config', extensions: ['json'] }] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  }));
  // An imported Project Hub is started at launch (src/main/hub.js), so the pane offers a restart.
  handle('prefs:restart', () => { app.relaunch(); app.quit(); });

  // Loaded only for a smoke run, so the 1,500-line harness isn't parsed on every launch (HOU-ARCH-002).
  if (process.env.ACC_SMOKE_DIR) (await import('./smoke.js')).smoke(process.env.ACC_SMOKE_DIR, shellView.webContents, tabs, terminals, browseSession, saveDiagnostics);
  // Not waiting for the MCP server: the first terminal does, briefly, so it still gets the address (HOU-PERF-001).
  mark('loadURL');
  shellView.webContents.once('dom-ready', () => mark('domReady'));
  await shellView.webContents.loadURL('acc://shell/index.html');
}

app.on('second-instance', (_e, argv) => { if (argv.includes('--quit')) app.quit(); else showWindow(); });
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', (e) => {
  // Every terminal was killed as the window closed (win 'closed'). Exiting while node-pty
  // still has their ConPTY output threads running throws in conpty.node during teardown
  // (0xC0000409 or 0xE06D7363), so hold the quit until they've stopped, then quit again.
  const ms = ptyDrainMs();
  if (ms > 0) { e.preventDefault(); setTimeout(() => app.quit(), ms); }
});

mark('modules');
logCrashes();
app.whenReady().then(() => {
  mark('whenReady');
  // The MCP server's token goes in this folder (mcp.json), and its settings say what terminals run.
  // It inherits %APPDATA%'s access, which can name other local accounts (a CodexSandboxUsers
  // group on the dev machine), so it becomes the operator's alone, as the Core's folder is.
  try {
    if (secureDirOnce(app.getPath('userData'))) appendLog('app.log', `${new Date().toISOString()} acl restricted the app folder to the operator and SYSTEM\n`);
    for (const w of renamedWarnings) appendLog('app.log', `${new Date().toISOString()} env ${w}\n`);
  } catch (err) { logError('acl', err); }
  nativeTheme.themeSource = store.layout().theme;
  serveShell();
  buildMenu();
  createTray().catch((err) => logError('tray', err));
  return createWindow();
}).catch((err) => {
  logError('startup', err);
  app.exit(1);
});

app.on('window-all-closed', () => app.quit());

// node-pty's ConPTY output reader runs on a worker thread that outlives its session, so
// the process reaches 'quit' and then never exits. Every window is closed and every
// terminal killed by this point (win 'closed'), and will-quit waited for their threads, so exit explicitly.
app.on('quit', () => {
  tray?.destroy();
  mcp?.close();
  cron.close();
  stopEvents?.();
  builtIn().stop();
  // process.exitCode: the smoke run's verdict; 0 otherwise.
  setImmediate(() => app.exit(Number(process.exitCode ?? 0)));
});
