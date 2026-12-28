// Houston: main process. One BaseWindow holding the shell UI (sidebar, tab
// strip, terminal panel) as a WebContentsView, with a WebContentsView per browser tab
// stacked over the shell's content area.

import { app, BaseWindow, Menu, Notification, Tray, WebContentsView, dialog, ipcMain, nativeTheme, net, protocol, safeStorage, session, shell } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appendLog, logCrashes, logError } from './applog.js';
import { mark } from './startup.js';
import { hub, importHub, stopBuiltIn, subscribeHubEvents } from './hub.js';
import { createConversations } from './conversations.js';
import { cronsole } from './cronsole.js';
import { mcpLog, startMcp } from './mcp.js';
import { store } from './store.js';
import { activeProfile, setNextProfile } from './profile.js';
import { browsePartition } from '../shared/profiles.js';
import { Tabs } from './tabs.js';
import { setupDownloads, showDownload } from './downloads.js';
import { Terminals, ptyDrainMs } from './terminal.js';
import { extensionsMenu, listExtensions, setupExtensions } from './extensions.js';
import { loadBlocker } from './adblock.js';
import { createBlocking } from './blocking.js';
import { smokeDialogs, smokeMenu } from './smokemenus.js';
import { serveDocs, invalidateDocsIndex } from './docs.js';
import { diffPage as gitDiff, status as gitStatus } from './git.js';
import { DevServers } from './devservers.js';
import { chromeUserAgent } from '../shared/session.js';
import { createWorkspaces } from './workspace.js';
import { createRunTracker } from './runs.js';
import { allTools } from '../shared/tools.js';
import { conptyInfo } from '../shared/shells.js';
import { Activity, activityRows } from '../shared/activity.js';
import { visitItem } from '../shared/recent.js';
import { bookmarkOp, bookmarks } from './bookmarks.js';
import { menuTemplate } from './appmenu.js';
import { createMcpSources } from './mcp-sources.js';
import { registerCoreIpc } from './ipc/core.js';
import { registerProfileIpc } from './ipc/profiles.js';
import { registerContentIpc } from './ipc/content.js';
import { registerToolIpc } from './ipc/tools.js';
import { registerAppIpc } from './ipc/app.js';
import { registerTabIpc } from './ipc/tabs.js';
import { createHealth } from './health.js';
import { createPrefs } from './prefs.js';
import { hardenSession } from './sessions.js';
import { appPages, createSettings } from './apppages.js';
import { createShellView } from './shellview.js';
import { createAppMcp } from './appmcp.js';
import { registerChatIpc } from './ipc/chat.js';
import { SMOKE_SWITCHES, dataFolders, pairWithCore, secureAppFolder } from './bootstrap.js';
import { core } from './core.js';
import { coreSettings, createAgents, identitiesPage, integrations, sessionPage, transcriptPage } from './agents.js';
import { feed, homeInfo } from './feed.js';
import { watchApprovals } from './approvals.js';
import { createStopAll } from './stopall.js';
import { createWindowControls } from './windowctl.js';
import { createRemote } from './remote.js';
import { fromShell, guardedIpc, shellFile, shellRoutes } from './shellguard.js';
import { CONTROL_SESSION, describeAsk } from '../shared/approvals.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
/** The app's icon: the window's, the tray's, and (through electron-builder) the installed Houston.exe's. */
const ICON = path.join(ROOT, 'build', 'icon.ico');

// acc://shell/... serves the shell UI from these folders only (shellguard.js).
const SERVE = shellRoutes(ROOT);

