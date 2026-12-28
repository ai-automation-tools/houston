// The sidebar's Files tab: Project Hub's tree from the workspace's folder down, each row's hover
// buttons and right-click menu through one fileAction(), and adding or choosing a workspace from it.
// A panel class whose methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { absPath, defaultAction, fileMenu, flatten, isContainer, nodeAt, orderDots, terminalDir } from './shared/tree.js';
import { baseName, button, copy, errText, nextRow, note, q, rovingTree, toast } from './sidebar-ui.js';

/**
 * @typedef {import('./shared/tree.js').HubNode} HubNode
 * @typedef {import('./shared/tree.js').FileAction} FileAction
 */

const ICONS = {
  projects: '🗂️', root: '📦', section: '📁', cli: '🤖', folder: '📁', repo: '📘', group: '🗃️', draft: '🧪',
  docroot: '📚', userroot: '👤', md: '📝', html: '🌐', file: '📄', image: '🖼️', pdf: '📕', config: '⚙️',
  skill: '🧩', agent: '🧠', command: '⌘', hook: '🪝', routine: '⏱️', style: '🎨',
};

export class FilesPanel {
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
      if ((e.key === 'ArrowRight' && container && (!kids || kids.hidden)) || (e.key === 'ArrowLeft' && kids && !kids.hidden)) { e.preventDefault(); toggle(); }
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
}
