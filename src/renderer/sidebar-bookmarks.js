// The sidebar's Bookmarks tab: Houston's own collections (folders, drag to reorder, rename in
// place, the right-click menu) and the browser profiles Hub reads, with the site icons the tab
// strip has seen. A panel class whose methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is
// the sidebar. Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { isBrowserSource } from './shared/bookmarks.js';
import { faviconEntry, faviconUrls, flattenBookmarks } from './shared/tree.js';
import { dragRow, editInPlace, mk, placesIn, popHead, popRow, sourceOf } from './bookmarks.js';
import { copy, errText, keyRow, note, q, rovingTree, toast } from './sidebar-ui.js';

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

export class BookmarksPanel {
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
      rovingTree(tree, 'Bookmarks');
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
      if (folder && ((e.key === 'ArrowRight' && !open) || (e.key === 'ArrowLeft' && open))) { e.preventDefault(); row.click(); }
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
   * @param {{ tree?: boolean }} [opts] a treeitem in the tab; a button in the search results
   */
  bookmarkRow(n, depth, open, { tree = true } = {}) {
    const wrap = document.createElement('div');
    const row = document.createElement('div');
    row.className = 'row';
    row.style.paddingLeft = `${8 + depth * 14}px`;
    const folder = !n.url;
    row.innerHTML = `<span class="caret">${folder ? (open ? '▾' : '▸') : ''}</span><span class="icon">${folder ? '📁' : '🔖'}</span><span class="name"></span>`;
    q(row, '.name').textContent = n.name || n.url || '';
    row.title = n.url || n.name;
    if (tree) {
      row.tabIndex = -1;
      row.setAttribute('role', 'treeitem');
      row.setAttribute('aria-level', String(depth + 1));
      if (folder) row.setAttribute('aria-expanded', String(open));
    } else keyRow(row);
    if (!folder) q(row, '.icon').replaceWith(this.favicon(n.url || ''));
    wrap.append(row);
    if (folder) {
      const kids = document.createElement('div');
      kids.setAttribute('role', 'group');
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
        row.setAttribute('aria-expanded', String(!kids.hidden));
      });
      row.addEventListener('contextmenu', (e) => this.linkMenu(e, '', n));
    } else {
      row.addEventListener('click', (e) => this.openUrl(/** @type {string} */ (n.url), { background: e.ctrlKey }));
      row.addEventListener('auxclick', (e) => { if (e.button === 1) this.openUrl(/** @type {string} */ (n.url), { background: true }); });
      row.addEventListener('contextmenu', (e) => this.linkMenu(e, /** @type {string} */ (n.url), n));
    }
    if (tree) {
      row.addEventListener('keydown', (e) => {
        const shut = row.getAttribute('aria-expanded') === 'false';
        if ((e.key === 'Enter' || e.key === ' ') || (folder && e.key === (shut ? 'ArrowRight' : 'ArrowLeft'))) { e.preventDefault(); row.click(); }
      });
    }
    return wrap;
  }
}
