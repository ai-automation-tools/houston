// The left sidebar: Files (Project Hub's tree), Bookmarks (browser profiles Hub reads,
// plus Houston's own bookmark collections), Recent, and one search box across all three; plus MCP,
// the log of calls agents made to the app's MCP server and the run history; Cron, Cronsole's tasks;
// and News, headlines from the sources settings.json lists.

import { failedTasks } from './shared/cronsole.js';
import { diffAreas, gitUrl } from './shared/git.js';
import { devUrl } from './shared/devservers.js';
import { runLogUrl, runStateText } from './shared/runs.js';
import { recentIcon } from './shared/recent.js';
import { SIDE_GROUPS, groupOf } from './shared/sidegroups.js';
import { dropArea, popMenu } from './bookmarks.js';
import { pushEntry } from './shared/mcplog.js';
import { hubLabel, tabLabel } from './shared/labels.js';
import { IDENTITIES_URL } from './shared/identities.js';
import { ago, baseName, button, chooseWorkspace, copy, errText, groupTitle, line, mixin, nextRow, note, q, rovingTree, toast, workRow } from './sidebar-ui.js';
import { CronPanel } from './sidebar-cron.js';
import { AgentsPanel } from './sidebar-agents.js';
import { IntegrationsPanel } from './sidebar-integrations.js';
import { BookmarksPanel } from './sidebar-bookmarks.js';
import { LogsPanel } from './sidebar-logs.js';
import { absPath, nodeAt, defaultAction, fileMenu, flatten, flattenBookmarks, isContainer, orderDots, searchAll, terminalDir } from './shared/tree.js';

const ICONS = {
  projects: '🗂️', root: '📦', section: '📁', cli: '🤖', folder: '📁', repo: '📘', group: '🗃️', draft: '🧪',
  docroot: '📚', userroot: '👤', md: '📝', html: '🌐', file: '📄', image: '🖼️', pdf: '📕', config: '⚙️',
  skill: '🧩', agent: '🧠', command: '⌘', hook: '🪝', routine: '⏱️', style: '🎨',
};
const RUN_ICONS = { running: '◌', succeeded: '✓', failed: '✗', cancelled: '■' };

/**
 * @typedef {import('./shared/tree.js').HubNode} HubNode
 * @typedef {import('./shared/tree.js').FileAction} FileAction
 */

