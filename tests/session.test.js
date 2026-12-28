import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAVED_TABS_MAX, chromeUserAgent, cleanSavedTabs, cycleTab, moveTab, orderTabs, pickTab, placeTab, savedActiveIndex, tabMenu } from '../src/shared/session.js';

test('cleanSavedTabs keeps allowed URLs in order and drops the rest', () => {
  assert.deepEqual(
    cleanSavedTabs(['https://a.com', 'about:blank', '', 'javascript:alert(1)', 5, null, 'file:///D:/x.html', 'data:text/html,x']),
    ['https://a.com', 'file:///D:/x.html'],
  );
});

test('cleanSavedTabs returns [] for anything that is not an array', () => {
  assert.deepEqual(cleanSavedTabs(undefined), []);
  assert.deepEqual(cleanSavedTabs('https://a.com'), []);
});

test('cleanSavedTabs caps the list', () => {
  const many = Array.from({ length: SAVED_TABS_MAX + 5 }, (_, i) => `https://x.com/${i}`);
  assert.equal(cleanSavedTabs(many).length, SAVED_TABS_MAX);
});

test('savedActiveIndex falls back to the last tab when the index is bad', () => {
  assert.equal(savedActiveIndex(1, 3), 1);
  assert.equal(savedActiveIndex(3, 3), 2);
  assert.equal(savedActiveIndex(-1, 3), 2);
  assert.equal(savedActiveIndex('1', 3), 2);
  assert.equal(savedActiveIndex(undefined, 0), -1);
});

test('cycleTab wraps round the strip and starts from an end when nothing is active', () => {
  assert.equal(cycleTab([7, 3, 9], 3, 1), 9);
  assert.equal(cycleTab([7, 3, 9], 9, 1), 7);
  assert.equal(cycleTab([7, 3, 9], 7, -1), 9);
  assert.equal(cycleTab([7, 3, 9], null, 1), 7);
  assert.equal(cycleTab([7, 3, 9], null, -1), 9);
  assert.equal(cycleTab([7, 3, 9], 42, 1), 7);
  assert.equal(cycleTab([], 1, 1), null);
});

test('pickTab follows Chrome: 1 to 8 pick that tab, 9 the last, out of range nothing', () => {
  const order = [7, 3, 9];
  assert.equal(pickTab(order, 1), 7);
  assert.equal(pickTab(order, 3), 9);
  assert.equal(pickTab(order, 4), null);
  assert.equal(pickTab(order, 9), 9);
  assert.equal(pickTab([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 8), 8);
  assert.equal(pickTab([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 9), 10);
  assert.equal(pickTab(order, 0), null);
  assert.equal(pickTab([], 9), null);
});

test('chromeUserAgent drops the Electron and app tokens and keeps the rest', () => {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.167 Safari/537.36';
  assert.equal(chromeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ai-command-center/0.1.0 Chrome/152.0.7977.167 Electron/44.9.3 Safari/537.36'), chrome);
  assert.equal(chromeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.7977.167 Electron/44.9.3 Safari/537.36'), chrome);
  assert.equal(chromeUserAgent(chrome), chrome);
});

test('tabMenu closes others and to the right, never the pinned tab', () => {
  const pinned = (/** @type {number} */ id) => id === 1;
  const ids = (/** @type {any[]} */ items) => items.map((i) => (i === '-' ? '-' : i.id));
  const mid = tabMenu([1, 2, 3, 4], 3, pinned, true);
  assert.deepEqual(ids(mid.items), ['reload', 'duplicate', 'copy', '-', 'pin', 'mute', 'left', 'right-move', '-', 'close', 'others', 'right']);
  assert.deepEqual(mid.others, [2, 4]);
  assert.deepEqual(mid.right, [4]);
  const pin = tabMenu([1, 2], 1, pinned, true);
  assert.deepEqual(ids(pin.items), ['reload', 'duplicate', 'copy', '-', 'pin', 'mute', '-', 'others', 'right']);
  assert.deepEqual(ids(tabMenu([1], 1, pinned, false).items), ['reload', '-', 'pin']);
});

test('tabMenu pins, mutes and moves a tab, within the pinned tabs or the rest', () => {
  const pinned = (/** @type {number} */ id) => id <= 2;
  const labels = (/** @type {any[]} */ items) => items.filter((i) => i !== '-').map((i) => i.label);
  // The first unpinned tab can't move left past the pinned ones; a muted one offers Unmute.
  const first = tabMenu([1, 2, 3, 4], 3, pinned, true, { muted: true });
  assert.deepEqual(labels(first.items).slice(3, 6), ['Pin tab', 'Unmute tab', 'Move right']);
  assert.deepEqual(first.moves, { left: null, right: [1, 2, 4, 3] });
  // A pinned tab unpins and moves among the pinned; no Close for it.
  const pin = tabMenu([1, 2, 3, 4], 2, pinned, true);
  assert.deepEqual(labels(pin.items), ['Reload', 'Duplicate', 'Copy address', 'Unpin tab', 'Mute tab', 'Move left', 'Close other tabs', 'Close tabs to the right']);
  assert.deepEqual(pin.moves, { left: [2, 1, 3, 4], right: null });
  // The app's own pinned tab (Cronsole's) has no Unpin, and a tab with no address nothing to mute.
  assert.deepEqual(labels(tabMenu([1, 3], 1, pinned, false, { fixed: true }).items), ['Reload', 'Close other tabs', 'Close tabs to the right']);
});

test('moveTab drops a tab before or after another, never across the pinned line', () => {
  const pinned = (/** @type {number} */ id) => id === 1;
  assert.deepEqual(moveTab([1, 2, 3, 4], 4, 2, false, pinned), [1, 4, 2, 3]);
  assert.deepEqual(moveTab([1, 2, 3, 4], 2, 4, true, pinned), [1, 3, 4, 2]);
  assert.deepEqual(moveTab([1, 2, 3, 4], 2, 3, false, pinned), [1, 2, 3, 4]);
  const order = [1, 2, 3];
  for (const [id, target] of [[2, 1], [1, 2], [2, 2], [9, 2], [2, 9]]) assert.equal(moveTab(order, id, target, true, pinned), order);
});

test('placeTab puts a tab just pinned last of the pinned, and one just unpinned first of the rest', () => {
  assert.deepEqual(placeTab([1, 2, 3, 4], 4, (id) => id === 1 || id === 4), [1, 4, 2, 3]);
  assert.deepEqual(placeTab([1, 2, 3, 4], 1, (id) => id === 2), [2, 1, 3, 4]);
  assert.deepEqual(placeTab([1, 2, 3], 3, (id) => id === 3), [3, 1, 2]);
});

test('orderTabs follows the ids asked for and keeps every open tab exactly once', () => {
  assert.deepEqual(orderTabs([1, 2, 3], [3, 1, 2]), [3, 1, 2]);
  assert.deepEqual(orderTabs([1, 2, 3], [3, 3, 9, '1', null]), [3, 1, 2]);
  for (const bad of [undefined, 'x', {}, 5]) assert.deepEqual(orderTabs([1, 2], bad), [1, 2]);
});
