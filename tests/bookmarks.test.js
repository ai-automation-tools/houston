import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, applyOp, bookmarkUrl, cleanStore, emptyStore, findUrl, isBrowserSource, locate, places, storeFrom } from '../src/shared/bookmarks.js';

/** A store with one collection: a folder "Docs" holding two links, and a link at the top. */
function sample() {
  let s = emptyStore('Work');
  const col = s.collections[0].id;
  const docs = applyOp(s, { op: 'addFolder', collection: col, name: 'Docs' });
  s = docs.store;
  s = applyOp(s, { op: 'add', collection: col, folder: docs.id, name: 'MDN', url: 'https://developer.mozilla.org/' }).store;
  s = applyOp(s, { op: 'add', collection: col, folder: docs.id, name: 'Node', url: 'https://nodejs.org/' }).store;
  const top = applyOp(s, { op: 'add', collection: col, name: 'Example', url: 'https://example.com/' });
  return { s: top.store, col, docs: /** @type {string} */ (docs.id), top: /** @type {string} */ (top.id) };
}
const names = (/** @type {any[]} */ list) => list.map((n) => n.name);

test('only http and https addresses are bookmarks', () => {
  assert.equal(bookmarkUrl('https://example.com'), 'https://example.com/');
  for (const bad of ['javascript:alert(1)', 'file:///C:/x', 'acc://shell/', 'not a url', 42, 'https://example.com/' + 'a'.repeat(5000)]) assert.equal(bookmarkUrl(bad), null);
  const { s, col } = sample();
  assert.throws(() => applyOp(s, { op: 'add', collection: col, url: 'javascript:alert(1)' }), /http and https/);
});