protocol.registerSchemesAsPrivileged([
  { scheme: 'acc', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// The data folder and a smoke run's switches (bootstrap.js): before the single-instance lock, which is
// per profile, so a smoke run works beside the real app.
const folders = dataFolders(process.env, app.getPath('appData'));
app.setPath('userData', folders.userData);
if (folders.downloads) app.setPath('downloads', folders.downloads);
if (process.env.ACC_SMOKE_DIR) for (const s of SMOKE_SWITCHES) app.commandLine.appendSwitch(s);

// The active profile's browser storage (H5): another profile's cookies and sign-ins are never loaded.
// After the userData folder is final: profile.json is read from it.
const BROWSE_PARTITION = browsePartition(activeProfile());
/** Tabs an MCP client opens (HOU-SEC-001): in memory only, so it never holds the user's cookies and forgets its own at quit. */
const AGENT_PARTITION = 'houston-agent-tabs';

// Before any renderer or service worker starts: they read navigator.userAgent from this.
app.userAgentFallback = chromeUserAgent(app.userAgentFallback);

/** A native context menu, or in a smoke run the record of one (smokemenus.js). @param {Electron.MenuItemConstructorOptions[]} template @param {() => void} [closed] */
const showMenu = (template, closed) => (process.env.ACC_SMOKE_DIR ? smokeMenu(template, closed) : Menu.buildFromTemplate(template).popup({ callback: closed }));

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
const cron = cronsole();
/** @type {(() => void) | null} */
let stopEvents = null;
/** Writes the diagnostics bundle and returns its path; set once the window is up. @type {(() => Promise<string>) | null} */
let saveDiagnostics = null;
/** The remote window (remote.js, ADR-007); made once the window's handlers are registered. @type {ReturnType<typeof createRemote> | null} */
let remote = null;

// Show, nudge, close to tray, the menu bar and the tray (windowctl.js).
const { showWindow, nudge, setCloseToTray, applyMenuBar, createTray, hidesOnClose, beginQuit, destroyTray } = createWindowControls({
  win: () => win, store, stopAll: () => stopAllSessions(), quit: () => app.quit(), remoteOff: () => remote?.turnOff(),
  buildMenu: (t) => Menu.buildFromTemplate(t),
  appMenuItem: (id) => Menu.getApplicationMenu()?.getMenuItemById(id),
  notification: (o) => (Notification.isSupported() ? new Notification(o) : null),
  tray: async () => new Tray(ICON),
});

// Stop All (stopall.js): the hotkey, the tray and the toolbar button. With the window hidden, a notification says what it did.
const stopAllSessions = createStopAll({
  core, send, log: (line) => appendLog('app.log', line),
  hidden: () => !win || win.isDestroyed() || !win.isVisible() || win.isMinimized(),
  notify: (body) => { if (Notification.isSupported()) new Notification({ title: 'Houston', body }).show(); },
});

/** @param {string} channel @param {...unknown} args */
function send(channel, ...args) {
  if (channel === 'term:data') mark('termData');
  if (shellView && !shellView.webContents.isDestroyed()) shellView.webContents.send(channel, ...args);
  remote?.broadcast(channel, args);
}

function serveShell() {
  protocol.handle('acc', (req) => {
    const file = shellFile(req.url, SERVE);
    return file ? net.fetch(pathToFileURL(file).toString()) : new Response('not found', { status: 404 });
  });
}

// IPC from the shell's own main frame only (shellguard.js): anyone else's invoke is refused, their send dropped.
const ipc = guardedIpc(ipcMain, (e) => fromShell(e, shellView));
// Each handler by channel too: the remote window (remote.js) calls the same ones, for the channels its classes allow.
/** @type {Map<string, (...args: any[]) => unknown>} */
const handlers = new Map();
/** @param {string} channel @param {(...args: any[]) => unknown} fn */
const handle = (channel, fn) => { handlers.set(channel, fn); ipc.handle(channel, fn); };
/** @param {string} channel @param {(...args: any[]) => void} fn */
const on = (channel, fn) => { handlers.set(channel, fn); ipc.on(channel, fn); };

/** @param {Electron.MenuItemConstructorOptions[]} [extensions] the Extensions submenu, once they're set up */
function buildMenu(extensions) {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({
    shortcut: (action) => send('shortcut', action), closeToTray: store.layout().closeToTray, setCloseToTray, stopAll: () => stopAllSessions(),
    saveDiagnostics: () => saveDiagnostics?.().then((file) => shell.showItemInFolder(file), (err) => logError('diagnostics', err)),
    shellDevTools: () => shellView?.webContents.toggleDevTools(), extensions,
  })));
}

async function createWindow() {
  const layout = store.layout();
  win = new BaseWindow({ width: 1500, height: 950, minWidth: 800, minHeight: 480, title: 'Houston', icon: ICON, autoHideMenuBar: layout.menuBar === 'alt', backgroundColor: '#0b0d10' });

  // The menu bar first, so the shell's first fit sees the content size it leaves.
  applyMenuBar(layout.menuBar);
  // The shell UI (shellview.js): isolated, fitted to the window, never navigating away; links go to tabs.
  shellView = createShellView({ View: WebContentsView, win, root: ROOT, openTab: (url) => tabs.create(url), showMenu });

  const browseSession = session.fromPartition(BROWSE_PARTITION);
  // An MCP client's tabs: the same page rules, none of the browse session's cookies, extensions or app pages.
  const agentSession = session.fromPartition(AGENT_PARTITION);
  // Untrusted pages in both (sessions.js): deny-by-default permissions, and no file: request that names a host.
  for (const ses of [browseSession, agentSession]) hardenSession(ses, (req) => net.fetch(req, { bypassCustomProtocolHandlers: true }));
  const devs = new DevServers(send);
  // The app's own pages (apppages.js); the tracker, Settings and Health are made below, so they're read when a page renders.
  serveDocs(browseSession, appPages({
    cron, devs, hub, gitDiff, transcriptPage, sessionPage, identitiesPage,
    tracker: { page: (url) => tracker.page(url) }, health: () => health, folder: () => current().folder, settingsPage: () => settings.page(),
  }));
  // Hub rescans on its own; reload the tree and drop the doc index when it says so.
  stopEvents = subscribeHubEvents(() => {
    invalidateDocsIndex();
    send('hub:changed');
  });
  setupDownloads({ session: browseSession, send });
  setupDownloads({ session: agentSession, send });
  const tabs = new Tabs({
    window: win,
    session: browseSession,
    agentSession,
    send,
    onVisit: (url, title) => { const item = visitItem(url, title); if (item) send('recent:changed', store.addRecent(item)); },
  });
  const terminals = new Terminals(send);
  // The MCP panel's agent work: every ask from the confirm bar to its end.
  const activity = new Activity();
  const workChanged = () => send('activity:changed', activityRows(activity.list));
  const tracker = createRunTracker({
    store, terminals, activity, workChanged, send, logError,
    gitFiles: (dir) => gitStatus(dir).then((st) => (st.repo ? st.files : null), () => null),
  });
  // The acc://settings/ page's data (apppages.js).
  const settings = createSettings({
    store, coreSettings, profileInfo: () => profileInfo(), chat: () => conversation.info(), cronsole: () => cron.info(), mcpUrl: () => mcp?.url ?? '',
    remote: () => { const r = remote?.info(); return r && { enabled: r.config.enabled, host: r.config.host, devices: r.devices.length }; },
    workspace: () => {
      const ws = current();
      return { count: workspaces.count, name: ws.name, folder: ws.folder ?? '', tabs: tabs.list().length, terminals: terminals.listSessions().filter((t) => t.ws === workspaces.active).length };
    },
  });

  const workspaces = createWorkspaces({
    store, tabs, terminals, send,
    chatBusy: () => conversation.busy,
    onSwitched: () => chats.switched(),
    persist: !process.env.ACC_SMOKE_DIR,
  });
  const current = () => workspaces.current();
  /**
   * A box with Cancel first; true for `yes`. A smoke run records the message and answers yes, instead of drawing a box nothing could click.
   * @param {{ message: string, detail?: string, type?: 'question' | 'warning' }} warn @param {string} yes
   */
  const confirmBox = async (warn, yes) => (process.env.ACC_SMOKE_DIR ? (smokeDialogs.push(warn.message), true)
    : (await dialog.showMessageBox(/** @type {any} */ (win), { type: 'warning', ...warn, buttons: ['Cancel', yes], defaultId: 0, cancelId: 0, noLink: true })).response === 1);
  /** Windows' own folder dialog; only the folder picked comes back. @param {string} title @param {string} [defaultPath] */
  const pickFolder = async (title, defaultPath) => {
    const r = await dialog.showOpenDialog(/** @type {any} */ (win), { title, defaultPath, properties: ['openDirectory'] });
    return r.canceled ? null : r.filePaths[0] ?? null;
  };
  // Profiles and workspaces (ipc/profiles.js); profileInfo feeds Settings too.
  const { profileInfo } = registerProfileIpc({
    handle, core, workspaces, activeProfile, pickFolder, confirm: confirmBox,
    startFolder: async () => (await sidebarFolders())[0]?.dir,
    open: () => ({ terminals: terminals.sessions.size, devServers: [...devs.servers.values()].filter((d) => d.child).length }),
    relaunchInto: (id) => { setNextProfile(id); app.relaunch(); app.quit(); },
  });

  /** @param {string} id @param {'code' | 'reveal' | 'default'} how @param {string} label */
  const openInHub = async (id, how, label) => {
    await hub.open(id, how);
    send('recent:changed', store.addRecent({ type: 'file', target: id, label }));
  };

  // The MCP server starts once there are tabs for its tools to look at; each risky tool asks on the bar first.
  const { sources, confirmations } = createMcpSources({
    send, nudge, activity, workChanged, tabs, terminals, hub, cron, tracker, store, bookmarks, openInHub,
    folder: () => current().folder, workspace: () => workspaces.active,
  });
  // The window's own MCP server (appmcp.js): its address to every terminal, and offered to the Core's gateway.
  const callLog = mcpLog(send);
  const { ready: mcpReady, offer: offerMcp } = createAppMcp({
    start: () => startMcp(allTools(sources), (e) => callLog.add(e)), core, terminals, logError, onReady: (m) => { mcp = m; },
  });

  // The chat panel and each workspace's conversations (conversations.js).
  // The tray's + page and + terminal: the user's click is the consent, so those two tools run over
  // sources that read the showing tab and terminal without asking (never a contained session).
  const attachTools = allTools({ ...sources, readTab: (id) => tabs.text(id), listTerminals: () => terminals.listSessions().map((t) => ({ ...t, shared: !t.agent })) });
  const chats = createConversations({
    store, workspace: () => workspaces.active, mcp: () => mcp, send,
    attachRead: async (name) => /** @type {import('../shared/mcp.js').Tool} */ (attachTools.get(name)).run({}),
  });
  const { conversation } = chats;
  // The chat panel, the MCP panel's log and work, the runs and the confirm bar's answer (ipc/chat.js).
  registerChatIpc({ handle, chats, callLog, activity: () => activityRows(activity.list), runs: (q) => tracker.rows(q), confirmations });

  // Cronsole, Git and Dev (ipc/tools.js): always the active workspace's folder.
  registerToolIpc({ handle, cron, core, gitStatus, devs, folder: () => current().folder });

  // The Connections view, the Health page and the diagnostics bundle (health.js).
  const health = createHealth({
    core, hub, cron, terminals, conversation, mcp: () => mcp, offerMcp, activeProfile,
    root: ROOT, version: app.getVersion(), userData: app.getPath('userData'),
  });
  handle('connections:check', (id) => health.connectionRows(id));
  saveDiagnostics = health.saveDiagnostics;

  // The Files tree, bookmarks, News, Feed, Home, Recent and downloads (ipc/content.js).
  const { sidebarFolders } = registerContentIpc({ handle, hub, store, feed, homeInfo, bookmarks, bookmarkOp, openInHub, showDownload, send, mark });

  // The tabs and terminals (ipc/tabs.js).
  registerTabIpc({
    handle, on, tabs, terminals, tracker, store, workspaces, send, sidebarFolders,
    focusShell: () => shellView?.webContents.focus(), openExternal: (u) => shell.openExternal(u),
    ready: Promise.all([terminals.ready, mcpReady]), restoreTabs: !process.env.ACC_SMOKE_DIR,
  });

  // The Agents tab: the renderer names an identity or a session; the Core decides (agents.js).
  const agents = createAgents({ terminals, send, workspace: () => ({ id: workspaces.active, folder: current().folder }) });
  // The Core's approval inbox: what's waiting, and the operator's answer (approvals.js).
  const approvals = watchApprovals(send, undefined, (a) => nudge(`${a.session_id === CONTROL_SESSION ? 'A program running as you' : a.identity} wants to ${describeAsk(a)} (denied in ${Math.round((Date.parse(a.expiresAt) - Date.now()) / 60_000) || 1} min)`));
  // Agents, Logs, Integrations and approvals (ipc/core.js).
  registerCoreIpc({ handle, agents, integrations, approvals, stopAll: () => stopAllSessions(), pickFolder, confirm: confirmBox });


  win.on('close', (e) => {
    workspaces.saveNow();
    // Hidden, not closed: terminals, dev servers and the MCP server keep running.
    if (hidesOnClose()) {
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

  // Ad blocking and the Extensions menu (blocking.js); installs from the Web Store and removals change the list.
  const window = win;
  const blocking = createBlocking({ session: browseSession, store, load: loadBlocker, buildMenu, extensionItems: () => extensionsMenu(browseSession, tabs, window) });
  browseSession.extensions.on('extension-loaded', blocking.rebuild);
  browseSession.extensions.on('extension-unloaded', blocking.rebuild);

  // The Settings pane (prefs.js): each change checked there and written; what the window does about it, here.
  const prefs = createPrefs({
    store, terminals, hub, sidebarFolders, settingsData: settings.data,
    applied: (c) => {
      if (c.key === 'closeToTray') setCloseToTray(Boolean(c.value));
      if (c.key === 'theme') nativeTheme.themeSource = store.layout().theme;
      if (c.key === 'menuBar') applyMenuBar(store.layout().menuBar);
      if (c.key === 'adBlock') blocking.apply(Boolean(c.value));
    },
  });
  // App info, the layout save, the pop-up menu, extensions, Settings and Hub's settings (ipc/app.js).
  registerAppIpc({
    handle, terminals, store, prefs, hub, importHub, showMenu, mark,
    extensions: () => listExtensions(browseSession),
    relaunch: () => { app.relaunch(); app.quit(); },
    pickHubConfig: async () => {
      const r = await dialog.showOpenDialog(/** @type {any} */ (win), { title: "Import Project Hub's config", properties: ['openFile'], filters: [{ name: 'Project Hub config', extensions: ['json'] }] });
      return r.canceled ? null : r.filePaths[0] ?? null;
    },
    info: () => ({
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
      windowsPty: conptyInfo(process.platform, os.release()),
      // Whether Windows reports an assistive technology (Narrator, NVDA): the terminal's screen-reader mode follows it (HOU-UX-015).
      screenReader: app.accessibilitySupportEnabled,
      layout,
      browsePartition: BROWSE_PARTITION,
    }),
  });
  app.on('accessibility-support-changed', (_e, on) => send('a11y:changed', on));

  // The remote window (remote.js, ADR-007): off until Settings › Remote turns it on; its own
  // settings, pairing and devices answer the PC's window only (class `pc` in src/shared/remote.js).
  const r = createRemote({
    file: path.join(app.getPath('userData'), 'remote.json'),
    routes: [['/remote/', path.join(ROOT, 'src', 'remote')], ...SERVE],
    rendererIndex: path.join(ROOT, 'src', 'renderer', 'index.html'),
    handlers, log: (line) => appendLog('remote.log', line),
    notify: (title, body) => { if (Notification.isSupported()) new Notification({ title, body }).show(); },
    changed: () => send('remote:changed', r.info()),
  });
  remote = r;
  handle('remote:info', () => r.info());
  handle('remote:configure', (input) => r.configure(input));
  handle('remote:pair', () => r.pair());
  handle('remote:revoke', (id) => r.revoke(id));
  handle('remote:signOutAll', () => r.signOutAll());
  // A device may see the devices (never the pairing code or settings) and turn the window off.
  handle('remote:devices', () => r.info().devices);
  // After the answer, so a device that turns it off hears that it worked before its connection closes.
  handle('remote:turnOff', () => { setImmediate(() => { r.turnOff().catch((err) => logError('remote', err)); }); return true; });
  r.start().catch((err) => logError('remote', err));

  // Loaded only for a smoke run, so the 1,500-line harness isn't parsed on every launch (HOU-ARCH-002).
  if (process.env.ACC_SMOKE_DIR) (await import('./smoke.js')).smoke(process.env.ACC_SMOKE_DIR, shellView.webContents, tabs, terminals, browseSession, saveDiagnostics);
  // Not waiting for the MCP server: the first terminal does, briefly, so it still gets the address (HOU-PERF-001).
  mark('loadURL');
  shellView.webContents.once('dom-ready', () => mark('domReady'));
  await shellView.webContents.loadURL('acc://shell/index.html');
}

app.on('second-instance', (_e, argv) => { if (argv.includes('--quit')) app.quit(); else showWindow(); });
app.on('before-quit', beginQuit);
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
  // The app folder the operator's alone, and this window paired with the Core (bootstrap.js).
  secureAppFolder({ userData: app.getPath('userData'), log: (line) => appendLog('app.log', line), logError });
  pairWithCore({ core, userData: app.getPath('userData'), storage: safeStorage, logError });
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
  destroyTray();
  mcp?.close();
  remote?.stop();
  cron.close();
  stopEvents?.();
  stopBuiltIn();
  // process.exitCode: the smoke run's verdict; 0 otherwise.
  setImmediate(() => app.exit(Number(process.exitCode ?? 0)));
});
