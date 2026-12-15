import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createBlocking } from '../src/main/blocking.js';

/** @param {{ adBlock?: boolean, load?: () => Promise<any> }} [o] */
function setup({ adBlock = true, load } = {}) {
  const layout = { adBlock };
  const menus = [];
  const calls = [];
  const logged = [];
  const blocker = { enableBlockingInSession: (s) => calls.push(['on', s]), disableBlockingInSession: (s) => calls.push(['off', s]) };
  const b = createBlocking({
    session: 'browse', store: { layout: () => layout, saveLayout: (p) => Object.assign(layout, p) },
    load: load ?? (async () => blocker), buildMenu: (items) => menus.push(items),
    extensionItems: () => [{ label: 'uBlock' }], log: (...a) => logged.push(a), defer: (fn) => fn(),
  });
  return { b, layout, menus, calls, logged };
}

test('ad blocking: the item waits for the lists, then follows the setting', async () => {
  const s = setup();
  assert.deepEqual([s.menus[0][0].label, s.menus[0][0].enabled], ['Block ads and trackers (loading lists…)', false]);
  assert.deepEqual(s.menus[0].slice(1).map((i) => i.type ?? i.label), ['separator', 'uBlock']);
  await s.b.ready;
  assert.deepEqual(s.calls, [['on', 'browse']], 'on at load, since the setting is on');
  const item = s.menus.at(-1)[0];
  assert.deepEqual([item.label, item.enabled, item.checked], ['Block ads and trackers', true, true]);
  item.click({ checked: false });
  assert.deepEqual([s.layout.adBlock, s.calls.at(-1)], [false, ['off', 'browse']]);
  s.b.apply(true);
  assert.deepEqual(s.calls.at(-1), ['on', 'browse']);
});

test('ad blocking: off stays off at load, and lists that fail to load leave browsing unblocked', async () => {
  const off = setup({ adBlock: false });
  await off.b.ready;
  assert.deepEqual(off.calls, []);
  const bad = setup({ load: async () => { throw new Error('offline'); } });
  await bad.b.ready;
  bad.b.apply(true);
  assert.equal(bad.logged.length, 1);
  assert.equal(bad.menus.at(-1)[0].enabled, false);
});
