// Links from the app to its user docs at houston.ai-automation-tools.dev/docs/: the Help menu,
// the palette's Docs entries and each tool's ? button all read this map. The pages live in the
// houston-site repo (AGENTS.md, Docs site); renaming a heading there means changing its id here.
// tests/helpdocs.test.js checks every id against a houston-site clone beside this repo.
// No DOM and no Node imports.

export const DOCS_URL = 'https://houston.ai-automation-tools.dev/docs/';

/** topic -> [page and section, what the link is called]. Order is the palette's. */
export const DOC_TOPICS = /** @type {const} */ ({
  docs: ['', 'Houston docs'],
  setup: ['setup.html', 'Setup'],
  settings: ['setup.html#settings', 'Settings and settings.json'],
  files: ['features.html#files', 'Files'],
  bookmarks: ['features.html#bookmarks-recent-and-search', 'Bookmarks, Recent and search'],
  news: ['features.html#news', 'News'],
  feed: ['features.html#feed', 'Feed'],
  mcp: ['claude-code.html#the-mcp-tab-and-the-log', 'MCP tab and its log'],
  cron: ['cronsole.html#what-the-cron-tab-shows', 'Cron tab'],
  git: ['features.html#git', 'Git'],
  dev: ['features.html#dev-servers', 'Dev servers'],
  agents: ['features.html#agents', 'Agents'],
  logs: ['features.html#logs', 'Logs'],
  integrations: ['features.html#integrations', 'Integrations'],
  terminal: ['features.html#terminals', 'Terminals'],
  palette: ['features.html#command-palette', 'Command palette'],
  connections: ['features.html#connections', 'Connections'],
  health: ['features.html#health', 'Health'],
  chat: ['chat.html', 'Chat tab'],
  claudeCode: ['claude-code.html', 'Connect Claude Code'],
  mcpServer: ['mcp-server.html', 'MCP server'],
  security: ['security-model.html', 'Security model'],
  core: ['core-at-logon.html', 'Core at logon'],
});

/** The sidebar tab each panel's ? opens; a panel not named here (search) opens the docs' start. */
const PANEL_TOPIC = /** @type {Record<string, keyof typeof DOC_TOPICS>} */ ({ recent: 'bookmarks' });

/** @param {string} topic */
export function docsUrl(topic) {
  const t = Object.hasOwn(DOC_TOPICS, topic) ? /** @type {Record<string, readonly [string, string]>} */ (DOC_TOPICS)[topic] : undefined;
  if (!t) throw new Error(`no docs topic "${topic}"`);
  return DOCS_URL + t[0];
}

/** The topic for a sidebar panel (`data-panel`). @param {string | undefined} panel */
export function panelTopic(panel) {
  if (!panel) return 'docs';
  if (Object.hasOwn(PANEL_TOPIC, panel)) return PANEL_TOPIC[panel];
  return Object.hasOwn(DOC_TOPICS, panel) ? panel : 'docs';
}
