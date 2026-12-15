import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grantError, registerToolIpc } from '../src/main/ipc/tools.js';

/** @param {{ grant?: string | null, standing?: () => Promise<any> }} [o] */
function setup({ grant = 'nightly', standing = async () => ({ scopes: [] }) } = {}) {
  /** @type {Record<string, Function>} */
  const h = {};
  const calls = [];
  let folder = 'D:/a';
  registerToolIpc({
    handle: (ch, fn) => { h[ch] = fn; },
    cron: { info: () => {}, tasks: () => [], history: () => [], grant: async () => grant },
    core: { call: (m, p) => { calls.push([m, p]); return standing(); } },
    gitStatus: (f) => ['git', f],
    devs: { scripts: (f) => ({ scripts: [f] }), list: () => [], start: (f, s) => ['start', f, s], stop: (id) => ['stop', id], restart: (id) => ['restart', id] },
    folder: () => folder,
  });
  return { h, calls, move: (f) => { folder = f; } };
}

test('the Cronsole grant: none, the Core record, or why the Core could not say', async () => {
  assert.equal(await setup({ grant: null }).h['cronsole:grant']('t'), null);
  const s = setup();
  assert.deepEqual(await s.h['cronsole:grant']('t'), { id: 'nightly', standing: { scopes: [] } });
  assert.deepEqual(s.calls, [['standing.get', { id: 'nightly' }]]);
  const down = setup({ standing: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } });
  assert.deepEqual(await down.h['cronsole:grant']('t'), { id: 'nightly', error: 'the Houston Core is not running' });
  assert.equal(grantError(Object.assign(new Error('x'), { code: 'not_found' })), 'the Core has no standing grant by that name');
  assert.equal(grantError(Object.assign(new Error('x'), { code: 'unknown_method' })), 'the Core runs older code: restart it');
  assert.equal(grantError(new Error('boom')), 'boom');
});

test('Git and Dev always use the active workspace folder; the renderer names only a script or an id', () => {
  const s = setup();
  s.move('D:/b');
  assert.deepEqual(s.h['git:status']('C:/elsewhere'), ['git', 'D:/b']);
  assert.deepEqual(s.h['dev:info']().folder, 'D:/b');
  assert.deepEqual(s.h['dev:start']({ toString: () => 'dev' }), ['start', 'D:/b', 'dev']);
  assert.deepEqual(s.h['dev:stop']('3'), ['stop', 3]);
  assert.deepEqual(s.h['dev:restart']('4'), ['restart', 4]);
});
