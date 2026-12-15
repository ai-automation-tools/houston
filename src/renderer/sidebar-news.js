// The sidebar's News, Feed and Recent tabs: headlines from the sources Settings lists, the feed,
// what was opened lately, and the right-click menu their links share with Bookmarks (linkMenu).
// A panel class whose methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { recentIcon } from './shared/recent.js';
import { ago, button, copy, errText, groupTitle, line, note, q, toast } from './sidebar-ui.js';

export class NewsPanel {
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
}
