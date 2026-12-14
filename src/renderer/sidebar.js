// The left sidebar: Files (Project Hub's tree), Bookmarks (browser profiles Hub reads,
// plus Houston's own bookmark collections), Recent, and one search box across all three; plus MCP,
// the log of calls agents made to the app's MCP server and the run history; Cron, Cronsole's tasks;
// and News, headlines from the sources settings.json lists.

import { failedTasks, filterTasks, grantLine, runSummary, runUrl, taskPlatforms, taskSummary } from './shared/cronsole.js';
import { diffAreas, gitUrl } from './shared/git.js';
import { devUrl } from './shared/devservers.js';
import { runLogUrl, runStateText } from './shared/runs.js';
import { recentIcon } from './shared/recent.js';
import { pausableTimer, toastMs } from './shared/toast.js';
import { SIDE_GROUPS, groupOf } from './shared/sidegroups.js';
import { STARTERS } from './shared/agents.js';
import { isBrowserSource } from './shared/bookmarks.js';
import { dragRow, dropArea, editInPlace, mk, placesIn, popHead, popMenu, popRow, sourceOf } from './bookmarks.js';
import { pushEntry } from './shared/mcplog.js';
import { explainRequest, logDay, logRow, sessionUrl, transcriptUrl } from './shared/logs.js';
import { hubLabel, resultWord, tabLabel } from './shared/labels.js';
import { IDENTITIES_URL, identityAnchor } from './shared/identities.js';
import { lifecycleText, runningCount, startTitle } from './shared/agents.js';
import { confirmText, pinText, toolDetail } from './shared/integrations.js';
import { absPath, nodeAt, defaultAction, faviconEntry, faviconUrls, fileMenu, flatten, flattenBookmarks, isContainer, orderDots, searchAll, terminalDir } from './shared/tree.js';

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

  /** The Houston collection the Bookmarks tab shows, or null when it shows a browser's bookmarks. */
  collection() {
    const s = this.marks.get();
    if (!s || (this.showBrowsers && isBrowserSource(this.bookmarkSource))) return null;
    return s.collections.find((c) => sourceOf(c.id) === this.bookmarkSource) ?? s.collections[0];
  }

  async loadBookmarks() {
    const tree = this.el.bookmarkTree;
    try {
      if (!this.marks.get()) await this.marks.load();
      if (!this.browserSources && this.showBrowsers) {
        this.browserSources = [];
        this.api.hub.webmarks().then((/** @type {any} */ d) => { this.browserSources = d.sources || []; this.fillSources(); }, () => {});
      }
      this.fillSources();
      if (this.collection()) { this.renderCollection(); return; }
      tree.innerHTML = '<div class="panel-note">Loading bookmarks…</div>';
      const data = await this.api.hub.webmarks(this.bookmarkSource || undefined);
      const roots = data.roots || [];
      this.bookmarkIndex = flattenBookmarks(roots);
      tree.replaceChildren();
      tree.append(note('Read-only: right-click to copy a bookmark or a folder into one of your collections.'));
      for (const r of roots) tree.append(this.bookmarkRow(r, 0, true));
      if (!this.bookmarkIndex.length) tree.append(note('No bookmarks in this source.'));
    } catch (err) {
      tree.replaceChildren();
      tree.append(note(errText(err), true));
    }
  }

  /** The picker button: the collection (or browser) the tab shows, and how many bookmarks it has. */
  fillSources() {
    const c = this.collection();
    const n = c ? flattenBookmarks(c.items).length : 0;
    const browser = this.browserSources?.find((b) => b.id === this.bookmarkSource);
    this.el.source.replaceChildren(
      mk('span', 'bm-pick-icon', c ? '🔖' : '🌐'),
      mk('span', 'bm-pick-name', c ? c.name : browser?.label ?? 'Browser bookmarks'),
      mk('span', 'bm-pick-sub', c ? String(n) : 'read-only'),
    );
    this.el.source.title = c ? `${c.name}: ${n} bookmark${n === 1 ? '' : 's'}. Switch collection, or make a new one` : 'Switch to one of your collections, or make a new one';
    if (this.el.sources.matches(':popover-open')) this.renderSources();
  }

  /** The picker's menu: your collections (✎ rename, × delete), the browsers' bookmarks, and ＋ New collection at the bottom. */
  renderSources() {
    const pop = this.el.sources;
    const cols = this.marks.get()?.collections ?? [];
    const cur = this.collection();
    const pick = (/** @type {string} */ src) => { pop.hidePopover(); this.showSource(src); };
    const parts = [popHead('Your collections', String(cols.length))];
    for (const c of cols) {
      const n = flattenBookmarks(c.items).length;
      const current = c.id === cur?.id;
      const rename = mk('button', 'sm-x', '✎');
      rename.title = `Rename ${c.name}`;
      const right = [...(current ? [mk('span', 'sm-pill', 'showing')] : []), rename];
      if (cols.length > 1) {
        // Delete takes two clicks: the first arms it and says how much goes.
        const x = mk('button', 'sm-x', '×');
        x.title = `Delete ${c.name} and its ${n} bookmark${n === 1 ? '' : 's'}`;
        x.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (!x.classList.contains('armed')) { x.classList.add('armed'); x.textContent = n ? `Delete ${n}` : 'Delete'; return; }
          if ((await this.marks.do({ op: 'removeCollection', collection: c.id })) && current) this.showSource(sourceOf(/** @type {any} */ (this.marks.get()).collections[0].id));
        });
        right.push(x);
      }
      const row = popRow({
        icon: current ? '📂' : '🗂', name: c.name, sub: `${n} bookmark${n === 1 ? '' : 's'}`, current, right,
        onPick: () => (current ? pop.hidePopover() : pick(sourceOf(c.id))),
      });
      rename.addEventListener('click', (e) => {
        e.stopPropagation();
        editInPlace(q(row, '.sm-item'), c.name, (v) => this.marks.do({ op: 'renameCollection', collection: c.id, name: v }), 'Collection name');
      });
      parts.push(row);
    }
    if (this.showBrowsers && this.browserSources?.length) {
      parts.push(mk('div', 'sm-sep'), popHead('Browsers', 'read-only'));
      for (const b of this.browserSources) {
        const current = !cur && b.id === this.bookmarkSource;
        parts.push(popRow({
          icon: '🌐', name: b.label, sub: 'Right-click to copy into a collection', current,
          right: current ? [mk('span', 'sm-pill', 'showing')] : [],
          onPick: () => (current ? pop.hidePopover() : pick(b.id)),
        }));
      }
    }
    // ＋ New collection: the button turns into a name field; Enter makes it and shows it.
    const add = mk('button', 'sm-add');
    add.append(mk('span', 'sm-plus', '＋'), mk('span', '', 'New collection…'));
    add.title = 'A new, empty collection of your own: Work, Research, Reading…';
    add.addEventListener('click', () => editInPlace(add, '', async (name) => {
      const out = await this.marks.do({ op: 'addCollection', name });
      if (out?.id) pick(sourceOf(out.id));
    }, 'Name of the new collection'));
    parts.push(add, mk('div', 'sm-foot', this.showBrowsers ? 'Ctrl+Shift+O opens the bookmark manager' : 'Browser bookmarks are off: Settings › Browser'));
    pop.replaceChildren(...parts);
  }

  /** ⋯: what can be done with what the tab shows, and the bookmark manager. */
  renderActions() {
    const pop = this.el.actions;
    const c = this.collection();
    const cols = this.marks.get()?.collections ?? [];
    const run = (/** @type {() => unknown} */ fn) => () => { pop.hidePopover(); fn(); };
    const parts = [];
    if (c) {
      const n = flattenBookmarks(c.items).length;
      /** @type {string[]} */
      const folders = [];
      const walk = (/** @type {any[]} */ l) => { for (const x of l) if (x.children) { folders.push(x.id); walk(x.children); } };
      walk(c.items);
      parts.push(popHead(c.name, `${n} bookmark${n === 1 ? '' : 's'}`));
      parts.push(popRow({ icon: '☆', name: 'Bookmark this page', sub: 'The tab you have open, into this collection', hint: 'Ctrl+D', onPick: run(() => this.bookmarkPage?.({ collection: c.id, folder: '' })) }));
      parts.push(popRow({ icon: '📁', name: 'New folder', sub: `At the top of ${c.name}`, onPick: run(() => this.newFolder(c.id)) }));
      if (folders.length) {
        parts.push(popRow({ icon: '⊞', name: 'Expand all folders', sub: `${folders.length} folder${folders.length === 1 ? '' : 's'}`, onPick: run(() => { for (const id of folders) this.openFolders.add(id); this.renderCollection(); }) }));
        parts.push(popRow({ icon: '⊟', name: 'Collapse all folders', onPick: run(() => { this.openFolders.clear(); this.renderCollection(); }) }));
      }
      parts.push(mk('div', 'sm-sep'));
      parts.push(popRow({
        icon: '✎', name: 'Rename collection', sub: c.name,
        onPick: (b) => editInPlace(b, c.name, (v) => this.marks.do({ op: 'renameCollection', collection: c.id, name: v }), 'Collection name'),
      }));
      if (cols.length > 1) {
        let armed = false;
        parts.push(popRow({
          icon: '🗑', name: 'Delete collection', sub: `${c.name} and its ${n} bookmark${n === 1 ? '' : 's'}`, danger: true,
          onPick: async (b) => {
            if (!armed) { armed = true; q(b, '.sm-name').textContent = 'Click again to delete'; b.classList.add('armed'); return; }
            pop.hidePopover();
            if (await this.marks.do({ op: 'removeCollection', collection: c.id })) this.showSource(sourceOf(/** @type {any} */ (this.marks.get()).collections[0].id));
          },
        }));
      }
    } else {
      const label = this.browserSources?.find((b) => b.id === this.bookmarkSource)?.label ?? 'Browser bookmarks';
      parts.push(popHead(label, 'read-only'));
      for (const x of cols.slice(0, 20)) {
        parts.push(popRow({
          icon: '⇢', name: `Copy all to ${x.name}`, sub: 'A copy: the browser keeps its own',
          onPick: run(async () => {
            const data = await this.api.hub.webmarks(this.bookmarkSource || undefined).catch(() => null);
            if (data && (await this.marks.do({ op: 'import', collection: x.id, nodes: data.roots || [] }))) toast(`Copied into "${x.name}"`);
          }),
        }));
      }
    }
    parts.push(mk('div', 'sm-sep'));
    parts.push(popRow({ icon: '🔖', name: 'Bookmark manager', sub: 'Search, move and organise everything', hint: 'Ctrl+Shift+O', onPick: run(() => this.openManager?.(c ? { collection: c.id } : undefined)) }));
    parts.push(mk('div', 'sm-foot', c ? 'Drag to reorder or into a folder · right-click a bookmark for more' : 'Right-click a bookmark or folder to copy just that'));
    pop.replaceChildren(...parts);
  }

  /** A new folder at the top level of a collection, its name ready to type. @param {string} collection */
  async newFolder(collection) {
    const out = await this.marks.do({ op: 'addFolder', collection, name: 'New folder' });
    const made = out?.id && this.el.bookmarkTree.querySelector(`[data-id="${out.id}"] .name`);
    if (made) editInPlace(/** @type {HTMLElement} */ (made), 'New folder', (v) => this.marks.do({ op: 'rename', id: /** @type {string} */ (out?.id), name: v }));
  }

  /** The open collection, editable: drag to reorder or into folders, right-click or F2 and Del to change. */
  renderCollection() {
    const c = this.collection();
    if (!c) return;
    const tree = this.el.bookmarkTree;
    this.bookmarkIndex = flattenBookmarks(c.items);
    tree.replaceChildren(...placesIn(c.items, c.id, '').map((x) => this.markRow(x.node, 0, x.place)));
    rovingTree(tree, 'Bookmarks');
    if (!c.items.length) tree.append(note("Nothing here yet. ☆ in the address bar adds the page you're on, ⋯ above makes a folder or another collection, and a browser's bookmarks can be copied in from the dropdown."));
  }

  /**
   * One row of a collection: a link or a folder, draggable, with its own menu.
   * @param {import('./shared/bookmarks.js').BNode} n
   * @param {number} depth
   * @param {{ collection: string, folder: string, next: string }} place
   */
  markRow(n, depth, place) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'row';
    row.tabIndex = -1;
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', String(depth + 1));
    row.dataset.id = n.id;
    row.style.paddingLeft = `${8 + depth * 14}px`;
    const folder = 'children' in n;
    const open = folder && this.openFolders.has(n.id);
    if (folder) row.setAttribute('aria-expanded', String(open));
    row.innerHTML = `<span class="caret">${folder ? (open ? '▾' : '▸') : ''}</span><span class="icon">${folder ? '📁' : '🔖'}</span><span class="name"></span>`;
    q(row, '.name').textContent = n.name;
    row.title = 'url' in n ? `${n.name}\n${n.url}` : n.name;
    if ('url' in n) q(row, '.icon').replaceWith(this.favicon(n.url));
    wrap.append(row);
    dragRow(row, n, place, (op) => this.marks.do(op));
    const rename = () => editInPlace(q(row, '.name'), n.name, (v) => this.marks.do({ op: 'rename', id: n.id, name: v }));
    if ('children' in n) {
      const kids = document.createElement('div');
      kids.setAttribute('role', 'group');
      kids.hidden = !open;
      if (open) kids.append(...placesIn(n.children, place.collection, n.id).map((x) => this.markRow(x.node, depth + 1, x.place)));
      wrap.append(kids);
      row.addEventListener('click', () => {
        if (this.openFolders.has(n.id)) this.openFolders.delete(n.id); else this.openFolders.add(n.id);
        this.renderCollection();
        /** @type {HTMLElement | null} */ (this.el.bookmarkTree.querySelector(`[data-id="${n.id}"]`))?.focus();
      });
    } else {
      const url = n.url;
      row.addEventListener('click', (e) => this.openUrl(url, { background: e.ctrlKey }));
      row.addEventListener('auxclick', (e) => { if (e.button === 1) this.openUrl(url, { background: true }); });
    }
    row.addEventListener('contextmenu', (e) => this.markMenu(e, n, place, row));
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); }
      if (folder && ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open))) row.click();
      if (e.key === 'F2') rename();
      if (e.key === 'Delete') this.deleteMark(n, place);
    });
    return wrap;
  }

  /** @param {string} url */
  favicon(url) {
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.textContent = '🔖';
    const tries = faviconUrls(url, knownFavicons());
    const img = document.createElement('img');
    img.className = 'favicon';
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onload = () => icon.replaceChildren(img);
    img.onerror = () => { if (tries.length) img.src = /** @type {string} */ (tries.shift()); };
    img.onerror(new Event('error'));
    return icon;
  }

  /**
   * @param {import('./shared/bookmarks.js').BNode} n
   * @param {{ collection: string, folder: string, next: string }} place
   */
  async deleteMark(n, place) {
    if ('children' in n && n.children.length) {
      const k = flattenBookmarks(n.children).length;
      const ok = await this.api.menu([{ id: 'yes', label: `Delete "${n.name}" and the ${k} bookmark${k === 1 ? '' : 's'} in it` }]);
      if (ok !== 'yes') return;
    }
    this.marks.remove([{ id: n.id, ...place, node: n }]);
  }

  /**
   * Right-click on a collection's row.
   * @param {MouseEvent} e
   * @param {import('./shared/bookmarks.js').BNode} n
   * @param {{ collection: string, folder: string, next: string }} place
   * @param {HTMLElement} row
   */
  async markMenu(e, n, place, row) {
    e.preventDefault();
    const link = 'url' in n;
    const web = link && /^https?:/i.test(n.url);
    const picked = await this.api.menu([
      ...(link ? [
        { id: 'open', label: 'Open in new tab' },
        { id: 'background', label: 'Open in background tab' },
        ...(web ? [{ id: 'external', label: 'Open in default browser' }] : []),
        { id: 'copy', label: 'Copy address' },
        '-',
      ] : []),
      { id: 'rename', label: 'Rename…' },
      ...(link ? [{ id: 'url', label: 'Edit address…' }] : []),
      { id: 'folder', label: link ? 'New folder here' : 'New folder inside' },
      { id: 'manage', label: 'Show in bookmark manager' },
      '-',
      { id: 'delete', label: 'Delete' },
    ]);
    if ('url' in n) {
      if (picked === 'open' || picked === 'background') this.openUrl(n.url, { background: picked === 'background' });
      if (picked === 'external') this.api.tabs.openExternal(n.url);
      if (picked === 'copy') copy(n.url);
      if (picked === 'url') {
        const label = q(row, '.name');
        const was = label.textContent;
        label.textContent = n.url;
        editInPlace(label, n.url, (v) => this.marks.do({ op: 'setUrl', id: n.id, url: v }), 'Address');
        label.textContent = was;
      }
    }
    if (picked === 'rename') editInPlace(q(row, '.name'), n.name, (v) => this.marks.do({ op: 'rename', id: n.id, name: v }));
    if (picked === 'folder') {
      const inside = !link;
      const out = await this.marks.do({ op: 'addFolder', collection: place.collection, folder: inside ? n.id : place.folder, before: inside ? undefined : place.next, name: 'New folder' });
      if (inside) this.openFolders.add(n.id);
      this.renderCollection();
      const made = out?.id && this.el.bookmarkTree.querySelector(`[data-id="${out.id}"] .name`);
      if (made) editInPlace(/** @type {HTMLElement} */ (made), 'New folder', (v) => this.marks.do({ op: 'rename', id: /** @type {string} */ (out?.id), name: v }));
    }
    if (picked === 'manage') this.openManager?.({ collection: place.collection, folder: link ? place.folder : n.id });
    if (picked === 'delete') this.deleteMark(n, place);
  }

  /** Settings turned the browsers' bookmarks on or off: list them again, or drop them. @param {boolean} on */
  setShowBrowsers(on) {
    this.showBrowsers = on;
    this.browserSources = null;
    this.loadBookmarks();
  }

  /** @param {string} source */
  showSource(source) {
    this.bookmarkSource = source;
    this.api.saveLayout({ bookmarkSource: source });
    this.loadBookmarks();
  }

  /**
   * A browser's bookmark (read-only): open it, or copy it into a collection.
   * @param {{ name: string, url?: string, children?: any[] }} n
   * @param {number} depth
   * @param {boolean} open
   */
  bookmarkRow(n, depth, open) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'row';
    row.tabIndex = 0;
    row.style.paddingLeft = `${8 + depth * 14}px`;
    const folder = !n.url;
    row.innerHTML = `<span class="caret">${folder ? (open ? '▾' : '▸') : ''}</span><span class="icon">${folder ? '📁' : '🔖'}</span><span class="name"></span>`;
    q(row, '.name').textContent = n.name || n.url || '';
    row.title = n.url || n.name;
    if (!folder) q(row, '.icon').replaceWith(this.favicon(n.url || ''));
    wrap.append(row);
    if (folder) {
      const kids = document.createElement('div');
      kids.hidden = !open;
      let built = false;
      const build = () => {
        if (built) return;
        built = true;
        for (const c of n.children || []) kids.append(this.bookmarkRow(c, depth + 1, false));
      };
      if (open) build();
      wrap.append(kids);
      row.addEventListener('click', () => {
        build();
        kids.hidden = !kids.hidden;
        q(row, '.caret').textContent = kids.hidden ? '▸' : '▾';
      });
      row.addEventListener('contextmenu', (e) => this.linkMenu(e, '', n));
    } else {
      row.addEventListener('click', (e) => this.openUrl(/** @type {string} */ (n.url), { background: e.ctrlKey }));
      row.addEventListener('auxclick', (e) => { if (e.button === 1) this.openUrl(/** @type {string} */ (n.url), { background: true }); });
      row.addEventListener('contextmenu', (e) => this.linkMenu(e, /** @type {string} */ (n.url), n));
    }
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
    return wrap;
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

  /**
   * New agent (HOU-UX-001): pick what it runs, a name and a folder; the plan below says in words
   * what it will be able to do; Create makes the identity, its grants and activates it, and starts
   * it when the folder is this workspace's. Main checks everything again.
   */
  async newAgent() {
    const dlg = /** @type {HTMLDialogElement} */ (document.getElementById('new-agent'));
    const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
    const [backend, name, folder, plan, problem, create, starter] = ['new-agent-backend', 'new-agent-name', 'new-agent-folder', 'new-agent-plan', 'new-agent-problem', 'new-agent-create', 'new-agent-starter'].map($);
    // What kind of project: the hosts it needs past the folder and the CLI's own (HOU-PRODUCT-007).
    starter.replaceChildren(...STARTERS.map((s) => new Option(s.label, s.id)));
    let first;
    try { first = await this.api.agents.plan({}); } catch (err) { toast(errText(err), null, { error: true }); return; }
    backend.replaceChildren(new Option('A plain shell (cmd)', ''), ...first.backends.map((/** @type {any} */ b) => {
      const o = new Option(`${b.displayName}${b.installed ? '' : ' (not installed)'}`, b.name);
      o.disabled = !b.installed;
      return o;
    }));
    backend.value = first.backends.find((/** @type {any} */ b) => b.installed)?.name ?? '';
    name.value = '';
    folder.value = first.folder;
    const workspaceFolder = first.folder;
    const draft = () => ({ name: name.value || (backend.selectedOptions[0]?.textContent ?? '').replace(/ \(.*\)$/, ''), folder: folder.value, backend: backend.value, starter: starter.value });
    const refresh = async () => {
      const r = await this.api.agents.plan(draft());
      plan.replaceChildren(...(r.plan?.grants ?? []).map((/** @type {any} */ g) => Object.assign(document.createElement('li'), { textContent: g.words })));
      if (r.plan?.signIn) plan.append(Object.assign(document.createElement('li'), { textContent: `First time: ${r.plan.signIn}` }));
      problem.textContent = r.problem;
      create.disabled = Boolean(r.problem);
      create.textContent = folder.value && folder.value === workspaceFolder ? 'Create and start' : 'Create';
    };
    name.placeholder = draft().name;
    name.oninput = refresh;
    backend.onchange = () => { name.placeholder = draft().name; refresh(); };
    starter.onchange = refresh;
    $('new-agent-pick').onclick = async () => { const f = await this.api.agents.pickFolder(); if (f) { folder.value = f; refresh(); } };
    $('new-agent-close').onclick = $('new-agent-cancel').onclick = () => dlg.close();
    $('new-agent-form').onsubmit = async (/** @type {SubmitEvent} */ e) => {
      e.preventDefault();
      create.disabled = true;
      try {
        const made = await this.api.agents.create(draft());
        dlg.close();
        say(`Made ${made.id}.`);
        await this.loadAgents();
        if (folder.value === workspaceFolder) this.focusTerminal((await this.api.agents.start(made.id)).terminal);
      } catch (err) {
        problem.textContent = errText(err);
        create.disabled = false;
      }
    };
    await refresh();
    dlg.showModal();
    name.focus();
  }

  /**
   * The Agents tab: each identity that could run, what it runs, and its sessions. Start opens a
   * contained session in the workspace's folder as a terminal tab; the Core says yes or why not.
   */
  async loadAgents() {
    const host = this.el.agentsList;
    let info;
    try {
      info = await this.api.agents.info();
    } catch (err) {
      info = { error: errText(err) };
    }
    host.replaceChildren();
    this.el.agentsFolder.textContent = info.folder ? baseName(info.folder) : '';
    this.el.agentsFolder.title = info.folder ? `Sessions start in ${info.folder}` : '';
    if (info.error) { host.append(note(info.error, true)); return; }
    // The list isn't a live region (HOU-UX-007): a change in how many run is said once instead.
    const running = runningCount(info.rows);
    if (this.agentsRunning !== undefined && running !== this.agentsRunning) say(`Agents: ${running} running`);
    this.agentsRunning = running;
    if (!info.rows.length) {
      host.append(note('No agents yet. New agent makes one that may work in one folder, and starts it.'), button('New agent', 'Make an agent identity that may work in one folder', () => this.newAgent()));
      return;
    }
    if (!info.folder) host.append(note('This workspace has no folder, so no session can start here.'), chooseWorkspace());
    /** @param {Promise<unknown>} p */
    const act = (p) => p.catch((err) => toast(errText(err), null, { error: true }));
    const open = (/** @type {Promise<{ terminal: number }>} */ p) => act(p.then((r) => this.focusTerminal(r.terminal)));
    for (const r of /** @type {import('./shared/agents.js').AgentRow[]} */ (info.rows)) {
      const row = document.createElement('div');
      row.className = `row dev-server ${r.sessions.length ? 'ready' : r.canStart ? 'idle' : 'exited'}`;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
      q(row, '.icon').textContent = r.sessions.length ? '●' : r.canStart ? '▷' : '■';
      q(row, '.name').textContent = r.name;
      // Broad access is its own badge, on a draft or suspended row too, not text a `why` replaces (HOU-UX-005).
      if (r.broad) {
        const badge = document.createElement('span');
        badge.className = 'badge broad';
        badge.textContent = 'BROAD ACCESS';
        badge.title = 'Unconfined: it runs on this PC with your own permissions, and nothing contains it';
        q(row, '.name').after(badge);
      }
      q(row, '.sub').textContent = [r.why || r.label, r.overdue ? 'review overdue' : ''].filter(Boolean).join(' · ');
      row.title = [r.id, r.what, r.why, r.signIn && `First time: ${r.signIn}`, `Review: ${r.review}`].filter(Boolean).join('\n');
      if (r.canStart && info.folder) {
        const b = document.createElement('button');
        b.textContent = 'Start';
        b.className = 'primary';
        b.title = startTitle(r, info.folder);
        b.addEventListener('click', () => { b.disabled = true; open(this.api.agents.start(r.id)).finally(() => { b.disabled = false; }); });
        q(row, '.acts').append(b);
      }
      // Lifecycle (H5). The Core checks each move; suspending or retiring ends the identity's sessions.
      // Start and Suspend or Activate stay in sight; Reviewed, Details and the final Retire sit behind … (HOU-UX-005, HOU-UX-006).
      const says = lifecycleText(r);
      const flip = r.status === 'active' ? button('Suspend', says.suspend, () => act(this.api.agents.lifecycle(r.id, 'suspend')))
        : button('Activate', 'Let it start sessions', () => act(this.api.agents.lifecycle(r.id, 'activate')));
      const more = button('…', `More for ${r.name}: Reviewed, Details, Retire`, () => this.agentMenu(r, row, says, act));
      more.setAttribute('aria-haspopup', 'menu');
      for (const b of [flip, more]) b.classList.add('primary');
      q(row, '.acts').append(flip, more);
      host.append(row);
      // Each session, then its sub-agents' under it, deeper ones further in (HOU-AIMCP-011).
      for (const s of r.sessions.flatMap((/** @type {any} */ x) => [{ ...x, depth: 0 }, ...x.children])) {
        const sub = document.createElement('div');
        sub.className = 'row dev-server ready';
        sub.style.paddingLeft = `${26 + 14 * s.depth}px`;
        sub.innerHTML = '<span class="icon">↳</span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
        const ends = s.endsAt ? new Date(s.endsAt).toLocaleTimeString() : '';
        q(sub, '.name').textContent = s.depth ? s.identity.replace(/^local:/, '') : baseName(s.workspace);
        q(sub, '.sub').textContent = s.depth ? `sub-agent${ends ? ` · ends by ${ends}, with its parent` : ''}` : `since ${new Date(s.startedAt).toLocaleTimeString()}`;
        sub.title = [s.id, s.depth ? `sub-agent ${s.identity}, started by session ${s.parent}` : '', s.workspace, `Started ${new Date(s.startedAt).toLocaleString()}`, ends && `Ends by ${new Date(s.endsAt).toLocaleString()} at the latest`].filter(Boolean).join('\n');
        /** @type {[string, () => void][]} */
        const buttons = [[s.shown ? 'Show' : 'Open', () => open(this.api.agents.open(s.id))], ['Timeline', () => this.openUrl(sessionUrl(s.id))], ['Stop', () => act(this.api.agents.stop(s.id))]];
        for (const [label, fn] of buttons) {
          const b = document.createElement('button');
          b.textContent = label;
          b.addEventListener('click', fn);
          q(sub, '.acts').append(b);
        }
        host.append(sub);
      }
    }
  }

  /**
   * An Agents row's … menu. Retire is final, so it asks in a sentence under the row, like Integrations (HOU-UX-013).
   * @param {import('./shared/agents.js').AgentRow} r
   * @param {HTMLElement} row
   * @param {ReturnType<typeof lifecycleText>} says
   * @param {(p: Promise<unknown>) => void} act
   */
  async agentMenu(r, row, says, act) {
    const picked = await this.api.menu([
      { id: 'review', label: `Mark reviewed: due again in 90 days (now: ${r.review})` },
      { id: 'details', label: 'Open in the Identity Center' },
      '-',
      { id: 'retire', label: `Retire… (${says.retire.replace(/^Final: /, '')})` },
    ]);
    if (picked === 'review') act(this.api.agents.lifecycle(r.id, 'review'));
    if (picked === 'details') this.openUrl(`${IDENTITIES_URL}#${identityAnchor(r.id)}`);
    if (picked === 'retire') askInline(row, 'Retire', says.retire, says.retireAsk, () => act(this.api.agents.lifecycle(r.id, 'retire')));
  }

  /**
   * The Integrations tab: the gateway's MCP servers, with the full command or address and the
   * tools a pin would serve; the vault's secret names; the agent backends. Install, pin, disable
   * and remove go to the Core by name, as do deleting a secret and revoking a standing grant; the
   * ones that can't be undone take a second click. Registering a server and setting a secret are `ctl`'s.
   */
  async loadIntegrations() {
    let info;
    try {
      info = await this.api.integrations.info();
    } catch (err) {
      info = { error: errText(err) };
    }
    const outer = this.el.integrationsList;
    outer.replaceChildren();
    if (info.error) { outer.append(note(info.error, true)); return; }
    // Each group folds under its heading; what's folded stays folded across reloads.
    const folded = (this.foldedGroups ??= new Set());
    /** @type {HTMLElement} */
    let host = outer;
    /** @param {string} key @param {string} title */
    const group = (key, title) => {
      const d = document.createElement('details');
      d.className = 'fold';
      d.open = !folded.has(key);
      d.addEventListener('toggle', () => { if (d.open) folded.delete(key); else folded.add(key); });
      const s = document.createElement('summary');
      s.className = 'group-title';
      s.textContent = title;
      d.append(s);
      outer.append(d);
      host = d;
    };
    // The unconfined count is in the heading, so folding the list never hides that one runs outside a container.
    const unconfined = info.servers.filter((/** @type {any} */ r) => /unconfined/.test(r.where)).length;
    group('servers', `MCP servers (${info.servers.length}${unconfined ? `, ⚠ ${unconfined} unconfined` : ''})`);
    if (!info.servers.length) host.append(note('None registered. Add one with npm run ctl -- mcp.add (core/README.md, MCP gateway); Houston adds its own when the Core is running.'));
    for (const r of /** @type {import('./shared/integrations.js').ServerRow[]} */ (info.servers)) {
      const row = line(r.tone, '10px', r.icon, r.name, r.sub, [`${r.name} · ${r.where} · ${r.state.replace('_', ' ')}`, `Runs: ${r.runs}`, ...r.env].join('\n'));
      for (const a of r.actions) {
        const run = () => {
          const all = [...row.querySelectorAll('button')];
          all.forEach((b) => { b.disabled = true; });
          if (a.act === 'install') toast(`Reading ${r.name}'s tools…`);
          const call = a.act === 'pin' ? this.api.integrations.pin(r.name, r.hash) : this.api.integrations[a.act](r.name);
          call.then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => { toast(errText(err), null, { error: true }); all.forEach((b) => { b.disabled = false; }); });
        };
        q(row, '.acts').append(a.act === 'remove' ? confirmInline(row, a.label, a.title, confirmText({ kind: 'server', name: r.name }), run) : button(a.label, a.title, run));
      }
      // Its next step stays in view without hover (HOU-UX-006).
      /** @type {HTMLElement | null} */ (q(row, '.acts').firstElementChild)?.classList.add('primary');
      host.append(row);
      // What a pin allows, where the tools wait to be read (HOU-UX-013).
      if (r.tools.length && r.actions.some((a) => a.act === 'pin')) host.append(note(pinText(r.tools.length)));
      // What it runs, always in view before it first runs.
      host.append(line('idle', '26px', '›', r.where, r.runs, [r.runs, ...r.env].join('\n')));
      if (r.tools.length) {
        // Open while a pin waits on them, so what a pin would serve is read before it's served;
        // folded otherwise, and a click on the server's row opens it.
        const tools = document.createElement('details');
        tools.className = 'fold';
        tools.open = r.showTools;
        row.addEventListener('click', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('button')) tools.open = !tools.open; });
        const s = document.createElement('summary');
        s.className = 'fold-tools';
        s.textContent = `${r.tools.length} tool${r.tools.length === 1 ? '' : 's'}`;
        tools.append(s);
        for (const t of r.tools) {
          // A tool's row clips its description; a click (or Enter) shows it whole with its input schema, as text.
          const tl = line('idle', '26px', '·', t.name, (t.description ?? '').split('\n')[0], t.description ?? '');
          const detail = document.createElement('pre');
          detail.className = 'log-detail';
          detail.hidden = true;
          detail.textContent = toolDetail(t);
          tl.tabIndex = 0;
          tl.setAttribute('role', 'button');
          tl.setAttribute('aria-expanded', 'false');
          const flip = () => { detail.hidden = !detail.hidden; tl.setAttribute('aria-expanded', String(!detail.hidden)); };
          tl.addEventListener('click', flip);
          tl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
          tools.append(tl, detail);
        }
        host.append(tools);
      }
    }

    group('secrets', `Secrets (${info.secrets.length})`);
    if (!info.secrets.length) host.append(note('The vault is empty. Set one with npm run ctl -- secret.set name=<name>, which reads the value from stdin. Values never come back out.'));
    for (const s of info.secrets) {
      const row = line('idle', '10px', '🔑', s.name, s.sub, `${s.name}\nA server gets it only with a secret:${s.name} use grant.`);
      q(row, '.acts').append(confirmInline(row, 'Delete', `Delete ${s.name} from the vault for good`, confirmText({ kind: 'secret', name: s.name, servers: info.servers }), () => {
        this.api.integrations.deleteSecret(s.name).then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
      }));
      host.append(row);
    }

    // Standing grants (H4): what scheduled tasks run under. Stop All pauses them all; Resume brings one back.
    if (info.standing) {
      group('standing', `Standing grants (${info.standing.length})`);
      if (!info.standing.length) host.append(note('None. A scheduled task runs contained under one with harness run --grant <id>; make one with npm run ctl -- standing.create (core/README.md, Standing grants).'));
      for (const g of info.standing) {
        const row = line(g.tone, '10px', g.icon, g.id, g.sub, g.title);
        for (const a of g.actions) {
          const run = () => {
            const call = this.api.integrations[`${a.act}Grant`](g.id);
            call.then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
          };
          q(row, '.acts').append(a.act === 'revoke' ? confirmInline(row, a.label, a.title, confirmText({ kind: 'standing', id: g.id }), run) : button(a.label, a.title, run));
        }
        host.append(row);
      }
    }

    // Profile memory (H6): what agents proposed, waiting for review. Only approved items are served.
    if (info.memory) {
      group('memory', `Memory (${info.memory.waiting.length} waiting, ${info.memory.approved} approved)`);
      if (!info.memory.waiting.length) host.append(note('Nothing waiting. An agent with a memory:<profile> write grant proposes items with harness.remember; they wait here until you approve them.'));
      for (const m of info.memory.waiting) {
        const row = line('idle', '10px', '🧠', m.text, m.sub, m.title);
        for (const [decision, label, title] of [['approve', 'Approve', 'Serve it to sessions with a memory read grant'], ['reject', 'Reject', 'Keep it out of every session']]) {
          q(row, '.acts').append(button(label, title, () => {
            this.api.integrations.reviewMemory(m.id, decision).then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
          }));
        }
        host.append(row);
      }
    }

    // Local model runtimes (H6): found on this machine now; a session reaches one through its own relay.
    if (info.runtimes) {
      group('runtimes', `Local models (${info.runtimes.length})`);
      if (!info.runtimes.length) host.append(note('None answering. Houston looks for Ollama, LM Studio, llama.cpp, KoboldCpp and vLLM on their usual ports.'));
      for (const r of info.runtimes) host.append(line('idle', '10px', '🖥', r.name, r.sub, r.title));
    }

    group('backends', `Agent backends (${info.backends.length})`);
    for (const b of info.backends) host.append(line(b.installed ? 'ready' : 'exited', '10px', b.installed ? '●' : '○', b.name, b.sub, b.title));
  }

  /**
   * The Logs tab: the Core's audit events, newest first, for the identity, session and decision
   * picked. A click shows an event whole; Only this session filters to its session.
   */
  async loadLogs() {
    const host = this.el.logsList;
    const pick = (/** @type {string} */ f) => /** @type {HTMLSelectElement} */ (document.getElementById(`logs-${f}`));
    const filter = { identity: pick('identity').value, session: pick('session').value, result: pick('result').value };
    let r;
    try {
      r = await this.api.logs.query(filter);
    } catch (err) {
      r = { error: errText(err) };
    }
    host.replaceChildren();
    if (r.error) { host.append(note(r.error, true)); return; }
    // The choices come back with every answer; keep what's picked, even if it scrolled out.
    /** @param {HTMLSelectElement} sel @param {{ id: string, label: string }[]} options */
    const fill = (sel, options) => {
      const keep = sel.value;
      sel.replaceChildren(sel.options[0]);
      for (const o of options) sel.append(new Option(o.label, o.id));
      if (keep && !options.some((o) => o.id === keep)) sel.append(new Option(keep, keep));
      sel.value = keep;
    };
    fill(pick('identity'), r.identities.map((/** @type {any} */ i) => ({ id: i.id, label: i.name ? `${i.name} (${i.id})` : i.id })));
    fill(pick('session'), r.sessions);
    // What's narrowing the list, in words, with one way back to all of it.
    const active = ['identity', 'session', 'result'].map(pick).filter((s) => s.value);
    if (active.length) {
      const bar = note(`Only ${active.map((s) => s.selectedOptions[0]?.textContent).join(' · ')}`);
      bar.append(' ', button('Clear', 'Show every event again', () => { for (const s of active) s.value = ''; this.loadLogs(); }));
      host.append(bar);
    }
    if (!r.events.length) { host.append(note('Nothing in the audit log matches.')); return; }
    if (r.truncated) host.append(note(`The newest ${r.events.length}; narrow the filters for older ones.`));
    let day = '';
    for (const e of r.events) {
      if (logDay(e.time) !== day) { day = logDay(e.time); host.append(groupTitle(day)); }
      const v = logRow(e);
      const row = document.createElement('div');
      row.className = `row log ${v.result}`;
      row.tabIndex = 0;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
      q(row, '.icon').textContent = v.icon;
      q(row, '.icon').setAttribute('aria-hidden', 'true');
      q(row, '.name').textContent = v.name;
      if (resultWord(v.result)) {
        // Beside the name, not in it: its text stays the event type.
        const sr = document.createElement('span');
        sr.className = 'sr-only';
        sr.textContent = `${resultWord(v.result)}: `;
        q(row, '.name').before(sr);
      }
      q(row, '.sub').textContent = v.sub;
      row.title = v.title;
      if (e.session_id && (e.type === 'session.start' || e.type === 'session.end')) {
        const b = document.createElement('button');
        b.textContent = 'Transcript';
        b.className = 'primary';
        b.title = 'What the session printed, secrets redacted, in a tab';
        b.addEventListener('click', (ev) => { ev.stopPropagation(); this.openUrl(transcriptUrl(e.session_id)); });
        q(row, '.acts').append(b);
      }
      // Every event of a session: its timeline, all of them in order (HOU-AIMCP-005).
      if (e.session_id) q(row, '.acts').append(button('Timeline', 'Every event of this session in order, in a tab', () => this.openUrl(sessionUrl(e.session_id))));
      // Why it was denied or asked, and the grant that would change it, under the row (HOU-AIMCP-006).
      const ask = explainRequest(e);
      if (ask) {
        const b = document.createElement('button');
        b.textContent = 'Why?';
        b.title = 'What decided this, and what grant would change it';
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.api.logs.explain(ask).then((/** @type {any} */ x) => {
            const why = note([`${x.decision}: ${x.reasons.join('; ')}${x.grants.length ? ` (${x.grants.map((/** @type {any} */ g) => g.resource ?? g.id).join(', ')})` : ''}`, x.fix ?? ''].filter(Boolean).join('\n'));
            why.classList.add('log-why');
            row.nextElementSibling?.classList.contains('log-why') ? row.nextElementSibling.replaceWith(why) : row.after(why);
            say(why.textContent ?? '');
          }, (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
        });
        q(row, '.acts').append(b);
      }
      if (e.session_id && !filter.session) {
        const b = document.createElement('button');
        b.textContent = 'Only this session';
        b.addEventListener('click', (ev) => { ev.stopPropagation(); pick('session').value = e.session_id; this.loadLogs(); });
        q(row, '.acts').append(b);
      }
      /** @type {HTMLElement | null} */
      let detail = null;
      // A row that opens its event below it says so (HOU-UX-006).
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', 'false');
      row.addEventListener('click', () => {
        if (detail) { detail.remove(); detail = null; row.setAttribute('aria-expanded', 'false'); return; }
        detail = document.createElement('pre');
        detail.className = 'log-detail';
        detail.textContent = JSON.stringify(e, null, 2);
        row.after(detail);
        row.setAttribute('aria-expanded', 'true');
      });
      row.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === row) { ev.preventDefault(); row.click(); } });
      host.append(row);
    }
  }

  // Cronsole's tasks, asked for when the tab is first opened and on Refresh.
  async loadCron() {
    this.cronLoaded = true;
    const host = this.el.cronList;
    host.replaceChildren();
    host.append(note('Asking Cronsole…'));
    try {
      const tasks = await this.api.cronsole.tasks();
      this.showCronFailures(failedTasks(tasks));
      this.cronTasks = tasks;
      // The platforms these tasks run on; the choice stays across a Refresh while it still has tasks.
      const pick = /** @type {HTMLSelectElement | null} */ (document.getElementById('cron-platform'));
      if (pick) {
        const was = pick.value;
        const platforms = taskPlatforms(tasks);
        pick.replaceChildren(new Option('All platforms', ''), ...platforms.map((p) => new Option(p.label, p.value)));
        pick.value = platforms.some((p) => p.value === was) ? was : '';
      }
      this.renderCron(tasks);
    } catch (err) {
      this.cronTasks = null;
      host.replaceChildren();
      host.append(note(errText(err), true));
    }
  }

  /**
   * The task rows that pass the filter box, the Docs and Failed toggles and the platform, and how many of all.
   * @param {import('./shared/cronsole.js').CronTask[]} all
   */
  renderCron(all) {
    const host = this.el.cronList;
    const pressed = (/** @type {string} */ id) => document.getElementById(id)?.getAttribute('aria-pressed') === 'true';
    const query = /** @type {HTMLInputElement | null} */ (document.getElementById('cron-filter'))?.value || '';
    const platform = /** @type {HTMLSelectElement | null} */ (document.getElementById('cron-platform'))?.value || '';
    const tasks = filterTasks(all, { query, docs: pressed('cron-docs'), failed: pressed('cron-failed'), platform });
    const count = document.getElementById('cron-count');
    if (count) count.textContent = tasks.length === all.length ? `${all.length} task${all.length === 1 ? '' : 's'}` : `${tasks.length} of ${all.length}`;
    host.replaceChildren();
    if (!all.length) host.append(note('Cronsole has no tasks.'));
    else if (!tasks.length) host.append(note('No task matches the filter.'));
    const now = Date.now();
    for (const t of tasks) {
      const s = taskSummary(t, now);
      const row = document.createElement('div');
      row.className = `row task${s.failed ? ' failed' : ''}`;
      row.tabIndex = 0;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
      q(row, '.icon').textContent = s.icon;
      q(row, '.name').textContent = t.name;
      q(row, '.sub').textContent = s.sub;
      row.title = s.title;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', 'false');
      row.addEventListener('click', () => this.toggleRuns(row, t.id));
      row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
      host.append(row);
    }
  }

  /**
   * A task's last few runs under its row, from Cronsole's get_task_history; clicking a
   * run opens its output as a page (acc://run). A second click on the task folds them.
   * @param {HTMLElement} row
   * @param {string} taskId
   */
  async toggleRuns(row, taskId) {
    const open = row.nextElementSibling;
    if (open?.classList.contains('runs')) { open.remove(); row.setAttribute('aria-expanded', 'false'); return; }
    row.setAttribute('aria-expanded', 'true');
    const box = document.createElement('div');
    box.className = 'runs';
    box.append(note('Asking Cronsole…'));
    row.after(box);
    // Which identity and standing grant it runs under, when its command is `harness run --grant` (H4).
    // Its own call, so a task Cronsole can't export still shows its runs.
    const grant = this.api.cronsole.grant(taskId).catch(() => null);
    try {
      /** @type {import('./shared/cronsole.js').CronRun[]} */
      const runs = await this.api.cronsole.history(taskId);
      box.replaceChildren();
      const g = await grant;
      if (g) {
        const s = grantLine(g, Date.now());
        const line = document.createElement('div');
        line.className = `row run grant${s.bad ? ' failed' : ''}`;
        line.style.paddingLeft = '28px';
        line.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
        q(line, '.icon').textContent = s.icon;
        q(line, '.name').textContent = s.text;
        q(line, '.sub').textContent = s.sub;
        line.title = s.title;
        box.append(line);
      }
      if (!runs.length) box.append(note('Cronsole has recorded no runs. A task that fires on its own trigger is recorded by its platform: Open Cronsole shows those.'));
      const now = Date.now();
      for (const r of runs) {
        const s = runSummary(r, now);
        const line = document.createElement('div');
        line.className = `row run${s.failed ? ' failed' : ''}`;
        line.tabIndex = 0;
        line.style.paddingLeft = '28px';
        line.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub">Show output</span>';
        q(line, '.icon').textContent = s.icon;
        q(line, '.name').textContent = s.text;
        line.title = s.title;
        line.addEventListener('click', () => this.openUrl(runUrl(taskId, r.id)));
        line.addEventListener('keydown', (e) => { if (e.target === line && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); line.click(); } });
        box.append(line);
      }
    } catch (err) {
      box.replaceChildren();
      box.append(note(errText(err), true));
    }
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

