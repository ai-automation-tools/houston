// Houston's own bookmarks (2026-12-03): named collections of folders and links, kept in the
// profile's bookmarks.json by src/main/bookmarks.js. Pure, so it runs under `node --test`.
// Every change goes through applyOp(), which main runs on what the window asks: the window
// names an operation and ids, never writes the file, and a bad request changes nothing.

/** The sidebar's source id for a collection: this prefix and the collection's id. */
export const COLLECTION_PREFIX = '@col:';

/**
 * Whether the Bookmarks tab's source is a browser's bookmarks (read through Hub) rather than
 * one of Houston's collections. '' (never picked) and Hub's old favorites source, which the
 * first run copied in, mean the first collection.
 * @param {string} source
 */
export const isBrowserSource = (source) => Boolean(source) && source !== '@hub-favorites' && !source.startsWith(COLLECTION_PREFIX);
export const LIMITS = Object.freeze({ collections: 50, nodes: 20_000, name: 300, url: 4096, depth: 20 });

/** @typedef {{ id: string, name: string, url: string }} Link */
/** @typedef {{ id: string, name: string, children: BNode[] }} Folder */
/** @typedef {Link | Folder} BNode */
/** @typedef {{ id: string, name: string, items: BNode[] }} Collection */
/** @typedef {{ version: 1, collections: Collection[], last: { collection: string, folder: string } }} Store */

const ID = /^[A-Za-z0-9-]{1,40}$/;
const newId = () => crypto.randomUUID();

/** @param {unknown} url */
export function bookmarkUrl(url) {
  if (typeof url !== 'string' || url.length > LIMITS.url) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/** A name with control and invisible characters taken out, trimmed and capped; '' when there's none. @param {unknown} v */
function cleanName(v) {
  return typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, LIMITS.name) : '';
}

/** @param {string} name */
export function emptyStore(name = 'Bookmarks') {
  /** @type {Store} */
  const s = { version: 1, collections: [{ id: newId(), name, items: [] }], last: { collection: '', folder: '' } };
  s.last.collection = s.collections[0].id;
  return s;
}

/**
 * Folders and links from anywhere (a saved file, a browser's bookmarks, Hub's favorites),
 * checked: links http(s) only, names cleaned, depth and count capped. Ids are kept when
 * `keepIds` and valid and unseen, otherwise new.
 * @param {unknown} raw
 * @param {{ count: number, seen: Set<string>, keepIds: boolean }} ctx
 * @param {number} [depth]
 * @returns {BNode[]}
 */
function cleanNodes(raw, ctx, depth = 0) {
  if (!Array.isArray(raw) || depth >= LIMITS.depth) return [];
  /** @type {BNode[]} */
  const out = [];
  for (const n of raw) {
    if (ctx.count >= LIMITS.nodes || !n || typeof n !== 'object') continue;
    const id = ctx.keepIds && typeof n.id === 'string' && ID.test(n.id) && !ctx.seen.has(n.id) ? n.id : newId();
    if (Array.isArray(n.children)) {
      ctx.count++;
      ctx.seen.add(id);
      out.push({ id, name: cleanName(n.name) || 'Folder', children: cleanNodes(n.children, ctx, depth + 1) });
    } else {
      const url = bookmarkUrl(n.url);
      if (!url) continue;
      ctx.count++;
      ctx.seen.add(id);
      out.push({ id, name: cleanName(n.name) || url, url });
    }
  }
  return out;
}

/**
 * bookmarks.json as read, checked; a missing or broken file is an empty store.
 * @param {unknown} raw
 * @returns {Store}
 */
export function cleanStore(raw) {
  const r = /** @type {any} */ (raw);
  if (!r || !Array.isArray(r.collections) || !r.collections.length) return emptyStore();
  const ctx = { count: 0, seen: new Set(), keepIds: true };
  /** @type {Collection[]} */
  const collections = [];
  for (const c of r.collections.slice(0, LIMITS.collections)) {
    if (!c || typeof c !== 'object') continue;
    const id = typeof c.id === 'string' && ID.test(c.id) && !ctx.seen.has(c.id) ? c.id : newId();
    ctx.seen.add(id);
    collections.push({ id, name: cleanName(c.name) || 'Bookmarks', items: cleanNodes(c.items, ctx) });
  }
  if (!collections.length) return emptyStore();
  const last = r.last && typeof r.last === 'object' ? r.last : {};
  /** @type {Store} */
  const s = { version: 1, collections, last: { collection: collections[0].id, folder: '' } };
  if (collections.some((c) => c.id === last.collection)) {
    s.last.collection = last.collection;
    if (typeof last.folder === 'string' && folderList(s, last.collection, last.folder)) s.last.folder = last.folder;
  }
  return s;
}

/** @param {Store} s @param {unknown} id */
function collection(s, id) {
  const c = s.collections.find((x) => x.id === id);
  if (!c) throw new Error('That collection is gone');
  return c;
}

