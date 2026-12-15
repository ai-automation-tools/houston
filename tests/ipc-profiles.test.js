import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerProfileIpc } from '../src/main/ipc/profiles.js';

/** @param {{ open?: { terminals: number, devServers: number }, confirmed?: boolean, coreDown?: boolean }} [o] */
function setup({ open = { terminals: 0, devServers: 0 }, confirmed = false, coreDown = false } = {}) {
  /** @type {Record<string, Function>} */
  const h = {};
  const relaunched = [];
  const asked = [];
  const created = [];
  const profiles = [{ id: 'default', displayName: 'Default' }, { id: 'client-work', displayName: 'Client Work', preset: 'quarantine' }];
  const { profileInfo } = registerProfileIpc({
    handle: (ch, fn) => { h[ch] = fn; },
    core: {
      call: async (m, p) => {
        if (coreDown) throw Object.assign(new Error('not running'), { code: 'ENOENT' });
        if (m === 'profile.list') return profiles;
        if (m === 'profile.create') { created.push(p); return p; }
        throw new Error(m);
      },
    },
    workspaces: { info: () => 'info', switchTo: (id) => ['switch', id], add: (i) => ['add', i], remove: (id) => ['remove', id] },
    activeProfile: () => 'default', pickFolder: async (title, at) => `${title} @ ${at}`,
    confirm: async (warn, yes) => { asked.push([warn.type, yes]); return confirmed; },
    startFolder: async () => 'D:\\Projects', open: () => open, relaunchInto: (id) => relaunched.push(id), onWindows: true,
  });
  return { h, profileInfo, relaunched, asked, created };
}

test('switching profile: the same one does nothing, an unknown one is refused, Cancel never restarts (HOU-UX-012)', async () => {
  const s = setup({ open: { terminals: 2, devServers: 1 } });
  assert.equal(await s.h['profile:switch']('default'), false);
  await assert.rejects(s.h['profile:switch']('nope'), /no profile nope/);
  assert.equal(await s.h['profile:switch']('client-work'), false);
  assert.deepEqual(s.asked, [['question', 'Switch and restart']]);
  assert.deepEqual(s.relaunched, []);
  const yes = setup({ open: { terminals: 1, devServers: 0 }, confirmed: true });
  assert.equal(await yes.h['profile:switch']('client-work'), true);
  assert.deepEqual(yes.relaunched, ['client-work']);
  // Nothing open: nothing to warn about, so it switches without a box.
  const quiet = setup();
  assert.equal(await quiet.h['profile:switch']('client-work'), true);
  assert.deepEqual([quiet.asked.length, quiet.relaunched], [0, ['client-work']]);
});

test('profile info falls back to the active profile when the Core is down; New profile takes its id from the name', async () => {
  assert.deepEqual(await setup({ coreDown: true }).profileInfo(), { active: 'default', name: 'default', list: [{ id: 'default', displayName: 'default', preset: null }] });
  const s = setup();
  const info = await s.profileInfo();
  assert.deepEqual([info.name, info.list.map((p) => p.preset)], ['Default', [null, 'quarantine']]);
  await s.h['profile:create']({ name: 'Client Work' });
  assert.equal(s.created[0].id, 'client-work-2', 'taken: the next free id');
  assert.equal(await s.h['workspace:pick'](), 'Open a folder as a workspace @ D:\\Projects');
  assert.deepEqual(s.h['workspace:remove'](7), ['remove', '7']);
});