const FAVICONS_KEY = 'faviconsByOrigin';

/** Site icons the tab strip has seen, origin -> icon URL, in the shell's localStorage. @returns {Record<string, string>} */
function knownFavicons() {
  try { return JSON.parse(localStorage.getItem(FAVICONS_KEY) || '{}') || {}; } catch { return {}; }
}

/** Called by app.js when a tab reports its favicon. @param {string} pageUrl @param {string} icon */
export function rememberFavicon(pageUrl, icon) {
  const entry = faviconEntry(pageUrl, icon);
  if (!entry) return;
  const known = knownFavicons();
  if (known[entry[0]] === entry[1]) return;
  known[entry[0]] = entry[1];
  try { localStorage.setItem(FAVICONS_KEY, JSON.stringify(known)); } catch { /* storage full or off: bookmarks fall back to /favicon.ico */ }
}

/** A folder's last name. @param {string} p */
function baseName(p) { return p.split(/[\\/]/).filter(Boolean).pop() || p; }

/** @param {HTMLElement} el @param {string} sel */
function q(el, sel) { return /** @type {HTMLElement} */ (el.querySelector(sel)); }

/** A row with an icon, name, note and a place for buttons (.acts). @param {string} cls @param {string} pad @param {string} icon @param {string} name @param {string} sub @param {string} [title] */
function line(cls, pad, icon, name, sub, title = '') {
  const row = document.createElement('div');
  row.className = `row dev-server ${cls}`;
  row.style.paddingLeft = pad;
  row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
  q(row, '.icon').textContent = icon;
  q(row, '.name').textContent = name;
  q(row, '.sub').textContent = sub;
  row.title = title;
  return row;
}