test('add, rename, change the address and delete; a request names ids, and a gone id changes nothing', () => {
  const { s, col, docs, top } = sample();
  assert.deepEqual(names(s.collections[0].items), ['Docs', 'Example']);
  assert.deepEqual(s.last, { collection: col, folder: '' }, 'the last add is where the ☆ offers next');
  let t = applyOp(s, { op: 'rename', id: top, name: '  Example\u200b site ' }).store;
  assert.equal(locate(t, top)?.node.name, 'Example site', 'invisible characters taken out');
  t = applyOp(t, { op: 'setUrl', id: top, url: 'https://example.org' }).store;
  assert.equal(/** @type {any} */ (locate(t, top)?.node).url, 'https://example.org/');
  assert.throws(() => applyOp(t, { op: 'setUrl', id: docs, url: 'https://x.example/' }), /gone/, 'a folder has no address');
  assert.throws(() => applyOp(t, { op: 'rename', id: top, name: '   ' }), /needs a name/);
  t = applyOp(t, { op: 'remove', ids: [docs, 'no-such-id'] }).store;
  assert.deepEqual(names(t.collections[0].items), ['Example site'], 'a folder goes with what is in it');
  assert.equal(s.collections[0].items.length, 2, "the store passed in isn't changed");
  assert.throws(() => applyOp(s, { op: 'writeFile', path: 'C:/x' }), /can't do that/);
});

test('move: reorder, into a folder, to another collection, never into itself', () => {
  const { s, col, docs, top } = sample();
  let t = applyOp(s, { op: 'move', ids: [top], collection: col, before: docs }).store;
  assert.deepEqual(names(t.collections[0].items), ['Example', 'Docs']);
  t = applyOp(t, { op: 'move', ids: [top], collection: col, folder: docs }).store;
  assert.deepEqual(names(t.collections[0].items), ['Docs']);
  assert.deepEqual(names(/** @type {any} */ (locate(t, docs)?.node).children), ['MDN', 'Node', 'Example']);
  const sub = applyOp(t, { op: 'addFolder', collection: col, folder: docs, name: 'Sub' });
  assert.throws(() => applyOp(sub.store, { op: 'move', ids: [docs], collection: col, folder: sub.id }), /inside itself/);
  assert.throws(() => applyOp(sub.store, { op: 'move', ids: [docs], collection: col, folder: docs }), /inside itself/);
  const other = applyOp(t, { op: 'addCollection', name: 'Personal' });
  t = applyOp(other.store, { op: 'move', ids: [docs], collection: other.id }).store;
  assert.deepEqual(t.collections.map((c) => names(c.items)), [[], ['Docs']]);
  assert.throws(() => applyOp(t, { op: 'move', ids: [docs], collection: 'nope' }), /collection is gone/);
});

test('moving a block before one of its own members keeps it in place', () => {
  let s = emptyStore();
  const col = s.collections[0].id;
  const ids = [];
  for (const n of ['a', 'b', 'c', 'd']) {
    const r = applyOp(s, { op: 'add', collection: col, name: n, url: `https://${n}.example/` });
    s = r.store;
    ids.push(r.id);
  }
  const t = applyOp(s, { op: 'move', ids: [ids[1], ids[2]], collection: col, before: ids[1] }).store;
  assert.deepEqual(names(t.collections[0].items), ['a', 'b', 'c', 'd']);
  const u = applyOp(s, { op: 'move', ids: [ids[3], ids[0]], collection: col, before: ids[1] }).store;
  assert.deepEqual(names(u.collections[0].items), ['d', 'a', 'b', 'c'], 'in the order asked');
});

test('collections: add, rename, remove, but never the last one', () => {
  const { s, col } = sample();
  const r = applyOp(s, { op: 'addCollection', name: 'Research' });
  let t = applyOp(r.store, { op: 'renameCollection', collection: r.id, name: 'Reading' }).store;
  assert.deepEqual(t.collections.map((c) => c.name), ['Work', 'Reading']);
  t = applyOp(t, { op: 'removeCollection', collection: col }).store;
  assert.deepEqual(t.last, { collection: r.id, folder: '' }, 'the ☆ moves to a collection that is still there');
  assert.throws(() => applyOp(t, { op: 'removeCollection', collection: r.id }), /at least one/);
  assert.throws(() => applyOp(t, { op: 'addCollection', name: '' }), /needs a name/);
});

test('copying from a browser keeps folders and http(s) links only, with new ids', () => {
  const { s, col, docs } = sample();
  const nodes = [{ name: 'Bar', children: [{ name: 'GH', url: 'https://github.com/', id: docs }, { name: 'bad', url: 'chrome://settings' }] }, { name: 'JS', url: 'javascript:void 0' }];
  const t = applyOp(s, { op: 'import', collection: col, nodes }).store;
  const bar = /** @type {any} */ (t.collections[0].items.at(-1));
  assert.equal(bar.name, 'Bar');
  assert.deepEqual(names(bar.children), ['GH']);
  assert.notEqual(bar.children[0].id, docs, "an id from outside isn't kept");
  assert.throws(() => applyOp(s, { op: 'import', collection: col, nodes: [{ url: 'chrome://x' }] }), /Nothing there/);
});

test('findUrl and places: what the ☆ shows and offers', () => {
  const { s, col, docs } = sample();
  assert.deepEqual(findUrl(s, 'https://nodejs.org').map((h) => [h.name, h.folder]), [['Node', docs]]);
  assert.deepEqual(findUrl(s, 'https://nowhere.example/'), []);
  assert.deepEqual(places(s).map((p) => [p.label, p.depth, p.collection === col]), [['Work', 0, true], ['Docs', 1, true]]);
});

test('a hand-broken bookmarks.json comes back usable, and repeated ids are made unique', () => {
  assert.equal(cleanStore(null).collections.length, 1);
  assert.equal(cleanStore({ collections: [] }).collections.length, 1);
  const s = cleanStore({ collections: [{ id: 'c1', name: '', items: [{ id: 'x', name: 'A', url: 'https://a.example/' }, { id: 'x', name: 'B', url: 'https://b.example/' }, { name: 'F', children: 'nope' }, 'junk'] }], last: { collection: 'c1', folder: 'missing' } });
  const items = s.collections[0].items;
  assert.equal(s.collections[0].name, 'Bookmarks');
  assert.deepEqual(names(items), ['A', 'B'], 'a folder whose children are not a list, and junk, are dropped');
  assert.notEqual(items[0].id, items[1].id);
  assert.deepEqual(s.last, { collection: 'c1', folder: '' });
});

test('limits: depth and count', () => {
  let s = emptyStore();
  const col = s.collections[0].id;
  let folder = '';
  for (let i = 0; i < LIMITS.depth; i++) {
    const r = applyOp(s, { op: 'addFolder', collection: col, folder, name: `f${i}` });
    s = r.store;
    folder = /** @type {string} */ (r.id);
  }
  assert.throws(() => applyOp(s, { op: 'addFolder', collection: col, folder, name: 'too deep' }), /20 deep/);
  const many = Array.from({ length: LIMITS.nodes + 5 }, (_, i) => ({ name: `${i}`, url: `https://e.example/${i}` }));
  const big = cleanStore({ collections: [{ id: 'c', name: 'Big', items: many }] });
  assert.equal(big.collections[0].items.length, LIMITS.nodes);
  assert.throws(() => applyOp(big, { op: 'add', collection: 'c', url: 'https://one-more.example/' }), /At most/);
});

test("the first run brings Hub's favorites over, and empty default folders as nothing", () => {
  assert.deepEqual(storeFrom([{ name: 'Favorites bar', children: [] }, { name: 'Other favorites', children: [] }], 'Bookmarks').collections[0].items, []);
  const s = storeFrom([{ name: 'Favorites bar', children: [{ name: 'Ex', url: 'https://example.com/' }] }], 'Bookmarks');
  assert.deepEqual(names(s.collections[0].items), ['Favorites bar']);
  assert.equal(findUrl(s, 'https://example.com/').length, 1);
});

test("the Bookmarks tab's source: a collection, or a browser's bookmarks", () => {
  for (const s of ['', '@hub-favorites', '@col:abc']) assert.equal(isBrowserSource(s), false, s);
  assert.equal(isBrowserSource('chrome:Default'), true);
});
