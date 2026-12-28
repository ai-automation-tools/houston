// Houston's bookmarks in the window: the one copy of the store the sidebar, the address bar's
// ☆ and the manager page share (createMarks), the drag-and-drop and inline-edit pieces they
// have in common, and the manager page itself. Every change is an operation sent to main
// (src/shared/bookmarks.js applyOp), and the store comes back from there.

import { COLLECTION_PREFIX, places } from './shared/bookmarks.js';

/** @typedef {import('./shared/bookmarks.js').Store} Store */
/** @typedef {import('./shared/bookmarks.js').BNode} BNode */

/** The drag type a bookmark row carries: its id. */
export const DRAG_TYPE = 'application/x-houston-bookmark';

/**
 * @param {any} api
 * @param {(text: string, action?: { label: string, run: () => void }) => void} toast
 */
export function createMarks(api, toast) {
  /** @type {Store | null} */
  let store = null;
  /** @type {Set<(s: Store) => void>} */
  const subs = new Set();
  const emit = () => { for (const fn of subs) fn(/** @type {Store} */ (store)); };
  const marks = {
    get: () => store,
    async load() {
      store = await api.bookmarks.get();
      emit();
      return /** @type {Store} */ (store);
    },
    /**
     * One change; a refusal shows as a toast and resolves to null.
     * @param {any} op
     * @returns {Promise<{ store: Store, id?: string } | null>}
     */
    async do(op) {
      try {
        const out = await api.bookmarks.do(op);
        store = out.store;
        emit();
        return out;
      } catch (err) {
        toast(errText(err));
        return null;
      }
    },
    /** @param {(s: Store) => void} fn */
    on(fn) { subs.add(fn); },
    /**
     * Delete, with Undo in the toast: what was deleted goes back where it was, as a copy.
     * @param {{ id: string, collection: string, folder: string, next: string, node: BNode }[]} items
     */
    async remove(items) {
      if (!items.length) return;
      if (!(await marks.do({ op: 'remove', ids: items.map((i) => i.id) }))) return;
      const what = items.length === 1 ? `"${items[0].node.name}"` : `${items.length} items`;
      toast(`Deleted ${what}`, {
        label: 'Undo',
        run: async () => {
          for (const i of items.toReversed()) await marks.do({ op: 'import', collection: i.collection, folder: i.folder, before: i.next, nodes: [i.node] });
        },
      });
    },
  };
  return marks;
}

/** @param {unknown} err */
export function errText(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/** @param {string} id a collection's id */
export const sourceOf = (id) => COLLECTION_PREFIX + id;

/**
 * Where a drop on a row lands: before it, after it, or (a folder's middle half) into it.
 * @param {DragEvent} e @param {HTMLElement} row @param {boolean} folder
 * @returns {'before' | 'after' | 'into'}
 */
export function dropZone(e, row, folder) {
  const r = row.getBoundingClientRect();
  const y = (e.clientY - r.top) / Math.max(1, r.height);
  if (folder) return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into';
  return y < 0.5 ? 'before' : 'after';
}

/**
 * Make a row draggable and a drop target. `place` says where the row sits: its collection,
 * its parent folder and the id after it, so "after" can be said as "before the next one".
 * @param {HTMLElement} row
 * @param {BNode} n
 * @param {{ collection: string, folder: string, next: string }} place
 * @param {(op: any) => void} move
 */
export function dragRow(row, n, place, move) {
  const folder = 'children' in n;
  row.draggable = true;
  row.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData(DRAG_TYPE, n.id);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    row.classList.add('dragging');
  });
  row.addEventListener('dragend', () => row.classList.remove('dragging'));
  const clear = () => row.classList.remove('drop-before', 'drop-after', 'drop-into');
  row.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    clear();
    row.classList.add(`drop-${dropZone(e, row, folder)}`);
  });
  row.addEventListener('dragleave', clear);
  row.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData(DRAG_TYPE);
    clear();
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    const zone = dropZone(e, row, folder);
    if (zone === 'into') move({ op: 'move', ids: [id], collection: place.collection, folder: n.id });
    else move({ op: 'move', ids: [id], collection: place.collection, folder: place.folder, before: zone === 'before' ? n.id : place.next });
  });
}

/**
 * A drop anywhere on `el` that no row took: the end of that place.
 * @param {HTMLElement} el
 * @param {() => { collection: string, folder: string } | null} place
 * @param {(op: any) => void} move
 */
