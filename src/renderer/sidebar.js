// The left sidebar: Files (Project Hub's tree), Bookmarks (browser profiles Hub reads,
// plus Houston's own bookmark collections), Recent, and one search box across all three; plus MCP,
// the log of calls agents made to the app's MCP server and the run history; Cron, Cronsole's tasks;
// and News, headlines from the sources settings.json lists.

import { failedTasks } from './shared/cronsole.js';
import { diffAreas, gitUrl } from './shared/git.js';
import { devUrl } from './shared/devservers.js';
import { runLogUrl, runStateText } from './shared/runs.js';
import { SIDE_GROUPS, groupOf } from './shared/sidegroups.js';
import { dropArea, popMenu } from './bookmarks.js';
import { pushEntry } from './shared/mcplog.js';
import { hubLabel, tabLabel } from './shared/labels.js';
import { IDENTITIES_URL } from './shared/identities.js';
import { ago, chooseWorkspace, errText, groupTitle, mixin, note, q, toast, workRow } from './sidebar-ui.js';
import { CronPanel } from './sidebar-cron.js';
import { AgentsPanel } from './sidebar-agents.js';
import { IntegrationsPanel } from './sidebar-integrations.js';
import { BookmarksPanel } from './sidebar-bookmarks.js';
import { LogsPanel } from './sidebar-logs.js';
import { FilesPanel } from './sidebar-files.js';
import { NewsPanel } from './sidebar-news.js';
import { flatten, flattenBookmarks, searchAll } from './shared/tree.js';

const RUN_ICONS = { running: '◌', succeeded: '✓', failed: '✗', cancelled: '■' };

/**
 * @typedef {import('./shared/tree.js').HubNode} HubNode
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

mixin(Sidebar, CronPanel, AgentsPanel, IntegrationsPanel, BookmarksPanel, LogsPanel, FilesPanel, NewsPanel);

export { say, toast } from './sidebar-ui.js';
export { rememberFavicon } from './sidebar-bookmarks.js';
