// Preload for the shell UI only. Exposes a fixed set of calls on window.acc; browser
// tabs get no preload from this app but the extension-API and ad-block ones, so pages on the web never see any of this.

const { contextBridge, ipcRenderer } = require('electron');
const { injectBrowserAction } = require('electron-chrome-extensions/browser-action');

if (location.protocol === 'acc:' && location.host === 'shell') {
  injectBrowserAction();
}

/** @param {string} channel */
const invoke = (channel) => (/** @type {unknown[]} */ ...args) => ipcRenderer.invoke(channel, ...args);

/** @param {string} channel */
const listen = (channel) => (/** @type {(...args: any[]) => void} */ fn) => {
  /** @param {unknown} _e @param {unknown[]} args */
  const handler = (_e, ...args) => fn(...args);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('acc', {
  info: invoke('app:info'),
  // A screen reader started or stopped: true or false.
  onScreenReader: listen('a11y:changed'),
  shells: invoke('app:shells'),
  saveLayout: invoke('layout:save'),
  // The Settings pane: main checks every change (src/shared/prefs.js) before it's saved.
  prefs: {
    get: invoke('prefs:get'), set: invoke('prefs:set'), restart: invoke('prefs:restart'),
    // Project Hub's folders and scan depth (src/shared/hubsettings.js checks them), and the one-time
    // import of a separate Hub's config, whose file main asks for in Windows' own dialog.
    hub: invoke('prefs:hub'), hubFolder: invoke('prefs:hub-folder'), hubDepth: invoke('prefs:hub-depth'), hubImport: invoke('prefs:hub-import'),
  },

  bookmarks: {
    get: invoke('bookmarks:get'),
    do: invoke('bookmarks:do'),
  },

  hub: {
    health: invoke('hub:health'),
    scan: invoke('hub:scan'),
    webmarks: invoke('hub:webmarks'),
    open: invoke('hub:open'),
    onChanged: listen('hub:changed'),
  },

  news: {
    list: invoke('news:list'),
  },

  /** The Feed (H6): the local index's categories and items, bookmarks, and adding an item's MCP server as discovered. */
  feed: {
    list: invoke('feed:list'),
    bookmark: invoke('feed:bookmark'),
    discover: invoke('feed:discover'),
  },

  /** Home's runs since 6 pm yesterday, advisories and feed highlights (read-only). */
  home: {
    info: invoke('home:info'),
  },

  tabs: {
    create: invoke('tabs:create'),
    activate: invoke('tabs:activate'),
    close: invoke('tabs:close'),
    navigate: invoke('tabs:navigate'),
    command: invoke('tabs:command'),
    mute: invoke('tabs:mute'),
    pin: invoke('tabs:pin'),
    order: invoke('tabs:order'),
    find: invoke('tabs:find'),
    stopFind: invoke('tabs:stopFind'),
    onFound: listen('tab:found'),
    openExternal: invoke('tabs:openExternal'),
    restore: invoke('tabs:restore'),
    /** @param {{ x: number, y: number, width: number, height: number }} rect */
    setBounds: (rect) => ipcRenderer.send('tabs:bounds', rect),
    /** @param {boolean} hidden */
    setHidden: (hidden) => ipcRenderer.send('tabs:hidden', hidden),
    onCreated: listen('tab:created'),
    onUpdate: listen('tab:update'),
    onActivated: listen('tab:activated'),
    onClosed: listen('tab:closed'),
  },

  term: {
    create: invoke('term:create'),
    kill: invoke('term:kill'),
    /** The running terminals with their recent output, for the remote window to attach. */
    list: invoke('term:list'),
    /** Share a terminal with MCP clients, or stop; resolves to whether it's shared. @param {number} id @param {boolean} on */
    share: invoke('term:share'),
    /** @param {number} id @param {string} data */
    write: (id, data) => ipcRenderer.send('term:write', id, data),
    /** @param {number | null} id the session the panel shows, for terminal_read's default */
    setActive: (id) => ipcRenderer.send('term:active', id),
    /** @param {number} id @param {number} cols @param {number} rows */
    resize: (id, cols, rows) => ipcRenderer.send('term:resize', id, cols, rows),
    onData: listen('term:data'),
    onExit: listen('term:exit'),
    /** A session main opened itself: a terminal_run run, after the user clicked Run. */
    onOpened: listen('term:opened'),
  },

  /** Downloads and saved pages: their progress, and Show in folder for one in Recent. */
  downloads: {
    show: invoke('downloads:show'),
    onEvent: listen('downloads:event'),
  },

  recent: {
    list: invoke('recent:list'),
    add: invoke('recent:add'),
    clear: invoke('recent:clear'),
    onChanged: listen('recent:changed'),
  },

  mcp: {
    answer: invoke('mcp:answer'),
    onConfirm: listen('mcp:confirm'),
    onCancel: listen('mcp:cancel'),
    log: invoke('mcp:log'),
    onLogged: listen('mcp:logged'),
  },

  /** terminal_run and cron_run asks, from the confirm bar to their end. */
  activity: {
    list: invoke('activity:list'),
    onChanged: listen('activity:changed'),
  },

  /** terminal_run's run history, newest first, searched by the text given. */
  runs: {
    list: invoke('runs:list'),
    onChanged: listen('runs:changed'),
  },

  chat: {
    info: invoke('chat:info'),
    attach: invoke('chat:attach'),
    send: invoke('chat:send'),
    list: invoke('chat:list'),
    new: invoke('chat:new'),
    open: invoke('chat:open'),
    rename: invoke('chat:rename'),
    delete: invoke('chat:delete'),
    stop: invoke('chat:stop'),
    onEvent: listen('chat:event'),
  },

  profile: {
    info: invoke('profile:info'),
    switch: invoke('profile:switch'),
    create: invoke('profile:create'),
  },
  workspace: {
    info: invoke('workspace:info'),
    switch: invoke('workspace:switch'),
    add: invoke('workspace:add'),
    /** Windows' folder dialog for Add a workspace: the picked folder, or null. */
    pick: invoke('workspace:pick'),
    remove: invoke('workspace:remove'),
    onChanged: listen('workspace:changed'),
  },

  cronsole: {
    info: invoke('cronsole:info'),
    tasks: invoke('cronsole:tasks'),
    history: invoke('cronsole:history'),
    grant: invoke('cronsole:grant'),
  },

  /** Identities and contained sessions from the harness's Core. */
  agents: {
    info: invoke('agents:info'),
    start: invoke('agents:start'),
    open: invoke('agents:open'),
    stop: invoke('agents:stop'),
    lifecycle: invoke('agents:lifecycle'),
    stopAll: invoke('agents:stopAll'),
    /** New agent (HOU-UX-001): what it would make, make it, and Windows' folder dialog. */
    plan: invoke('agents:plan'),
    create: invoke('agents:create'),
    pickFolder: invoke('agents:pickFolder'),
    onChanged: listen('agents:changed'),
    /** Stop All's result, whichever of the button, hotkey or tray pressed it. */
    onStopped: listen('agents:stopped'),
  },

  /** The Core's audit log, filtered by identity, session and decision. */
  logs: { query: invoke('logs:query'), explain: invoke('logs:explain') },

  /** The Core's MCP servers, secret names, standing grants and backends; install, pin, disable and remove a server by name, delete a secret by name, pause, resume and revoke a standing grant by id, approve or reject a memory item. */
  integrations: {
    info: invoke('integrations:info'),
    install: invoke('integrations:install'),
    pin: invoke('integrations:pin'),
    disable: invoke('integrations:disable'),
    remove: invoke('integrations:remove'),
    deleteSecret: invoke('integrations:deleteSecret'),
    pauseGrant: invoke('integrations:pauseGrant'),
    resumeGrant: invoke('integrations:resumeGrant'),
    revokeGrant: invoke('integrations:revokeGrant'),
    reviewMemory: invoke('integrations:reviewMemory'),
  },

  /** The Core's approval inbox: cards waiting for the operator, and their answers. */
  approvals: {
    list: invoke('approvals:list'),
    decide: invoke('approvals:decide'),
    onChanged: listen('approvals:changed'),
  },

  /** The remote window (ADR-007): its settings, pairing a device, the devices. Answered for the PC's window only. */
  remote: {
    info: invoke('remote:info'),
    configure: invoke('remote:configure'),
    pair: invoke('remote:pair'),
    revoke: invoke('remote:revoke'),
    signOutAll: invoke('remote:signOutAll'),
    devices: invoke('remote:devices'),
    turnOff: invoke('remote:turnOff'),
    onChanged: listen('remote:changed'),
  },

  connections: { check: invoke('connections:check') },

  git: { status: invoke('git:status') },

  dev: {
    info: invoke('dev:info'),
    start: invoke('dev:start'),
    stop: invoke('dev:stop'),
    restart: invoke('dev:restart'),
    onChanged: listen('dev:changed'),
  },

  /** @type {(items: ({ id: string, label: string } | '-')[]) => Promise<string | null>} */
  menu: invoke('menu:popup'),

  extensions: { list: invoke('ext:list') },
  onShortcut: listen('shortcut'),
});