export function dropArea(el, place, move) {
  el.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes(DRAG_TYPE) && place()) e.preventDefault();
  });
  el.addEventListener('drop', (e) => {
    const id = e.dataTransfer?.getData(DRAG_TYPE);
    const p = place();
    if (!id || !p) return;
    e.preventDefault();
    move({ op: 'move', ids: [id], collection: p.collection, folder: p.folder });
  });
}

/**
 * Swap a label for a text field in place: Enter or leaving it saves a changed, non-empty
 * value; Esc puts the label back.
 * @param {HTMLElement} label
 * @param {string} value
 * @param {(v: string) => void} save
 * @param {string} [aria]
 */
export function editInPlace(label, value, save, aria = 'Name') {
  const input = document.createElement('input');
  input.className = 'bm-edit';
  input.value = value;
  input.setAttribute('aria-label', aria);
  input.placeholder = aria;
  let done = false;
  const finish = (/** @type {boolean} */ keep) => {
    if (done) return;
    done = true;
    input.replaceWith(label);
    const v = input.value.trim();
    if (keep && v && v !== value) save(v);
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); if (e.isComposing || e.keyCode === 229) return; finish(true); }
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
  label.replaceWith(input);
  input.focus();
  input.select();
}

/** @param {string} tag @param {string} [cls] @param {string} [text] */
export const mk = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });

/**
 * A row of a styled popover menu, in the 🧭 workspace menu's look: an icon, a name over a muted
 * line, a key hint, and small buttons on the right that show on hover.
 * @param {{ icon: string, name: string, sub?: string, hint?: string, right?: HTMLElement[], current?: boolean, danger?: boolean, title?: string, onPick?: (b: HTMLButtonElement) => void }} r
 */
export function popRow(r) {
  const row = mk('div', `sm-row${r.danger ? ' danger' : ''}`);
  const b = /** @type {HTMLButtonElement} */ (mk('button', `sm-item${r.current ? ' current' : ''}`));
  b.type = 'button';
  if (r.title) b.title = r.title;
  const text = mk('span', 'sm-text');
  text.append(mk('span', 'sm-name', r.name));
  if (r.sub) text.append(mk('span', 'sm-sub', r.sub));
  b.append(mk('span', 'sm-icon', r.icon), text);
  if (r.hint) b.append(mk('kbd', 'sm-kbd', r.hint));
  const pick = r.onPick;
  if (pick) b.addEventListener('click', () => pick(b));
  row.append(b);
  if (r.right?.length) {
    const wrap = mk('span', 'sm-right');
    wrap.append(...r.right);
    row.append(wrap);
  }
  return row;
}

/** A menu section's heading, with a count or note on the right. @param {string} text @param {string} [count] */
export function popHead(text, count = '') {
  const h = mk('div', 'sm-head');
  h.append(mk('span', '', text), mk('span', 'sm-count', count));
  return h;
}

/**
 * Wire a [popover] menu: built fresh each time it opens, the page covered while it shows (the
 * page is a view drawn above the window), and Up and Down to move between its buttons.
 * @param {HTMLElement} pop
 * @param {() => void} render
 * @param {(on: boolean) => void} coverPage
 */
export function popMenu(pop, render, coverPage) {
  pop.addEventListener('beforetoggle', (/** @type {any} */ e) => { if (e.newState === 'open') render(); });
  pop.addEventListener('toggle', (/** @type {any} */ e) => {
    if (e.newState !== 'open') { coverPage(false); return; }
    coverPage(true);
    /** @type {HTMLElement | null} */ (pop.querySelector('button.sm-item:not(.current), .sm-add'))?.focus();
  });
  pop.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.target instanceof HTMLInputElement) return;
    e.preventDefault();
    const btns = /** @type {HTMLElement[]} */ ([...pop.querySelectorAll('button')].filter((b) => b.checkVisibility()));
    const i = btns.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
  });
}

/**
 * Where each node of a list sits, for dragRow() and Undo.
 * @param {BNode[]} list @param {string} collection @param {string} folder
 */
export const placesIn = (list, collection, folder) => list.map((n, i) => ({ node: n, place: { collection, folder, next: list[i + 1]?.id ?? '' } }));

