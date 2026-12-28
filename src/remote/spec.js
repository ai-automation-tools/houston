// window.acc as the preload (src/preload/shell.cjs) exposes it: each call's kind and IPC channel.
// The remote window builds its window.acc from this; tests/remote.test.js checks it still
// matches the preload, so a new call there fails the test until it is added here.

export const ACC_SPEC = {
  info: 'invoke app:info',
  onScreenReader: 'listen a11y:changed',
  shells: 'invoke app:shells',
  saveLayout: 'invoke layout:save',
  prefs: {
    get: 'invoke prefs:get',
    set: 'invoke prefs:set',
    restart: 'invoke prefs:restart',
    hub: 'invoke prefs:hub',
    hubFolder: 'invoke prefs:hub-folder',
    hubDepth: 'invoke prefs:hub-depth',
    hubImport: 'invoke prefs:hub-import'
  },
  bookmarks: {
    get: 'invoke bookmarks:get',
    do: 'invoke bookmarks:do'
  },
  hub: {
    health: 'invoke hub:health',
    scan: 'invoke hub:scan',
    webmarks: 'invoke hub:webmarks',
    open: 'invoke hub:open',
    onChanged: 'listen hub:changed'
  },
  news: {
    list: 'invoke news:list'
  },
  feed: {
    list: 'invoke feed:list',
    bookmark: 'invoke feed:bookmark',
    discover: 'invoke feed:discover'
  },
  home: {
    info: 'invoke home:info'
  },
  tabs: {
    create: 'invoke tabs:create',
    activate: 'invoke tabs:activate',
    close: 'invoke tabs:close',
    navigate: 'invoke tabs:navigate',
    command: 'invoke tabs:command',
    mute: 'invoke tabs:mute',
    pin: 'invoke tabs:pin',
    order: 'invoke tabs:order',
    find: 'invoke tabs:find',
    stopFind: 'invoke tabs:stopFind',
    onFound: 'listen tab:found',
    openExternal: 'invoke tabs:openExternal',
    restore: 'invoke tabs:restore',
    setBounds: 'send tabs:bounds',
    setHidden: 'send tabs:hidden',
    onCreated: 'listen tab:created',
    onUpdate: 'listen tab:update',
    onActivated: 'listen tab:activated',
    onClosed: 'listen tab:closed'
  },
  term: {
    create: 'invoke term:create',
    kill: 'invoke term:kill',
    list: 'invoke term:list',
    share: 'invoke term:share',
    write: 'send term:write',
    setActive: 'send term:active',
    resize: 'send term:resize',
    onData: 'listen term:data',
    onExit: 'listen term:exit',
    onOpened: 'listen term:opened'
  },
  downloads: {
    show: 'invoke downloads:show',
    onEvent: 'listen downloads:event'
  },
  recent: {
    list: 'invoke recent:list',
    add: 'invoke recent:add',
    clear: 'invoke recent:clear',
    onChanged: 'listen recent:changed'
  },
  mcp: {
    answer: 'invoke mcp:answer',
    onConfirm: 'listen mcp:confirm',
    onCancel: 'listen mcp:cancel',
    log: 'invoke mcp:log',
    onLogged: 'listen mcp:logged'
  },
  activity: {
    list: 'invoke activity:list',
    onChanged: 'listen activity:changed'
  },
  runs: {
    list: 'invoke runs:list',
    onChanged: 'listen runs:changed'
  },
  chat: {
    info: 'invoke chat:info',
    attach: 'invoke chat:attach',
    send: 'invoke chat:send',
    list: 'invoke chat:list',
    new: 'invoke chat:new',
    open: 'invoke chat:open',
    rename: 'invoke chat:rename',
    delete: 'invoke chat:delete',
    stop: 'invoke chat:stop',
    onEvent: 'listen chat:event'
  },
  profile: {
    info: 'invoke profile:info',
    switch: 'invoke profile:switch',
    create: 'invoke profile:create'
  },
  workspace: {
    info: 'invoke workspace:info',
    switch: 'invoke workspace:switch',
    add: 'invoke workspace:add',
    pick: 'invoke workspace:pick',
    remove: 'invoke workspace:remove',
    onChanged: 'listen workspace:changed'
  },
  cronsole: {
    info: 'invoke cronsole:info',
    tasks: 'invoke cronsole:tasks',
    history: 'invoke cronsole:history',
    grant: 'invoke cronsole:grant'
  },
  agents: {
    info: 'invoke agents:info',
    start: 'invoke agents:start',
    open: 'invoke agents:open',
    stop: 'invoke agents:stop',
    lifecycle: 'invoke agents:lifecycle',
    stopAll: 'invoke agents:stopAll',
    plan: 'invoke agents:plan',
    create: 'invoke agents:create',
    pickFolder: 'invoke agents:pickFolder',
    onChanged: 'listen agents:changed',
    onStopped: 'listen agents:stopped'
  },
  logs: {
    query: 'invoke logs:query',
    explain: 'invoke logs:explain'
  },
  integrations: {
    info: 'invoke integrations:info',
    install: 'invoke integrations:install',
    pin: 'invoke integrations:pin',
    disable: 'invoke integrations:disable',
    remove: 'invoke integrations:remove',
    deleteSecret: 'invoke integrations:deleteSecret',
    pauseGrant: 'invoke integrations:pauseGrant',
    resumeGrant: 'invoke integrations:resumeGrant',
    revokeGrant: 'invoke integrations:revokeGrant',
    reviewMemory: 'invoke integrations:reviewMemory'
  },
  approvals: {
    list: 'invoke approvals:list',
    decide: 'invoke approvals:decide',
    onChanged: 'listen approvals:changed'
  },
  remote: {
    info: 'invoke remote:info',
    configure: 'invoke remote:configure',
    pair: 'invoke remote:pair',
    revoke: 'invoke remote:revoke',
    signOutAll: 'invoke remote:signOutAll',
    devices: 'invoke remote:devices',
    turnOff: 'invoke remote:turnOff',
    onChanged: 'listen remote:changed'
  },
  connections: {
    check: 'invoke connections:check'
  },
  git: {
    status: 'invoke git:status'
  },
  dev: {
    info: 'invoke dev:info',
    start: 'invoke dev:start',
    stop: 'invoke dev:stop',
    restart: 'invoke dev:restart',
    onChanged: 'listen dev:changed'
  },
  menu: 'invoke menu:popup',
  extensions: {
    list: 'invoke ext:list'
  },
  onShortcut: 'listen shortcut'
};