/**
 * The list a folder holds ('' is the collection's top level), or null.
 * @param {Store} s @param {string} col @param {string} folder
 */
function folderList(s, col, folder) {
  const c = s.collections.find((x) => x.id === col);
  if (!c) return null;
  if (!folder) return c.items;
  const hit = locate(s, folder);
  return hit && hit.collection === c && 'children' in hit.node ? hit.node.children : null;
}

/**
 * Where a node is: its collection, the list holding it, its place there and its depth.
 * @param {Store} s @param {string} id
 * @returns {{ collection: Collection, list: BNode[], index: number, node: BNode, depth: number } | null}
 */
export function locate(s, id) {
  for (const c of s.collections) {
    /** @type {{ list: BNode[], depth: number }[]} */
    const stack = [{ list: c.items, depth: 0 }];
    while (stack.length) {
      const { list, depth } = /** @type {{ list: BNode[], depth: number }} */ (stack.pop());
      for (let i = 0; i < list.length; i++) {
        const n = list[i];
        if (n.id === id) return { collection: c, list, index: i, node: n, depth };
        if ('children' in n) stack.push({ list: n.children, depth: depth + 1 });
      }
    }
  }
  return null;
}

/** How many levels a subtree has, itself included. @param {BNode} n @returns {number} */
const height = (n) => ('children' in n ? 1 + Math.max(0, ...n.children.map(height)) : 1);
/** @param {BNode[]} list @returns {number} */
const count = (list) => list.reduce((k, n) => k + 1 + ('children' in n ? count(n.children) : 0), 0);
const total = (/** @type {Store} */ s) => s.collections.reduce((k, c) => k + count(c.items), 0);

/** @param {BNode} n @param {string} id */
const contains = (n, id) => 'children' in n && n.children.some((c) => c.id === id || contains(c, id));

/**
 * Put nodes into a list before `before` (a sibling's id), or at the end.
 * @param {BNode[]} list @param {BNode[]} nodes @param {unknown} before
 */
function insert(list, nodes, before) {
  const at = typeof before === 'string' && before ? list.findIndex((n) => n.id === before) : -1;
  list.splice(at < 0 ? list.length : at, 0, ...nodes);
}

/**
 * The target of an add, a move or a copy: an existing collection and folder.
 * @param {Store} s @param {any} op
 */
function target(s, op) {
  collection(s, op.collection);
  const folder = typeof op.folder === 'string' ? op.folder : '';
  const list = folderList(s, op.collection, folder);
  if (!list) throw new Error('That folder is gone');
  const depth = folder ? /** @type {NonNullable<ReturnType<typeof locate>>} */ (locate(s, folder)).depth + 1 : 0;
  return { list, folder, depth };
}

/**
 * One change from the window, checked, on a copy of the store. Throws a message the window
 * shows when the request is bad (a gone id, a bad address, a folder into itself, a limit).
 * @param {Store} store
 * @param {any} op
 * @returns {{ store: Store, id?: string }} the new store; the id of what an add made
 */