/**
 * The bookmark manager: a page over the content area, like Settings, with every collection
 * and folder on the left and the open folder's bookmarks on the right, to search, add,
 * rename, edit, select, move (drag or Move to), delete and copy in from a browser.
 * @param {{
 *   api: any,
 *   marks: ReturnType<typeof createMarks>,
 *   openUrl: (url: string, opts?: { background?: boolean }) => void,
 *   browsers: () => boolean,
 *   favicon: (url: string) => HTMLElement,
 *   onOpen: () => void,
 *   onClose: () => void,
 * }} opts
 */
export function createBookmarkManager({ api, marks, openUrl, browsers, favicon, onOpen, onClose }) {
  const pane = /** @type {HTMLElement} */ (document.getElementById('bmgr'));
  const nav = /** @type {HTMLElement} */ (document.getElementById('bmgr-nav'));
  const main = /** @type {HTMLElement} */ (document.getElementById('bmgr-main'));
  const search = /** @type {HTMLInputElement} */ (document.getElementById('bmgr-search'));
  /** The open place. */
  let at = { collection: '', folder: '' };
  /** @type {Set<string>} */
  const selected = new Set();
  /** What had focus when it opened, given back when it closes, as Settings does. @type {HTMLElement | null} */
  let opener = null;

  const store = () => /** @type {Store} */ (marks.get());
  const move = (/** @type {any} */ op) => { marks.do(op); };

  /** The open folder's list, or the collection's top level; falls back when it's gone. */
  function list() {
    const s = store();
    let c = s.collections.find((x) => x.id === at.collection);
    if (!c) { c = s.collections[0]; at = { collection: c.id, folder: '' }; }
    if (!at.folder) return c.items;
    /** @type {BNode | undefined} */
    let found;
    const walk = (/** @type {BNode[]} */ l) => { for (const n of l) { if (n.id === at.folder) found = n; else if ('children' in n) walk(n.children); } };
    walk(c.items);
    if (found && 'children' in found) return found.children;
    at.folder = '';
    return c.items;
  }

  function renderNav() {
    nav.replaceChildren(...places(store()).map((p) => {
      const b = document.createElement('button');
      b.className = `bmgr-place${p.depth === 0 ? ' top' : ''}${p.collection === at.collection && p.folder === at.folder && !search.value ? ' current' : ''}`;
      b.style.paddingLeft = `${10 + p.depth * 14}px`;
      b.textContent = `${p.depth === 0 ? '🗂' : '📁'} ${p.label}`;
      b.addEventListener('click', () => { at = { collection: p.collection, folder: p.folder }; search.value = ''; selected.clear(); render(); });
      if (b.classList.contains('current')) b.setAttribute('aria-current', 'true');
      dropArea(b, () => ({ collection: p.collection, folder: p.folder }), move);
      b.addEventListener('dragover', () => b.classList.add('drop-into'));
      b.addEventListener('dragleave', () => b.classList.remove('drop-into'));
      b.addEventListener('drop', () => b.classList.remove('drop-into'));
      return b;
    }));
  }

  /** Every link and folder whose name or address has the query, with where it is. */
  function hits() {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    /** @type {{ node: BNode, path: string, place: { collection: string, folder: string, next: string } }[]} */
    const out = [];
    for (const c of store().collections) {
      const walk = (/** @type {BNode[]} */ l, /** @type {string} */ path, /** @type {string} */ folder) => {
        l.forEach((n, i) => {
          const text = `${n.name} ${'url' in n ? n.url : ''}`.toLowerCase();
          if (words.every((w) => text.includes(w))) out.push({ node: n, path, place: { collection: c.id, folder, next: l[i + 1]?.id ?? '' } });
          if ('children' in n) walk(n.children, `${path} › ${n.name}`, n.id);
        });
      };
      walk(c.items, c.name, '');
    }
    return out.slice(0, 500);
  }

  function crumbs() {
    const s = store();
    const c = s.collections.find((x) => x.id === at.collection);
    const trail = [c?.name ?? ''];
    if (at.folder) {
      const path = places(s).filter((p) => p.collection === at.collection);
      // The open folder's ancestors: walk the indented list back up from it.
      const i = path.findIndex((p) => p.folder === at.folder);
      let depth = path[i]?.depth ?? 0;
      const chain = [];
      for (let k = i; k >= 0 && depth > 0; k--) if (path[k].depth === depth) { chain.unshift(path[k].label); depth--; }
      trail.push(...chain);
    }
    return trail.join(' › ');
  }

  function toolbar() {
    const bar = document.createElement('div');
    bar.className = 'bmgr-tools';
    const title = document.createElement('div');
    title.className = 'bmgr-crumbs';
    title.textContent = search.value ? `Search: ${search.value}` : crumbs();
    bar.append(title);
    if (!search.value) {
      bar.append(tool('＋ Bookmark', 'Add a bookmark here', () => addForm()));
      bar.append(tool('＋ Folder', 'Make a folder here', async () => {
        const out = await marks.do({ op: 'addFolder', collection: at.collection, folder: at.folder, name: 'New folder' });
        if (out?.id) /** @type {HTMLElement | null} */ (main.querySelector(`[data-id="${out.id}"] .name`))?.dispatchEvent(new Event('dblclick'));
      }));
      if (browsers()) bar.append(copyFrom());
    }
    if (selected.size) {
      const to = document.createElement('select');
      to.setAttribute('aria-label', 'Move the selected items to');
      to.append(new Option(`Move ${selected.size} to…`, ''));
      for (const p of places(store())) to.append(new Option(`${'  '.repeat(p.depth)}${p.label}`, `${p.collection}/${p.folder}`));
      to.addEventListener('change', async () => {
        const [collection, folder] = to.value.split('/');
        if (!collection) return;
        if (await marks.do({ op: 'move', ids: [...selected], collection, folder })) selected.clear();
        render();
      });
      bar.append(to);
      bar.append(tool(`Delete ${selected.size}`, 'Delete the selected items (Undo in the note that follows)', () => {
        const all = search.value ? hits() : placesIn(list(), at.collection, at.folder).map((x) => ({ ...x, path: '' }));
        const items = all.filter((x) => selected.has(x.node.id)).map((x) => ({ id: x.node.id, collection: x.place.collection, folder: x.place.folder, next: x.place.next, node: x.node }));
        selected.clear();
        marks.remove(items);
      }, 'danger'));
    }
    return bar;
  }

  /** "Copy from browser…": a browser profile's whole bookmark tree, copied into the open folder. */
  function copyFrom() {
    const sel = document.createElement('select');
    sel.setAttribute('aria-label', 'Copy bookmarks from a browser into this folder');
    sel.append(new Option('Copy from browser…', ''));
    api.hub.webmarks().then((/** @type {any} */ d) => {
      for (const s of d.sources || []) sel.append(new Option(s.label, s.id));
    }, () => { sel.disabled = true; sel.title = "Browser bookmarks come through Project Hub, which isn't answering"; });
    sel.addEventListener('change', async () => {
      const id = sel.value;
      if (!id) return;
      sel.disabled = true;
      try {
        const d = await api.hub.webmarks(id);
        await marks.do({ op: 'import', collection: at.collection, folder: at.folder, nodes: d.roots || [] });
      } catch (err) {
        main.prepend(Object.assign(document.createElement('p'), { className: 'pref-error', textContent: errText(err) }));
      }
      sel.disabled = false;
      sel.value = '';
    });
    return sel;
  }

  function addForm() {
    if (main.querySelector('.bmgr-add')) return;
    const form = document.createElement('form');
    form.className = 'bmgr-add';
    const name = Object.assign(document.createElement('input'), { placeholder: 'Name', ariaLabel: 'Name' });
    const url = Object.assign(document.createElement('input'), { placeholder: 'https://…', ariaLabel: 'Address', required: true });
    const ok = Object.assign(document.createElement('button'), { type: 'submit', textContent: 'Add', className: 'primary' });
    const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel' });
    cancel.addEventListener('click', () => form.remove());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (await marks.do({ op: 'add', collection: at.collection, folder: at.folder, name: name.value, url: url.value })) form.remove();
    });
    form.append(name, url, ok, cancel);
    main.querySelector('.bmgr-tools')?.after(form);
    url.focus();
  }

  /** @param {{ node: BNode, place: { collection: string, folder: string, next: string }, path?: string }} x */
  function row(x) {
    const n = x.node;
    const folder = 'children' in n;
    const r = document.createElement('div');
    r.className = 'bmgr-row';
    r.dataset.id = n.id;
    r.tabIndex = 0;
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: selected.has(n.id), ariaLabel: `Select ${n.name}` });
    box.addEventListener('change', () => { if (box.checked) selected.add(n.id); else selected.delete(n.id); render(); });
    box.addEventListener('click', (e) => e.stopPropagation());
    const icon = folder ? Object.assign(document.createElement('span'), { className: 'icon', textContent: '📁' }) : favicon(/** @type {string} */ ('url' in n ? n.url : ''));
    const name = Object.assign(document.createElement('span'), { className: 'name', textContent: n.name });
    const sub = Object.assign(document.createElement('span'), { className: 'sub', textContent: x.path || ('url' in n ? n.url : `${n.children.length} item${n.children.length === 1 ? '' : 's'}`) });
    const rename = () => editInPlace(name, n.name, (v) => marks.do({ op: 'rename', id: n.id, name: v }));
    name.addEventListener('dblclick', (e) => { e.stopPropagation(); rename(); });
    const acts = document.createElement('span');
    acts.className = 'acts';
    acts.append(tool('Rename', 'Rename (F2)', rename));
    if ('url' in n) acts.append(tool('Edit address', 'Change the address', () => editInPlace(sub, n.url, (v) => marks.do({ op: 'setUrl', id: n.id, url: v }), 'Address')));
    acts.append(tool('Delete', 'Delete (Del)', () => marks.remove([{ id: n.id, ...x.place, node: n }]), 'danger'));
    r.append(box, icon, name, sub, acts);
    // A group, not a button: it holds a checkbox and buttons of its own. Enter opens it.
    r.setAttribute('role', 'group');
    r.setAttribute('aria-label', `${folder ? 'Folder ' : ''}${n.name}, ${sub.textContent}`);
    r.addEventListener('click', () => {
      if (folder) { at = { collection: x.place.collection, folder: n.id }; search.value = ''; selected.clear(); render(); } else openUrl(/** @type {string} */ ('url' in n ? n.url : ''));
    });
    r.addEventListener('keydown', (e) => {
      if (e.target !== r) return;
      if (e.key === 'Enter') r.click();
      if (e.key === 'F2') rename();
      if (e.key === 'Delete') marks.remove([{ id: n.id, ...x.place, node: n }]);
    });
    dragRow(r, n, x.place, move);
    return r;
  }

  function render() {
    if (pane.hidden || !marks.get()) return;
    renderNav();
    const items = search.value ? hits() : placesIn(list(), at.collection, at.folder);
    const body = document.createElement('div');
    body.className = 'bmgr-list';
    body.append(...items.map(row));
    if (!items.length) body.append(Object.assign(document.createElement('p'), { className: 'panel-note', textContent: search.value ? 'Nothing matches.' : 'Nothing here yet. Add a bookmark or a folder, drag one in from the left, or copy a browser’s bookmarks in.' }));
    if (!search.value) dropArea(body, () => at, move);
    const focus = /** @type {HTMLElement | null} */ (document.activeElement)?.closest?.('.bmgr-row')?.getAttribute('data-id');
    main.replaceChildren(toolbar(), body);
    if (focus) /** @type {HTMLElement | null} */ (main.querySelector(`[data-id="${focus}"]`))?.focus();
  }

  marks.on(() => render());
  let timer = 0;
  search.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(() => { selected.clear(); render(); }, 120); });
  /** @param {KeyboardEvent} e */
  const onKey = (e) => { if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); close(); } };
  document.getElementById('bmgr-close')?.addEventListener('click', () => close());

  /** @param {{ collection: string, folder?: string }} [place] where to open; the last place otherwise */
  async function open(place) {
    if (pane.hidden) opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!marks.get()) await marks.load();
    if (place) at = { collection: place.collection, folder: place.folder ?? '' };
    if (pane.hidden) {
      pane.hidden = false;
      onOpen();
      document.addEventListener('keydown', onKey);
    }
    render();
    search.focus();
  }
  function hide() {
    if (pane.hidden) return;
    pane.hidden = true;
    document.removeEventListener('keydown', onKey);
  }
  function close() {
    hide();
    onClose();
    if (opener?.isConnected) opener.focus();
    opener = null;
  }
  return { open, hide, close, showing: () => !pane.hidden };
}

/** @param {string} label @param {string} title @param {() => void} fn @param {string} [cls] */
function tool(label, title, fn, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  if (cls) b.className = cls;
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}