/**
 * A tree of rows with one Tab stop: the row last focused (roving tabindex), the first at render
 * (HOU-UX-006). Arrow keys move between rows (the rows' own handlers).
 * @param {HTMLElement} list @param {string} label
 */
function rovingTree(list, label) {
  list.setAttribute('role', 'tree');
  list.setAttribute('aria-label', label);
  const items = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll('[role=treeitem]')]);
  if (!items().some((r) => r.tabIndex === 0) && items()[0]) items()[0].tabIndex = 0;
  if (list.dataset.roving) return;
  list.dataset.roving = '1';
  list.addEventListener('focusin', (e) => {
    const row = /** @type {HTMLElement} */ (e.target);
    if (row.getAttribute('role') !== 'treeitem') return;
    for (const r of items()) if (r !== row && r.tabIndex === 0) r.tabIndex = -1;
    row.tabIndex = 0;
  });
  // Up, Down, Home and End over the rows a reader can see, for every tree (Files, Bookmarks).
  list.addEventListener('keydown', (e) => {
    const row = /** @type {HTMLElement} */ (e.target);
    if (row.getAttribute('role') !== 'treeitem' || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const shown = items().filter((r) => r.offsetParent);
    const i = shown.indexOf(row);
    const to = { ArrowDown: shown[i + 1], ArrowUp: shown[i - 1], Home: shown[0], End: shown.at(-1) }[/** @type {'ArrowDown'} */ (e.key)];
    if (!to) return;
    e.preventDefault();
    to.focus();
  });
}

