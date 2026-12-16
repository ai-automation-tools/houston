// Links from the app to its user docs at houston.ai-automation-tools.dev/docs/: the Help menu,
// the palette's Docs entries and each tool's ? button all read this map. One page per part of the
// window and per sidebar tab, named in the sidebar tab's `data-panel` where it is one. The pages live in the
// houston-site repo (AGENTS.md, Docs site); renaming a heading there means changing its id here.
// tests/helpdocs.test.js checks every id against a houston-site clone beside this repo.
// No DOM and no Node imports.

export const DOCS_URL = 'https://houston.ai-automation-tools.dev/docs/';

/** topic -> [page and section, what the link is called]. Order is the palette's. */
export const DOC_TOPICS = /** @type {const} */ ({
  docs: ['', 'Houston docs'],
  setup: ['setup.html', 'Setup and settings.json'],
  claudeCode: ['claude-code.html', 'Connect Claude Code'],
  window: ['window.html', 'Window and menus'],
  home: ['home.html', 'Home'],
  browser: ['browser.html', 'Browser'],
  terminal: ['terminals.html', 'Terminals'],
  workspaces: ['workspaces.html', 'Workspaces'],
  profiles: ['profiles.html', 'Profiles'],
  palette: ['command-palette.html', 'Command palette and search'],
  settings: ['settings.html', 'Settings'],
  chat: ['chat.html', 'Chat'],
  health: ['health.html', 'Health'],
  connections: ['connections.html', 'Connections'],
  projects: ['projects.html', 'Projects'],
  remote: ['remote.html', 'Remote window'],
  files: ['files.html', 'Files'],
  bookmarks: ['bookmarks.html', 'Bookmarks'],
  recent: ['recent.html', 'Recent'],
  news: ['news.html', 'News'],
  feed: ['feed.html', 'Feed'],
  mcp: ['mcp-tab.html', 'MCP tab'],
  cron: ['cronsole.html#what-the-cron-tab-shows', 'Cron tab'],
  git: ['git.html', 'Git'],
  dev: ['dev-servers.html', 'Dev servers'],
  agents: ['agents.html', 'Agents'],
  'first-agent': ['first-agent.html', 'Your first contained agent'],
  profiles: ['profiles.html#make-a-profile', 'Profiles'],
  logs: ['logs.html', 'Logs'],
  integrations: ['integrations.html', 'Integrations'],
  security: ['security-model.html', 'Security model'],
  core: ['core-at-logon.html', 'Core at logon'],
  mcpServer: ['mcp-server.html', 'MCP server'],
});

/** @param {string} topic */
export function docsUrl(topic) {
  const t = Object.hasOwn(DOC_TOPICS, topic) ? /** @type {Record<string, readonly [string, string]>} */ (DOC_TOPICS)[topic] : undefined;
  if (!t) throw new Error(`no docs topic "${topic}"`);
  return DOCS_URL + t[0];
}

/** The topic for a sidebar panel (`data-panel`): each tab has a page named for it; anything else (search) opens the docs' start. @param {string | undefined} panel */
export function panelTopic(panel) {
  return panel && Object.hasOwn(DOC_TOPICS, panel) ? panel : 'docs';
}
