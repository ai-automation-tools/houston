// Houston's own bookmarks (src/shared/bookmarks.js): read once from the profile's
// bookmarks.json, changed only through applyOp(), saved after every change. The first run,
// with no file yet, brings Project Hub's favorites over as the first collection; Hub's own
// file is left as it is.

import { applyOp, cleanStore, emptyStore, storeFrom } from '../shared/bookmarks.js';
import { hub } from './hub.js';
import { store } from './store.js';

/** @type {Promise<import('../shared/bookmarks.js').Store> | null} */
let loaded = null;

/** The store, loaded (and on the first run, made) once. */
export function bookmarks() {
  loaded ??= (async () => {
    const raw = store.rawBookmarks();
    if (raw) return cleanStore(raw);
    // Hub not answering: start empty, unsaved, so the next launch tries again (unless a change saves it first).
    const favs = await hub.favorites().catch(() => null);
    if (!favs) return emptyStore();
    const first = storeFrom(favs.roots, 'Bookmarks');
    store.saveBookmarks(first);
    return first;
  })();
  return loaded;
}

/**
 * One change the window asked for. A refused one throws its reason and saves nothing.
 * @param {unknown} op
 */
export function bookmarkOp(op) {
  // One at a time, so two quick drops can't both start from the same store and lose one.
  const run = queue.then(async () => {
    const out = applyOp(await bookmarks(), op);
    store.saveBookmarks(out.store);
    loaded = Promise.resolve(out.store);
    return out;
  });
  queue = run.catch(() => {});
  return run;
}

/** @type {Promise<unknown>} */
let queue = Promise.resolve();