export function applyOp(store, op) {
  /** @type {Store} */
  const s = structuredClone(store);
  const kind = op && typeof op === 'object' ? op.op : '';
  const need = (/** @type {unknown} */ v, /** @type {string} */ what) => {
    const name = cleanName(v);
    if (!name) throw new Error(`${what} needs a name`);
    return name;
  };
  const room = (/** @type {number} */ n) => { if (total(s) + n > LIMITS.nodes) throw new Error(`At most ${LIMITS.nodes} bookmarks and folders`); };
  switch (kind) {
    case 'addCollection': {
      if (s.collections.length >= LIMITS.collections) throw new Error(`At most ${LIMITS.collections} collections`);
      const c = { id: newId(), name: need(op.name, 'A collection'), items: [] };
      s.collections.push(c);
      return { store: s, id: c.id };
    }
    case 'renameCollection':
      collection(s, op.collection).name = need(op.name, 'A collection');
      return { store: s };
    case 'removeCollection': {
      collection(s, op.collection);
      if (s.collections.length === 1) throw new Error('Houston keeps at least one collection');
      s.collections = s.collections.filter((c) => c.id !== op.collection);
      if (s.last.collection === op.collection) s.last = { collection: s.collections[0].id, folder: '' };
      return { store: s };
    }
    case 'add':
    case 'addFolder': {
      const t = target(s, op);
      room(1);
      /** @type {BNode} */
      let node;
      if (kind === 'add') {
        const url = bookmarkUrl(op.url);
        if (!url) throw new Error('Only http and https addresses can be bookmarked');
        node = { id: newId(), name: cleanName(op.name) || url, url };
        s.last = { collection: op.collection, folder: t.folder };
      } else {
        if (t.depth >= LIMITS.depth) throw new Error('Folders go at most 20 deep');
        node = { id: newId(), name: need(op.name, 'A folder'), children: [] };
      }
      insert(t.list, [node], op.before);
      return { store: s, id: node.id };
    }
    case 'rename': {
      const hit = locate(s, op.id);
      if (!hit) throw new Error('That bookmark is gone');
      hit.node.name = need(op.name, 'children' in hit.node ? 'A folder' : 'A bookmark');
      return { store: s };
    }
    case 'setUrl': {
      const hit = locate(s, op.id);
      if (!hit || !('url' in hit.node)) throw new Error('That bookmark is gone');
      const url = bookmarkUrl(op.url);
      if (!url) throw new Error('Only http and https addresses can be bookmarked');
      hit.node.url = url;
      return { store: s };
    }
    case 'remove': {
      if (!Array.isArray(op.ids)) throw new Error('Nothing to delete');
      for (const id of op.ids) {
        const hit = locate(s, id);
        if (hit) hit.list.splice(hit.index, 1);
      }
      return { store: s };
    }
    case 'move': {
      if (!Array.isArray(op.ids) || !op.ids.length) throw new Error('Nothing to move');
      const t = target(s, op);
      const hits = [...new Set(op.ids)].map((id) => locate(s, /** @type {string} */ (id)));
      if (hits.some((h) => !h)) throw new Error('That bookmark is gone');
      const nodes = /** @type {NonNullable<ReturnType<typeof locate>>[]} */ (hits).map((h) => h.node);
      for (const n of nodes) {
        if (t.folder && (n.id === t.folder || contains(n, t.folder))) throw new Error("A folder can't go inside itself");
        if (t.depth + height(n) > LIMITS.depth) throw new Error('Folders go at most 20 deep');
      }
      // Moving before one of the nodes being moved means: where it is now.
      const before = nodes.some((n) => n.id === op.before) ? nextOutside(t.list, nodes, op.before) : op.before;
      for (const n of nodes) {
        const h = /** @type {NonNullable<ReturnType<typeof locate>>} */ (locate(s, n.id));
        h.list.splice(h.index, 1);
      }
      insert(t.list, nodes, before);
      return { store: s };
    }
    case 'import': {
      const t = target(s, op);
      const nodes = cleanNodes(op.nodes, { count: 0, seen: new Set(), keepIds: false }, t.depth);
      if (!nodes.length) throw new Error('Nothing there to copy');
      room(count(nodes));
      insert(t.list, nodes, op.before);
      return { store: s };
    }
    default:
      throw new Error("Bookmarks can't do that");
  }
}

/** The first sibling at or after `before` that isn't being moved, so the moved block lands there. @param {BNode[]} list @param {BNode[]} moving @param {string} before */
function nextOutside(list, moving, before) {
  const ids = new Set(moving.map((n) => n.id));
  for (let i = list.findIndex((n) => n.id === before); i >= 0 && i < list.length; i++) if (!ids.has(list[i].id)) return list[i].id;
  return '';
}

/**
 * Every link to this address, for the address bar's ★.
 * @param {Store} s @param {string} url
 * @returns {{ id: string, name: string, collection: string, folder: string }[]}
 */
export function findUrl(s, url) {
  const want = bookmarkUrl(url);
  if (!want) return [];
  /** @type {{ id: string, name: string, collection: string, folder: string }[]} */
  const out = [];
  for (const c of s.collections) {
    const walk = (/** @type {BNode[]} */ list, /** @type {string} */ folder) => {
      for (const n of list) {
        if ('children' in n) walk(n.children, n.id);
        else if (n.url === want) out.push({ id: n.id, name: n.name, collection: c.id, folder });
      }
    };
    walk(c.items, '');
  }
  return out;
}

/**
 * Every place a bookmark can go, for a "Folder" list: each collection's top level, then its
 * folders, indented by depth.
 * @param {Store} s
 * @returns {{ collection: string, folder: string, label: string, depth: number }[]}
 */
export function places(s) {
  /** @type {{ collection: string, folder: string, label: string, depth: number }[]} */
  const out = [];
  for (const c of s.collections) {
    out.push({ collection: c.id, folder: '', label: c.name, depth: 0 });
    const walk = (/** @type {BNode[]} */ list, /** @type {number} */ depth) => {
      for (const n of list) {
        if (!('children' in n)) continue;
        out.push({ collection: c.id, folder: n.id, label: n.name, depth });
        walk(n.children, depth + 1);
      }
    };
    walk(c.items, 1);
  }
  return out;
}

/**
 * Hub's favorites or a browser's bookmarks as the first collection's content, for the one-time
 * import when bookmarks.json doesn't exist yet. Empty roots (Hub's two default folders with
 * nothing in them) come over as nothing.
 * @param {unknown} roots
 * @param {string} name
 */
export function storeFrom(roots, name) {
  const s = emptyStore(name);
  const items = cleanNodes(roots, { count: 0, seen: new Set(), keepIds: false });
  const hasLinks = (/** @type {BNode[]} */ list) => list.some((n) => !('children' in n) || hasLinks(n.children));
  if (hasLinks(items)) s.collections[0].items = items;
  return s;
}