/** @param {string} text @param {boolean} [bad] */
function note(text, bad = false) {
  const d = document.createElement('div');
  d.className = `panel-note${bad ? ' bad' : ''}`;
  d.style.whiteSpace = 'pre-line';
  d.textContent = text;
  return d;
}

/**
 * One ask an agent made (terminal_run, cron_run): what it asked, where, and how it stands.
 * @param {import('./shared/activity.js').WorkRow} w
 */
function workRow(w) {
  const row = document.createElement('div');
  row.className = `row work ${w.state}`;
  row.tabIndex = 0;
  row.style.paddingLeft = '10px';
  row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
  q(row, '.icon').textContent = w.icon;
  q(row, '.name').textContent = w.text;
  q(row, '.sub').textContent = w.label;
  row.title = [
    w.text,
    w.where,
    w.label,
    `Asked ${new Date(w.askedAt).toLocaleString()}`,
    w.endedAt && `Ended ${new Date(w.endedAt).toLocaleString()}`,
    w.error,
  ].filter(Boolean).join('\n');
  return row;
}

/**
 * For a tab that needs a folder when the workspace has none: opens the workspace menu,
 * whose last item points to Files. The tab stays selected, so a switch lands back here.
 */
function chooseWorkspace() {
  const d = document.createElement('div');
  d.className = 'panel-note';
  d.append(button('Choose a workspace', 'Switch to a workspace with a folder, or add one from Files', () => document.getElementById('workspace')?.click()));
  return d;
}