export class Sidebar {
  /**
   * @param {{
   *   api: any,
   *   layout: { bookmarkSource: string, browserBookmarks?: boolean },
   *   openUrl: (url: string, opts?: { background?: boolean }) => void,
   *   openTerminal: (cwd: string) => void,
   *   viewDoc: (id: string, opts?: { newTab?: boolean }) => void,
   *   openCronsole: () => void,
   *   focusTerminal: (id: number) => void,
   *   openSettings?: (section: string) => void,
   *   openHome?: () => void,
   *   marks: ReturnType<typeof import('./bookmarks.js').createMarks>,
   *   openManager?: (place?: { collection: string, folder?: string }) => void,
   *   bookmarkPage?: (place?: { collection: string, folder: string }) => void,
   *   coverPage?: (on: boolean) => void,
   * }} opts
   */
  constructor({ api, layout, openUrl, openTerminal, viewDoc, openCronsole, focusTerminal, openSettings, openHome, marks, openManager, bookmarkPage, coverPage = () => {} }) {
    this.api = api;
    /** Agent sessions running at the last load; undefined until the first (HOU-UX-007). @type {number | undefined} */
    this.agentsRunning = undefined;
    /** Houston's bookmarks, shared with the ☆ and the manager page. */
    this.marks = marks;
    this.openManager = openManager;
    this.bookmarkPage = bookmarkPage;
    /** Settings › Browser › Show browser bookmarks. */
    this.showBrowsers = layout.browserBookmarks !== false;
    this.coverPage = coverPage;
    /** The browsers' bookmark sources Hub lists, once asked. @type {{ id: string, label: string }[] | null} */
    this.browserSources = null;
    /** Folders open in the Bookmarks tab, kept across a change. @type {Set<string>} */
    this.openFolders = new Set();
    marks.on(() => {
      this.fillSources();
      if (this.collection()) this.renderCollection();
    });
    /** Dot-folders and dot-files first in the Files tree (Settings › Files). */
    this.dotsFirst = Boolean(layout?.dotsFirst);
    this.openSettings = openSettings;
    this.openHome = openHome;
    this.focusTerminal = focusTerminal;
    this.openCronsole = openCronsole;
    this.cronLoaded = false;
    /** @type {import('./shared/cronsole.js').CronTask[] | null} The last list Cronsole gave, for the Docs filter. */
    this.cronTasks = null;
    this.openUrl = openUrl;
    this.openTerminal = openTerminal;
    this.viewDoc = viewDoc;
    /** @type {{ base: string, home: string, tree: HubNode[] } | null} */
    this.scan = null;
    /** The workspace's Hub folder id the Files tree starts at; '' for the whole tree. */
    this.root = '';
    /** The workspace's folder, found in the tree when its saved id isn't (added to Hub later, or moved). */
    this.rootDir = '';
    /** @type {ReturnType<typeof flatten>} */
    this.fileIndex = [];
    /** @type {ReturnType<typeof flattenBookmarks>} */
    this.bookmarkIndex = [];
    /** @type {any[]} */
    this.recent = [];
    this.bookmarkSource = layout.bookmarkSource;

    this.el = {
      files: /** @type {HTMLElement} */ (document.getElementById('panel-files')),
      bookmarks: /** @type {HTMLElement} */ (document.getElementById('panel-bookmarks')),
      bookmarkTree: /** @type {HTMLElement} */ (document.getElementById('bookmark-tree')),
      source: /** @type {HTMLButtonElement} */ (document.getElementById('bookmark-source')),
      sources: /** @type {HTMLElement} */ (document.getElementById('bm-sources')),
      actions: /** @type {HTMLElement} */ (document.getElementById('bm-actions')),
      recent: /** @type {HTMLElement} */ (document.getElementById('panel-recent')),
      news: /** @type {HTMLElement} */ (document.getElementById('panel-news')),
      newsList: /** @type {HTMLElement} */ (document.getElementById('news-list')),
      newsSources: /** @type {HTMLElement} */ (document.getElementById('news-sources')),
      feed: /** @type {HTMLElement} */ (document.getElementById('panel-feed')),
      feedList: /** @type {HTMLElement} */ (document.getElementById('feed-list')),
      feedWhen: /** @type {HTMLElement} */ (document.getElementById('feed-when')),
      mcp: /** @type {HTMLElement} */ (document.getElementById('panel-mcp')),
      mcpList: /** @type {HTMLElement} */ (document.getElementById('mcp-list')),
      runsSearch: /** @type {HTMLInputElement} */ (document.getElementById('runs-search')),
      cron: /** @type {HTMLElement} */ (document.getElementById('panel-cron')),
      cronList: /** @type {HTMLElement} */ (document.getElementById('cron-list')),
      git: /** @type {HTMLElement} */ (document.getElementById('panel-git')),
      gitList: /** @type {HTMLElement} */ (document.getElementById('git-list')),
      gitBranch: /** @type {HTMLElement} */ (document.getElementById('git-branch')),
      dev: /** @type {HTMLElement} */ (document.getElementById('panel-dev')),
      devList: /** @type {HTMLElement} */ (document.getElementById('dev-list')),
      devFolder: /** @type {HTMLElement} */ (document.getElementById('dev-folder')),
      agents: /** @type {HTMLElement} */ (document.getElementById('panel-agents')),
      agentsList: /** @type {HTMLElement} */ (document.getElementById('agents-list')),
      agentsFolder: /** @type {HTMLElement} */ (document.getElementById('agents-folder')),
      logs: /** @type {HTMLElement} */ (document.getElementById('panel-logs')),
      logsList: /** @type {HTMLElement} */ (document.getElementById('logs-list')),
      integrations: /** @type {HTMLElement} */ (document.getElementById('panel-integrations')),
      integrationsList: /** @type {HTMLElement} */ (document.getElementById('integrations-list')),
      results: /** @type {HTMLElement} */ (document.getElementById('panel-search')),
      search: /** @type {HTMLInputElement} */ (document.getElementById('search')),
      status: /** @type {HTMLElement} */ (document.getElementById('hub-status')),
    };
    this.current = 'files';
    // The section shown (HOU-UX-014), and the tab each section showed last, so going back to one returns to it.
    this.group = 'work';
    /** @type {Record<string, string>} */
    this.lastTab = Object.fromEntries(SIDE_GROUPS.map((g) => [g.id, g.tabs[0]]));

    for (const btn of this.tabButtons()) {
      btn.addEventListener('click', () => this.show(btn.dataset.panel || 'files'));
    }
    for (const btn of this.groupButtons()) {
      btn.addEventListener('click', () => this.show(this.lastTab[btn.dataset.group || 'work']));
    }
    // One row of icon tabs; what doesn't fit goes behind », a native menu so it draws over the browser view.
    /** @type {HTMLElement} */ (document.getElementById('side-more')).addEventListener('click', async () => {
      const hidden = this.tabButtons().filter((b) => b.hidden && !b.hasAttribute('data-out'));
      const picked = await this.api.menu(hidden.map((b) => {
        const count = b.querySelector('.tab-badge')?.textContent;
        return { id: b.dataset.panel || 'files', label: `${b.dataset.panel === this.current ? '✓ ' : ''}${b.getAttribute('aria-label')}${count ? ` (${count})` : ''}` };
      }));
      if (picked) this.show(picked);
    });
    new ResizeObserver(() => this.fitTabs()).observe(/** @type {HTMLElement} */ (document.querySelector('.side-tabs')));
    let timer = 0;
    this.el.search.addEventListener('input', () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => this.runSearch(), 120);
    });
    this.el.search.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { this.el.search.value = ''; this.runSearch(); }
      if (e.key === 'Enter') { e.preventDefault(); if (e.isComposing || e.keyCode === 229) return; /** @type {HTMLElement | null} */ (this.el.results.querySelector('.row'))?.click(); }
    });
    popMenu(this.el.sources, () => this.renderSources(), this.coverPage);
    popMenu(this.el.actions, () => this.renderActions(), this.coverPage);
    // A drop on the tree's empty space: the end of the collection's top level.
    dropArea(this.el.bookmarkTree, () => { const c = this.collection(); return c ? { collection: c.id, folder: '' } : null; }, (op) => this.marks.do(op));
    document.getElementById('cron-open')?.addEventListener('click', () => this.openCronsole());
    document.getElementById('cron-refresh')?.addEventListener('click', () => this.loadCron());
    for (const id of ['cron-docs', 'cron-failed']) {
      document.getElementById(id)?.addEventListener('click', (e) => {
        const btn = /** @type {HTMLElement} */ (e.currentTarget);
        btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true'));
        if (this.cronTasks) this.renderCron(this.cronTasks);
      });
    }
    document.getElementById('cron-filter')?.addEventListener('input', () => { if (this.cronTasks) this.renderCron(this.cronTasks); });
    document.getElementById('cron-platform')?.addEventListener('change', () => { if (this.cronTasks) this.renderCron(this.cronTasks); });
    document.getElementById('git-refresh')?.addEventListener('click', () => this.loadGit());
    document.getElementById('news-refresh')?.addEventListener('click', () => this.loadNews());
    this.newsLoaded = false;
    document.getElementById('feed-refresh')?.addEventListener('click', () => this.loadFeed());
    document.getElementById('feed-start')?.addEventListener('click', () => this.openHome?.());
    document.getElementById('dev-refresh')?.addEventListener('click', () => this.loadDev());
    api.dev.onChanged(() => { if (this.current === 'dev') this.loadDev(); });
    document.getElementById('agents-refresh')?.addEventListener('click', () => this.loadAgents());
    document.getElementById('agents-new')?.addEventListener('click', () => this.newAgent());
    document.getElementById('agents-identities')?.addEventListener('click', () => this.openUrl(IDENTITIES_URL));
    api.agents.onChanged(() => { if (this.current === 'agents') this.loadAgents(); });
    document.getElementById('logs-refresh')?.addEventListener('click', () => this.loadLogs());
    document.getElementById('integrations-refresh')?.addEventListener('click', () => this.loadIntegrations());
    for (const f of ['identity', 'session', 'result']) document.getElementById(`logs-${f}`)?.addEventListener('change', () => this.loadLogs());
    api.recent.onChanged((/** @type {any[]} */ list) => { this.recent = list; this.renderRecent(); });
    /** @type {import('./shared/mcplog.js').LogEntry[]} */
    this.calls = [];
    api.mcp.onLogged((/** @type {import('./shared/mcplog.js').LogEntry} */ entry) => {
      pushEntry(this.calls, entry);
      this.renderCalls();
    });
    /** @type {import('./shared/activity.js').WorkRow[]} */
    this.work = [];
    api.activity.onChanged((/** @type {import('./shared/activity.js').WorkRow[]} */ rows) => {
      this.work = rows;
      this.renderCalls();
    });
    /** @type {import('./shared/runs.js').RunRow[]} */
    this.runs = [];
    api.runs.onChanged(() => this.loadRuns());
    /** @type {number | undefined} */
    let typing;
    this.el.runsSearch.addEventListener('input', () => {
      window.clearTimeout(typing);
      typing = window.setTimeout(() => this.loadRuns(), 150);
    });
  }

  /** The run history, searched by what's in the box; main does the search over the output. */
  async loadRuns() {
    this.runs = await this.api.runs.list(this.el.runsSearch.value);
    this.renderCalls();
  }

  async load() {
    this.checkHub();
    this.checkCron();
    window.setInterval(() => { this.checkHub(); this.checkCron(); }, 60_000);
    this.recent = await this.api.recent.list();
    this.renderRecent();
    this.calls = await this.api.mcp.log();
    this.work = await this.api.activity.list();
    await this.loadRuns();
    await Promise.all([this.loadFiles(), this.loadBookmarks()]);
    // Hub rescans on its own; reload the tree when it says so, no Retry needed.
    this.api.hub.onChanged(() => this.loadFiles());
  }

  async checkHub() {
    const h = await this.api.hub.health();
    this.el.status.className = `dot ${h.ok ? 'ok' : 'bad'}`;
    this.el.status.title = `Project Hub: ${h.ok ? 'ready' : h.state}. Click for Connections.`;
    this.el.status.setAttribute('aria-label', hubLabel(h));
  }

  /**
   * The Cron tab's count of failing tasks, on the Hub dot's timer. Only when Cronsole is
   * set up, since the first ask starts its MCP server; a failed ask clears the count.
   */
  async checkCron() {
    try {
      if (!(await this.api.cronsole.info()).configured) return;
      this.showCronFailures(failedTasks(await this.api.cronsole.tasks()));
    } catch {
      this.showCronFailures([]);
    }
  }

  /** The Activity tab's count of agent work waiting for a click or still running (the MCP tab until HOU-UX-014). */
  showWorkCount() {
    const btn = /** @type {HTMLElement | null} */ (document.querySelector('.side-tabs [data-panel="mcp"]'));
    if (!btn) return;
    const open = this.work.filter((w) => w.open);
    btn.querySelector('.tab-badge')?.remove();
    btn.title = "Activity: calls agents made to the app's MCP server, and the commands and tasks they asked to run";
    if (open.length) {
      const badge = document.createElement('span');
      badge.className = 'tab-badge work';
      badge.textContent = String(open.length);
      btn.append(badge);
      btn.title = `Activity:\n${open.slice(0, 10).map((w) => `${w.label}: ${w.text}`).join('\n')}`;
    }
    btn.setAttribute('aria-label', tabLabel('Activity', open.length, 'call waiting or running', 'calls waiting or running'));
    this.markMore();
  }

  /** @param {import('./shared/cronsole.js').CronTask[]} failed */
  showCronFailures(failed) {
    const btn = /** @type {HTMLElement | null} */ (document.querySelector('.side-tabs [data-panel="cron"]'));
    if (!btn) return;
    btn.querySelector('.tab-badge')?.remove();
    btn.title = "Cron: Cronsole's scheduled tasks";
    if (failed.length) {
      const badge = document.createElement('span');
      badge.className = 'tab-badge';
      badge.textContent = String(failed.length);
      btn.append(badge);
      const names = failed.slice(0, 10).map((t) => t.name).join('\n');
      btn.title = `Cron: ${failed.length} Cronsole task${failed.length === 1 ? '' : 's'} failed the last run:\n${names}${failed.length > 10 ? '\n…' : ''}`;
    }
    btn.setAttribute('aria-label', tabLabel('Cron', failed.length, 'task failed', 'tasks failed'));
    this.markMore();
  }

  /** The Files tree from the last scan, from the workspace's folder down when it has one. */
  renderFiles() {
    if (!this.scan) return;
    const all = flatten(this.scan.tree);
    const top = (this.root && all.find((e) => e.node.id === this.root)?.node) || (this.rootDir && nodeAt(this.rootDir, this.scan)) || undefined;
    const nodes = top ? top.children || [] : this.scan.tree;
    // Search covers what the tree shows.
    this.fileIndex = top ? flatten(nodes) : all;
    this.el.files.replaceChildren();
    if (this.rootDir && !top) {
      this.el.files.append(note(`${baseName(this.rootDir)} isn't in Project Hub's tree, so Files shows all of it. Add its folder in Settings › Project Hub to browse it here.`));
    }
    const list = document.createElement('div');
    for (const node of orderDots(nodes, this.dotsFirst)) list.append(this.fileRow(node, 0));
    this.el.files.append(list);
    rovingTree(list, 'Files');
  }

  /** @param {boolean} [fresh] */
  async loadFiles(fresh = false) {
    // A warm rescan (a change event) re-renders in place; only an empty panel gets the
    // "loading" note, so the cold-scan warning doesn't flash over an existing tree.
    if (!this.el.files.querySelector('.row')) {
      this.el.files.innerHTML = '<div class="panel-note">Loading the Project Hub tree… a cold scan takes about 12 seconds.</div>';
    }
    try {
      this.scan = await this.api.hub.scan(fresh);
      this.renderFiles();
    } catch (err) {
      this.el.files.replaceChildren();
      this.el.files.append(note(`${errText(err)}\n\nCheck the folders in Settings › Sources, then press Retry.`, true));
      const retry = document.createElement('button');
      retry.textContent = 'Retry';
      retry.className = 'panel-note';
      retry.addEventListener('click', () => this.loadFiles(true));
      this.el.files.append(retry);
    }
  }

  /**
   * One tree row, lazily expanding its children on first open. In the Files tree it's a
   * treeitem with its level and open state (HOU-UX-006); in search results, a button.
   * @param {HubNode} node
   * @param {number} depth
   * @param {{ tree?: boolean }} [opts]
   */
  fileRow(node, depth, { tree = true } = {}) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'row';
    row.tabIndex = tree ? -1 : 0;
    if (tree) { row.setAttribute('role', 'treeitem'); row.setAttribute('aria-level', String(depth + 1)); } else row.setAttribute('role', 'button');
    row.style.paddingLeft = `${8 + depth * 14}px`;
    row.title = node.desc ? `${node.name}\n${node.desc}` : node.name;
    const container = isContainer(node) && (node.children?.length ?? 0) > 0;
    row.innerHTML = `<span class="caret">${container ? '▸' : ''}</span><span class="icon"></span><span class="name"></span><span class="acts"></span>`;
    q(row, '.icon').textContent = ICONS[/** @type {keyof typeof ICONS} */ (node.kind)] || (isContainer(node) ? '📁' : '📄');
    q(row, '.name').textContent = node.name;
    this.addFileActions(q(row, '.acts'), node);
    if (tree && container) row.setAttribute('aria-expanded', 'false');
    wrap.append(row);

    /** @type {HTMLElement | null} */
    let kids = null;
    const toggle = () => {
      if (!container) return;
      if (!kids) {
        kids = document.createElement('div');
        if (tree) kids.setAttribute('role', 'group');
        for (const c of orderDots(node.children || [], this.dotsFirst)) kids.append(this.fileRow(c, depth + 1, { tree }));
        wrap.append(kids);
      } else {
        kids.hidden = !kids.hidden;
      }
      q(row, '.caret').textContent = kids.hidden ? '▸' : '▾';
      if (tree) row.setAttribute('aria-expanded', String(!kids.hidden));
    };
    row.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest('.acts')) return;
      const action = defaultAction(node);
      if (action === 'expand') toggle();
      else this.fileAction(node, action, e.ctrlKey);
    });
    row.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      const items = fileMenu(node);
      if (!items.length) return;
      const picked = await this.api.menu(items);
      if (picked) this.fileAction(node, /** @type {FileAction} */ (picked));
    });
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); }
      if (e.key === 'ArrowRight' && container && (!kids || kids.hidden)) toggle();
      if (e.key === 'ArrowLeft' && kids && !kids.hidden) toggle();
      // In a search result list (no tree) the arrows move here; a tree's own are in rovingTree().
      if (!tree && e.key === 'ArrowDown') /** @type {HTMLElement | null} */ (nextRow(row, 1))?.focus();
      if (!tree && e.key === 'ArrowUp') /** @type {HTMLElement | null} */ (nextRow(row, -1))?.focus();
    });
    return wrap;
  }

  /** @param {HTMLElement} host @param {HubNode} node */
  addFileActions(host, node) {
    if (!this.scan || node.id.startsWith('@')) return;
    host.append(
      button('>_', 'Terminal here', () => this.fileAction(node, 'terminal')),
      button('👁', 'View here', () => this.fileAction(node, 'view')),
      button('code', 'Open in VS Code', () => this.fileAction(node, 'code')),
      button('📂', 'Reveal in Explorer', () => this.fileAction(node, 'reveal')),
    );
    if (!isContainer(node)) host.append(button('🌐', 'Open in a browser tab', () => this.fileAction(node, 'browse')));
  }

  /**
   * Everything a click, a hover button or the right-click menu can do to a Files row.
   * @param {HubNode} node
   * @param {FileAction} action
   * @param {boolean} [newTab] Ctrl+click: view in a new tab instead of the document tab
   */
  fileAction(node, action, newTab = false) {
    if (!this.scan) return;
    const path = absPath(node.id, this.scan);
    if (action === 'view' || action === 'view-tab') this.viewDoc(node.id, { newTab: newTab || action === 'view-tab' });
    if (action === 'browse' && path) this.openUrl(`file:///${path}`);
    if (action === 'code' || action === 'reveal') this.openInHub(node, action);
    if (action === 'terminal') {
      const dir = terminalDir(node, this.scan);
      if (dir) this.openTerminal(dir);
    }
    if (action === 'workspace' && path) this.addWorkspace(node, path);
    if (action === 'copy-path' && path) copy(path.replaceAll('/', '\\'));
    if (action === 'copy-id') copy(node.id);
  }

  /** @param {HubNode} node @param {string} path */
  async addWorkspace(node, path) {
    try {
      await this.api.workspace.add({ folder: path.replaceAll('/', '\\'), name: node.name, hubId: node.id });
    } catch (err) {
      toast(errText(err), null, { error: true });
    }
  }

  /**
   * Add a workspace from Windows' folder dialog (Home, the 🧭 menu). A folder in the Files tree
   * gets its Hub id, so Files is scoped to it as with Open as workspace; adding switches to it.
   */
  async pickWorkspace() {
    try {
      const folder = await this.api.workspace.pick();
      if (!folder) return;
      const node = this.scan ? nodeAt(folder, this.scan) : null;
      await this.api.workspace.add({ folder, name: node?.name || baseName(folder), hubId: node?.id || '' });
    } catch (err) {
      toast(errText(err), null, { error: true });
    }
  }

  /**
   * Scope the Files tree to a workspace's Hub folder; '' shows everything.
   * @param {string} hubId
   * @param {string} [folder] the workspace's folder, looked up when hubId isn't in the tree
   */
  setRoot(hubId, folder = '') {
    this.root = hubId;
    this.rootDir = folder;
    if (this.scan) this.renderFiles();
    // Another workspace, likely another repo.
    if (this.current === 'git') this.loadGit();
    if (this.current === 'dev') this.loadDev();
    if (this.current === 'agents') this.loadAgents();
  }

  /** @param {HubNode} node @param {'code' | 'reveal'} how */
  async openInHub(node, how) {
    try {
      await this.api.hub.open(node.id, how, node.name);
    } catch (err) {
      toast(errText(err), null, { error: true });
    }
  }

  /** The News tab: every source fetched by main, newest headline first; a click opens it as a tab. */
  async loadNews() {
    this.newsLoaded = true;
    const host = this.el.newsList;
    host.replaceChildren();
    host.append(note('Fetching headlines…'));
    this.el.newsSources.textContent = '';
    try {
      const { sources, items } = /** @type {{ sources: { label: string, count: number, error?: string }[], items: import('./shared/news.js').NewsItem[] }} */ (await this.api.news.list());
      host.replaceChildren();
      if (!sources.length) {
        host.append(note('No news sources yet: an RSS or Atom feed, a Markdown page, or a local .md file.'), this.setUp());
        return;
      }
      const failed = sources.filter((s) => s.error);
      this.el.newsSources.textContent = `${sources.length} source${sources.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failing` : ''}`;
      this.el.newsSources.title = sources.map((s) => `${s.label}: ${s.error || `${s.count} headlines`}`).join('\n');
      for (const s of failed) host.append(note(`${s.label}: ${s.error}`, true));
      if (!items.length) host.append(note('No headlines in these sources.'));
      for (const item of items) {
        const row = document.createElement('div');
        row.className = 'row';
        row.tabIndex = 0;
        row.style.paddingLeft = '10px';
        row.innerHTML = '<span class="icon">📰</span><span class="name"></span><span class="sub"></span>';
        q(row, '.name').textContent = item.title;
        q(row, '.sub').textContent = item.at ? ago(item.at) : '';
        row.title = [item.title, item.source, item.url, item.at && new Date(item.at).toLocaleString()].filter(Boolean).join('\n');
        row.addEventListener('click', (e) => this.openUrl(item.url, { background: e.ctrlKey }));
        row.addEventListener('auxclick', (e) => { if (e.button === 1) this.openUrl(item.url, { background: true }); });
        row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
        host.append(row);
      }
    } catch (err) {
      host.replaceChildren();
      host.append(note(errText(err), true));
    }
  }

  /**
   * The Feed tab (H6): bookmarked items, then each category with what belongs in it and its items.
   * ☆ bookmarks an item; an item naming an MCP server can be added to the Core as discovered.
   */
  async loadFeed() {
    const host = this.el.feedList;
    host.replaceChildren();
    try {
      const f = /** @type {any} */ (await this.api.feed.list());
      if (f.error) { host.append(note(f.error)); if (f.unset) host.append(this.setUp()); this.el.feedWhen.textContent = ''; return; }
      this.el.feedWhen.textContent = f.generated ? `as of ${ago(Date.parse(f.generated))}` : '';
      if (f.dropped) host.append(note(`${f.dropped} item${f.dropped === 1 ? '' : 's'} in the index had no title, URL or known category and ${f.dropped === 1 ? 'is' : 'are'} left out.`));
      const item = (/** @type {any} */ i) => {
        const row = line('idle', '18px', i.advisory ? '⚠' : '📄', i.title, [i.date ? ago(Date.parse(i.date)) : '', i.advisory ? `advisory for ${i.advisory.tool}` : ''].filter(Boolean).join(' · '),
          [i.title, i.summary, i.url, i.advisory ? `Advisory (${i.advisory.severity}) for ${i.advisory.tool}: ${i.advisory.summary}` : '', i.mcp ? `MCP server ${i.mcp.name}: ${i.mcp.command}` : ''].filter(Boolean).join('\n'));
        row.addEventListener('click', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('button')) this.openUrl(i.url); });
        q(row, '.acts').append(button(i.bookmarked ? '★' : '☆', i.bookmarked ? 'Remove the bookmark' : 'Bookmark it', () => {
          this.api.feed.bookmark(i.id).then(() => this.loadFeed(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
        }));
        if (i.mcp) {
          q(row, '.acts').append(button('Add as discovered', `Register ${i.mcp.name} with the Core, discovered: nothing runs until you install and pin it in Integrations`, () => {
            this.api.feed.discover(i.id).then((/** @type {string} */ name) => toast(`${name} is registered, discovered. Install and pin it in Integrations.`), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
          }));
        }
        return row;
      };
      if (f.bookmarked.length) {
        host.append(groupTitle(`Bookmarked (${f.bookmarked.length})`));
        for (const i of f.bookmarked) host.append(item(i));
      }
      for (const c of f.categories) {
        host.append(groupTitle(`${c.name} (${c.items.length})`));
        host.append(note(c.definition));
        for (const i of c.items) host.append(item(i));
      }
    } catch (err) {
      host.replaceChildren();
      host.append(note(errText(err), true));
    }
  }

  /**
   * Right-click on a page (a Recent page, a browser's bookmark) or a browser's bookmark folder
   * (url ''). A browser's bookmarks stay read-only here; Copy to puts a copy in a collection.
   * @param {MouseEvent} e
   * @param {string} url
   * @param {{ name: string, url?: string, children?: any[] }} [node] a browser's bookmark or folder
   */
  async linkMenu(e, url, node) {
    e.preventDefault();
    const cols = this.marks.get()?.collections ?? [];
    const web = /^https?:/i.test(url);
    const picked = await this.api.menu([
      ...(url ? [
        { id: 'open', label: 'Open in new tab' },
        { id: 'background', label: 'Open in background tab' },
        // Main opens http(s) only, whatever is asked.
        ...(web ? [{ id: 'external', label: 'Open in default browser' }] : []),
        '-',
        { id: 'copy', label: 'Copy address' },
      ] : []),
      ...(node ? ['-', ...cols.slice(0, 20).map((c) => ({ id: `to:${c.id}`, label: `Copy to "${c.name}"` }))] : []),
      ...(!node && web && cols.length ? ['-', { id: 'bookmark', label: 'Add to bookmarks' }] : []),
    ]);
    if (picked === 'open' || picked === 'background') this.openUrl(url, { background: picked === 'background' });
    if (picked === 'external') this.api.tabs.openExternal(url);
    if (picked === 'copy') copy(url);
    if (picked?.startsWith('to:') && node) {
      const c = cols.find((x) => x.id === picked.slice(3));
      if (c && (await this.marks.do({ op: 'import', collection: c.id, nodes: [node] }))) toast(`Copied "${node.name || url}" to "${c.name}"`);
    }
    if (picked === 'bookmark') {
      const last = /** @type {any} */ (this.marks.get()).last;
      const r = this.recent.find((x) => x.target === url);
      if (await this.marks.do({ op: 'add', collection: last.collection, folder: last.folder, name: r?.label || url, url })) toast(`Bookmarked ${r?.label || url}`);
    }
  }

  /** News and the Feed are set up in Settings › Sources. */
  setUp() {
    const d = document.createElement('div');
    d.className = 'panel-note';
    d.append(button('Set up in Settings', 'Settings › Sources: News sources and the Feed index file', () => this.openSettings?.('sources')));
    return d;
  }

  renderRecent() {
    const host = this.el.recent;
    host.replaceChildren();
    if (!this.recent.length) { host.append(note('Files, pages and terminals you open show up here.')); return; }
    for (const r of this.recent) host.append(this.recentRow(r));
  }

  /** What a click on a Recent entry does, here and on Home. @param {{ type: string, target: string, label: string }} r */
  openRecent(r) {
    if (r.type === 'url') this.openUrl(r.target);
    if (r.type === 'terminal' || r.type === 'folder') this.openTerminal(r.target);
    if (r.type === 'file') this.api.hub.open(r.target, 'code', r.label).catch((/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
    // Never opened: a downloaded file could be anything. Explorer shows it, selected.
    if (r.type === 'download') this.api.downloads.show(r.target).catch((/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
  }

  /** @param {{ type: 'url' | 'file' | 'folder' | 'terminal', target: string, label: string, at: number }} r */
  recentRow(r) {
    const row = document.createElement('div');
    row.className = 'row';
    row.tabIndex = 0;
    row.style.paddingLeft = '10px';
    row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
    q(row, '.icon').textContent = recentIcon(r);
    q(row, '.name').textContent = r.label;
    q(row, '.sub').textContent = ago(r.at);
    row.title = r.target;
    row.addEventListener('click', () => this.openRecent(r));
    row.addEventListener('contextmenu', async (e) => {
      if (r.type === 'url') { this.linkMenu(e, r.target); return; }
      e.preventDefault();
      if (r.type === 'download') {
        const picked = await this.api.menu([{ id: 'show', label: 'Show in folder' }, { id: 'copy', label: 'Copy path' }]);
        if (picked === 'show') row.click();
        if (picked === 'copy') copy(r.target);
        return;
      }
      // A file's target is its Hub id, a folder's or terminal's its path.
      const file = r.type === 'file';
      const picked = await this.api.menu([
        { id: 'open', label: file ? 'Open in VS Code' : 'Open terminal here' },
        { id: 'copy', label: file ? 'Copy Hub ID' : 'Copy path' },
      ]);
      if (picked === 'open') row.click();
      if (picked === 'copy') copy(r.target);
    });
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
    return row;
  }

  renderCalls() {
    const host = this.el.mcpList;
    host.replaceChildren();
    this.showWorkCount();
    const query = this.el.runsSearch.value.trim();
    if (query) {
      host.append(groupTitle(`Runs matching "${query}"`));
      if (!this.runs.length) host.append(note('No run has this in its command, folder, changed files or output. The last 50 runs are kept.'));
      for (const r of this.runs) host.append(this.runRow(r));
      return;
    }
    if (this.work.length) {
      host.append(groupTitle('Agent work'));
      for (const w of this.work) {
        const row = workRow(w);
        const run = w.run;
        if (run !== null) {
          row.addEventListener('click', () => this.openUrl(runLogUrl(run)));
          row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
        }
        host.append(row);
      }
    }
    if (this.runs.length) {
      host.append(groupTitle('Runs'));
      for (const r of this.runs) host.append(this.runRow(r));
    }
    if (this.work.length || this.runs.length) host.append(groupTitle('Calls'));
    if (!this.calls.length) {
      host.append(note("Calls agents make to the app's MCP server show up here, newest first, under the commands and tasks they asked to run. The full log is in %APPDATA%\\ai-command-center\\logs\\mcp.log."));
      return;
    }
    for (const c of this.calls) {
      const row = document.createElement('div');
      row.className = `row call${c.ok ? '' : ' failed'}${c.note ? ' info' : ''}`;
      row.tabIndex = 0;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
      q(row, '.icon').textContent = c.note ? '·' : c.ok ? '✓' : '✗';
      const opened = c.client && (c.method === 'initialize' || c.method === 'server/discover');
      q(row, '.name').textContent = c.tool ? `${c.tool}${c.args && c.args !== '{}' ? ` ${c.args}` : ''}` : opened ? `${c.client} connected` : c.method;
      // Which client made a later call, by the name it gave (self-reported, not proof).
      q(row, '.sub').textContent = `${c.client && !opened ? `${c.client} · ` : ''}${c.status ? String(c.status) : `${c.ms} ms`}`;
      row.title = [new Date(c.at).toLocaleString(), c.tool ? `tools/call ${c.tool}` : c.method, c.client && `from ${c.client}`, c.args, c.note, c.error].filter(Boolean).join('\n');
      host.append(row);
    }
  }

  /**
   * One past terminal_run run: its command and how it ended, or the output line that
   * matched the search. A click opens its output, changed files included, as a page.
   * @param {import('./shared/runs.js').RunRow} r
   */
  runRow(r) {
    const row = document.createElement('div');
    row.className = `row work run ${r.state}`;
    row.tabIndex = 0;
    row.style.paddingLeft = '10px';
    row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
    const files = r.changed?.length ? ` · ${r.changed.length} file${r.changed.length === 1 ? '' : 's'}` : '';
    q(row, '.icon').textContent = RUN_ICONS[r.state];
    q(row, '.name').textContent = r.command;
    q(row, '.sub').textContent = r.match ?? `${runStateText(r)}${files} · ${ago(r.startedAt)}`;
    row.title = [
      r.command,
      `Run ${r.run} in ${r.cwd}`,
      runStateText(r),
      `Started ${new Date(r.startedAt).toLocaleString()}`,
      r.changed?.length && `Changed: ${r.changed.slice(0, 20).join(', ')}${r.changed.length > 20 ? ', …' : ''}`,
      r.match && `Output: ${r.match}`,
    ].filter(Boolean).join('\n');
    row.addEventListener('click', () => this.openUrl(runLogUrl(r.run)));
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
    return row;
  }

  /**
   * The workspace repo's branch and changed files, read-only: asked for each time the
   * tab opens and on Refresh. A file opens its diff as a page (acc://git); a file with
   * both staged and unstaged changes gets a row for each.
   */
  async loadGit() {
    const host = this.el.gitList;
    host.replaceChildren();
    this.el.gitBranch.textContent = '';
    host.append(note('Asking git…'));
    try {
      const st = await this.api.git.status();
      host.replaceChildren();
      if (!st.repo) {
        host.append(note(st.reason));
        if (st.noFolder) host.append(chooseWorkspace());
        return;
      }
      const repoName = st.repo.split(/[\\/]/).filter(Boolean).pop();
      const track = st.upstream ? ` → ${st.upstream}${st.ahead ? ` ↑${st.ahead}` : ''}${st.behind ? ` ↓${st.behind}` : ''}` : ' (no upstream)';
      this.el.gitBranch.textContent = `${repoName} · ${st.branch || '(detached)'}${track}`;
      this.el.gitBranch.title = `${st.repo}\n${this.el.gitBranch.textContent}`;
      if (!st.files.length) host.append(note('No changes: the working tree matches the last commit.'));
      /** @type {[string, (f: any) => boolean, 'staged' | 'unstaged' | 'untracked'][]} */
      const groups = [
        ['Conflicts', (f) => f.kind === 'conflict', 'unstaged'],
        ['Staged', (f) => f.kind !== 'conflict' && Boolean(f.staged), 'staged'],
        ['Changes', (f) => f.kind !== 'conflict' && f.kind !== 'untracked' && Boolean(f.unstaged), 'unstaged'],
        ['Untracked', (f) => f.kind === 'untracked', 'untracked'],
      ];
      for (const [label, has, area] of groups) {
        const files = st.files.filter(has);
        if (!files.length) continue;
        const head = document.createElement('div');
        head.className = 'git-group';
        head.textContent = `${label} (${files.length})`;
        host.append(head);
        for (const f of files) {
          const row = document.createElement('div');
          row.className = `row git-file ${f.kind}`;
          row.tabIndex = 0;
          row.style.paddingLeft = '10px';
          row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
          q(row, '.icon').textContent = area === 'staged' ? f.staged : f.unstaged;
          q(row, '.name').textContent = f.path.split('/').pop();
          q(row, '.sub').textContent = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '';
          row.title = f.from ? `${f.path} (renamed from ${f.from})` : f.path;
          // A conflict has no clean diff to show; git's own working-tree diff of it is still useful.
          const open = diffAreas(f).includes(area) || f.kind === 'conflict';
          if (open) {
            row.addEventListener('click', () => this.openUrl(gitUrl(f.path, area)));
            row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
          }
          host.append(row);
        }
      }
    } catch (err) {
      host.replaceChildren();
      host.append(note(errText(err), true));
    }
  }

  /**
   * The workspace's dev scripts, each with its server's state when it has one, then the
   * servers started in other workspaces. Asked for when the tab opens, on Refresh, and
   * whenever a server starts, comes up or ends.
   */
  async loadDev() {
    const host = this.el.devList;
    let info;
    try {
      info = await this.api.dev.info();
    } catch (err) {
      host.replaceChildren();
      host.append(note(errText(err), true));
      return;
    }
    host.replaceChildren();
    const folderName = (/** @type {string} */ f) => f.split(/[\\/]/).filter(Boolean).pop() || f;
    this.el.devFolder.textContent = info.folder ? `${folderName(info.folder)}${info.manager ? ` · ${info.manager}` : ''}` : '';
    this.el.devFolder.title = info.folder || '';
    if (info.reason) host.append(note(info.reason));
    if (!info.folder) host.append(chooseWorkspace());
    /** @param {string} label */
    const group = (label) => {
      const head = document.createElement('div');
      head.className = 'git-group';
      head.textContent = label;
      host.append(head);
    };
    if (info.scripts.length) group('Scripts');
    for (const script of info.scripts) {
      host.append(this.devRow(script, info.servers.find((s) => s.folder === info.folder && s.script === script) ?? null, ''));
    }
    const others = info.servers.filter((s) => s.folder !== info.folder);
    if (others.length) group(`Other workspaces (${others.length})`);
    for (const s of others) host.append(this.devRow(s.script, s, folderName(s.folder)));
  }

  /**
   * One script's row. A click opens the server's address once it's up, else its log;
   * a script that isn't running starts on click.
   * @param {string} script
   * @param {any} s its server, or null when it hasn't started this run
   * @param {string} where the folder's name, for a server from another workspace
   */
  devRow(script, s, where) {
    const running = s && (s.state === 'starting' || s.state === 'ready' || s.state === 'stopping');
    const row = document.createElement('div');
    row.className = `row dev-server ${s ? s.state : 'idle'}`;
    row.tabIndex = 0;
    row.style.paddingLeft = '10px';
    row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
    q(row, '.icon').textContent = !s ? '▷' : s.state === 'ready' ? '●' : running ? '◌' : '■';
    q(row, '.name').textContent = where ? `${script} · ${where}` : script;
    q(row, '.sub').textContent = s ? s.text : '';
    row.title = s ? [`${s.manager} run ${script}`, s.folder, s.text, s.pid && `pid ${s.pid}`].filter(Boolean).join('\n') : `Start: run ${script}`;
    /** @param {Promise<unknown>} p */
    const act = (p) => p.catch((err) => toast(errText(err), null, { error: true }));
    /** @type {[string, () => void][]} */
    const buttons = [];
    if (s?.url && s.state === 'ready') buttons.push(['Open', () => this.openUrl(s.url)]);
    if (s) buttons.push(['Log', () => this.openUrl(devUrl(s.id))]);
    if (!s && !where) buttons.push(['Start', () => act(this.api.dev.start(script))]);
    if (s && s.state !== 'stopping') buttons.push([running ? 'Restart' : 'Start', () => act(this.api.dev.restart(s.id))]);
    if (running && s.state !== 'stopping') buttons.push(['Stop', () => act(this.api.dev.stop(s.id))]);
    for (const [label, fn] of buttons) {
      const b = document.createElement('button');
      b.textContent = label;
      b.addEventListener('click', fn);
      q(row, '.acts').append(b);
    }
    row.addEventListener('click', (e) => {
      if (/** @type {HTMLElement} */ (e.target).closest('.acts')) return;
      if (!s) act(this.api.dev.start(script));
      else if (s.state === 'ready' && s.url) this.openUrl(s.url);
      else this.openUrl(devUrl(s.id));
    });
    row.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); } });
    return row;
  }

  /** The sidebar's tab buttons, in order (not the » button). @returns {HTMLElement[]} */
  tabButtons() {
    return [...document.querySelectorAll('.side-tabs [role="tab"]')].map((b) => /** @type {HTMLElement} */ (b));
  }

  /** The section buttons above the tab row. @returns {HTMLElement[]} */
  groupButtons() {
    return [...document.querySelectorAll('.side-groups [data-group]')].map((b) => /** @type {HTMLElement} */ (b));
  }

  /**
   * Hide the Schedule section while Cronsole isn't set up (its tab is still a Ctrl+K "Show Cron" away).
   * @param {boolean} on
   */
  setSchedule(on) {
    this.scheduleOn = on;
    this.markGroups();
  }

  /** Which section is pressed, and only its tabs in the row (the others are out, not overflowed). */
  markGroups() {
    for (const g of this.groupButtons()) {
      g.setAttribute('aria-pressed', String(g.dataset.group === this.group));
      g.hidden = g.dataset.group === 'schedule' && this.scheduleOn === false && this.group !== 'schedule';
    }
    for (const b of this.tabButtons()) b.toggleAttribute('data-out', b.dataset.group !== this.group);
  }

  /** As many of the section's tabs as fit in one row, the rest behind », and the current one always in view. */
  fitTabs() {
    const nav = /** @type {HTMLElement} */ (document.querySelector('.side-tabs'));
    const more = /** @type {HTMLElement} */ (document.getElementById('side-more'));
    this.markGroups();
    for (const b of this.tabButtons()) b.hidden = false;
    const btns = this.tabButtons().filter((b) => !b.hasAttribute('data-out'));
    more.hidden = true;
    if (nav.scrollWidth > nav.clientWidth) {
      more.hidden = false;
      // Hide from the end until the row fits (buttons differ in width when they show names),
      // never the current tab, so one past the fold stays in view.
      const cur = btns.find((b) => b.dataset.panel === this.current);
      for (let i = btns.length - 1; i > 0 && nav.scrollWidth > nav.clientWidth; i--) if (btns[i] !== cur) btns[i].hidden = true;
    }
    this.markMore();
  }

  /** » looks selected when the current tab is behind it, and carries a ! when a hidden tab has a badge. */
  markMore() {
    const more = document.getElementById('side-more');
    if (!more) return;
    const hidden = this.tabButtons().filter((b) => b.hidden && !b.hasAttribute('data-out'));
    more.classList.toggle('has-current', hidden.some((b) => b.dataset.panel === this.current));
    more.querySelector('.tab-badge')?.remove();
    const badged = hidden.filter((b) => b.querySelector('.tab-badge'));
    if (badged.length) {
      const badge = document.createElement('span');
      badge.className = `tab-badge${badged.every((b) => b.querySelector('.tab-badge.work')) ? ' work' : ''}`;
      badge.textContent = '!';
      more.append(badge);
    }
    more.title = `More tabs: ${hidden.map((b) => b.getAttribute('aria-label')).join(', ')}`;
  }

  /** @param {string} name */
  show(name) {
    this.current = name;
    const group = groupOf(name);
    this.lastTab[group] = name;
    const moved = group !== this.group;
    this.group = group;
    for (const btn of this.tabButtons()) {
      btn.setAttribute('aria-selected', String(btn.dataset.panel === name));
    }
    if (moved || this.tabButtons().find((b) => b.dataset.panel === name)?.hidden) this.fitTabs();
    else this.markMore();
    if (this.el.search.value.trim()) return;
    this.el.files.hidden = name !== 'files';
    this.el.bookmarks.hidden = name !== 'bookmarks';
    this.el.recent.hidden = name !== 'recent';
    this.el.news.hidden = name !== 'news';
    this.el.feed.hidden = name !== 'feed';
    this.el.mcp.hidden = name !== 'mcp';
    this.el.cron.hidden = name !== 'cron';
    this.el.git.hidden = name !== 'git';
    this.el.dev.hidden = name !== 'dev';
    this.el.agents.hidden = name !== 'agents';
    this.el.logs.hidden = name !== 'logs';
    this.el.integrations.hidden = name !== 'integrations';
    if (name === 'cron' && !this.cronLoaded) this.loadCron();
    if (name === 'news' && !this.newsLoaded) this.loadNews();
    if (name === 'feed') this.loadFeed();
    if (name === 'git') this.loadGit();
    if (name === 'dev') this.loadDev();
    if (name === 'agents') this.loadAgents();
    if (name === 'logs') this.loadLogs();
    if (name === 'integrations') this.loadIntegrations();
  }

  focusSearch() {
    this.el.search.focus();
    this.el.search.select();
  }

  runSearch() {
    const query = this.el.search.value.trim();
    const res = this.el.results;
    if (!query) {
      res.hidden = true;
      this.show(this.current);
      return;
    }
    this.el.files.hidden = this.el.bookmarks.hidden = this.el.recent.hidden = this.el.mcp.hidden = this.el.cron.hidden = this.el.git.hidden = this.el.dev.hidden = this.el.news.hidden = this.el.feed.hidden = this.el.agents.hidden = this.el.logs.hidden = this.el.integrations.hidden = true;
    res.hidden = false;
    res.replaceChildren();

    const { files, bookmarks: marks, recent } = searchAll({ files: this.fileIndex, bookmarks: this.bookmarkIndex, recent: this.recent }, query);

    if (!files.length && !marks.length && !recent.length) { res.append(note(`Nothing matches "${query}".`)); return; }

    if (files.length) {
      res.append(groupTitle(`Files (${files.length}${files.length === 40 ? '+' : ''})`));
      for (const f of files) {
        const row = this.fileRow(f.node, 0, { tree: false });
        const first = /** @type {HTMLElement} */ (row.firstElementChild);
        const sub = document.createElement('span');
        sub.className = 'sub';
        sub.textContent = f.path.split(' / ').slice(-3, -1).join(' / ');
        first.insertBefore(sub, first.querySelector('.acts'));
        res.append(row);
      }
    }
    if (marks.length) {
      res.append(groupTitle(`Bookmarks (${marks.length})`));
      for (const b of marks) res.append(this.bookmarkRow({ name: b.name, url: b.url }, 0, false));
    }
    if (recent.length) {
      res.append(groupTitle(`Recent (${recent.length})`));
      for (const r of recent) res.append(this.recentRow(r));
    }
  }
}

mixin(Sidebar, CronPanel, AgentsPanel, IntegrationsPanel, BookmarksPanel, LogsPanel);

export { say, toast } from './sidebar-ui.js';
export { rememberFavicon } from './sidebar-bookmarks.js';
