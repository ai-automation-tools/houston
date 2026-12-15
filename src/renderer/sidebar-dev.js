// The sidebar's Git and Dev tabs: the workspace repo's branch and changed files (each opening its
// diff), and its package.json scripts as dev servers to start, open or stop. A panel class whose
// methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { diffAreas, gitUrl } from './shared/git.js';
import { devUrl } from './shared/devservers.js';
import { chooseWorkspace, errText, note, q, toast } from './sidebar-ui.js';

export class DevPanel {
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
}