/** @param {string} text */
function groupTitle(text) {
  const d = document.createElement('div');
  d.className = 'group-title';
  d.textContent = text;
  return d;
}

/** @param {string} label @param {string} title @param {() => void} fn */
function button(label, title, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

/** Say something through the window's status region. @param {string} text */
export function say(text) {
  const live = document.getElementById('sr-status');
  if (live) live.textContent = text;
}

/**
 * A button for what can't be undone (HOU-UX-013): a click opens a sentence under the row saying
 * what will happen, with the action and Cancel. It stays until one is pressed or Esc, with no
 * timer; focus goes to Cancel, and back to the row when it closes.
 * @param {HTMLElement} row @param {string} label @param {string} title @param {string} sentence @param {() => void} fn
 */
function confirmInline(row, label, title, sentence, fn) {
  return button(label, title, () => askInline(row, label, title, sentence, fn));
}

/**
 * The sentence confirmInline asks in, under the row, focus on Cancel; asking again while it shows focuses it.
 * @param {HTMLElement} row @param {string} label @param {string} title @param {string} sentence @param {() => void} fn
 */
function askInline(row, label, title, sentence, fn) {
  const open = row.nextElementSibling;
  if (open?.classList.contains('confirm-inline')) { /** @type {HTMLElement} */ (q(/** @type {HTMLElement} */ (open), '.cancel')).focus(); return; }
  const bar = document.createElement('div');
  bar.className = 'confirm-inline';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', title);
  const text = document.createElement('span');
  text.textContent = sentence;
  const close = () => { bar.remove(); row.tabIndex = -1; row.focus(); say('Cancelled.'); };
  const yes = button(label, title, () => { bar.remove(); fn(); });
  yes.classList.add('danger');
  const no = button('Cancel', 'Keep it', close);
  no.classList.add('cancel');
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  bar.append(text, yes, no);
  row.after(bar);
  say(sentence);
  no.focus();
}

/** @param {string} text */
function copy(text) {
  navigator.clipboard.writeText(text).then(() => toast(`Copied ${text}`), () => toast("Couldn't copy to the clipboard"));
}

/** @param {HTMLElement} row @param {1 | -1} dir */
function nextRow(row, dir) {
  const rows = [...document.querySelectorAll('.panel:not([hidden]) .row')].filter((r) => /** @type {HTMLElement} */ (r).offsetParent);
  const i = rows.indexOf(row);
  return rows[i + dir];
}

/** @param {unknown} err */
function errText(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/** @param {number} at */
function ago(at) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

/**
 * A note in the bottom left, above the sidebar's footer; several stack instead of covering each
 * other. Each has a close button, and its timer stops while the pointer or focus is on it. An
 * error, or a result passed as `sticky` (Stop All's), stays until it's closed (HOU-UX-016). An
 * action adds one button (Show in folder) and keeps the note up a little longer. The stack
 * (index.html) is a polite status region from load; an error is said at once through the alert
 * region instead (HOU-UX-007), and its text is hidden from screen readers so it isn't read twice.
 * @param {string} text
 * @param {{ label: string, run: () => void } | null} [action]
 * @param {{ error?: boolean, sticky?: boolean }} [opts]
 */
export function toast(text, action, { error = false, sticky = false } = {}) {
  const stack = /** @type {HTMLElement} */ (document.getElementById('toasts'));
  const t = document.createElement('div');
  t.className = error ? 'toast error' : 'toast';
  const body = document.createElement('span');
  body.className = 'toast-text';
  body.textContent = text;
  t.append(body);
  if (error) {
    body.setAttribute('aria-hidden', 'true');
    const alert = document.getElementById('sr-alert');
    if (alert) alert.textContent = text;
  }
  const ms = toastMs({ error, sticky, action: !!action });
  const timer = ms === null ? null : pausableTimer(() => t.remove(), ms);
  const remove = () => { timer?.cancel(); t.remove(); };
  if (action) {
    const b = button(action.label, action.label, () => { action.run(); remove(); });
    b.className = 'toast-action';
    t.append(b);
  }
  const x = button('×', 'Dismiss', remove);
  x.className = 'toast-close';
  x.setAttribute('aria-label', 'Dismiss');
  t.append(x);
  if (timer) {
    t.addEventListener('pointerenter', () => timer.pause());
    t.addEventListener('pointerleave', () => { if (!t.contains(document.activeElement)) timer.resume(); });
    t.addEventListener('focusin', () => timer.pause());
    t.addEventListener('focusout', (e) => { if (!t.contains(/** @type {Node | null} */ (e.relatedTarget)) && !t.matches(':hover')) timer.resume(); });
  }
  stack.append(t);
  return t;
}
