import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerAppIpc } from '../src/main/ipc/app.js';

/** @param {{ showMenu?: (t: any[], closed: () => void) => void, pick?: string | null }} [o] */
function setup({ showMenu = () => {}, pick = 'C:/hub/config.json' } = {}) {
  /** @type {Record<string, Function>} */
  const h = {};
  const saved = [];
  const imported = [];
  let relaunched = 0;
  registerAppIpc({
    handle: (ch, fn) => { h[ch] = fn; },
    terminals: { ready: Promise.resolve(), list: () => ['pwsh'], shell: 'pwsh' },
    store: { settings: () => ({ quickLinks: [] }), saveLayout: (p) => saved.push(p) },
    prefs: { get: () => 'prefs', set: (k, v) => [k, v] },
    hub: { settings: () => 'hub', folder: (i) => ['folder', i], scanDepth: (i) => ['depth', i] },
    importHub: async (pickFile) => imported.push(await pickFile()), pickHubConfig: async () => pick,
    showMenu, extensions: () => [], relaunch: () => { relaunched++; }, info: () => ({ screenReader: true, layout: { sidebar: 280 } }),
  });
  return { h, saved, imported, relaunched: () => relaunched };
}

test('the layout save keeps pane sizes and flags only: a preference never rides along (HOU-SEC-009)', () => {
  const s = setup();
  s.h['layout:save']({ sidebarWidth: 300.4, chatOpen: true, adBlock: false, closeToTray: false, theme: 'light', evil: 1 });
  assert.equal(s.saved.length, 1);
  assert.deepEqual([s.saved[0].sidebarWidth, s.saved[0].chatOpen], [300, true]);
  for (const k of ['adBlock', 'closeToTray', 'theme', 'evil']) assert.equal(k in s.saved[0], false, k);
});

test('app info adds what only Electron knows to the shell list', async () => {
  const info = await setup().h['app:info']();
  assert.deepEqual([info.shell, info.shells, info.screenReader, info.layout.sidebar], ['pwsh', ['pwsh'], true, 280]);
});

test('the pop-up menu: a click wins, a close with no click is null, a bad item is refused', async () => {
  const picked = setup({ showMenu: (t, closed) => { closed(); t[2].click(); } });
  assert.equal(await picked.h['menu:popup']([{ id: 'a', label: 'A' }, '-', { id: 'b', label: 'B & C' }]), 'b');
  assert.equal(await setup({ showMenu: (_t, closed) => closed() }).h['menu:popup']([{ id: 'a', label: 'A' }]), null);
  await assert.rejects(setup().h['menu:popup']([{ id: 1, label: 'x' }]), /string id/);
});

test('the Hub import opens main\'s file dialog; the renderer names no file', async () => {
  const s = setup();
  await s.h['prefs:hub-import']('C:/Windows/System32/config/SAM');
  assert.deepEqual(s.imported, ['C:/hub/config.json']);
  s.h['prefs:restart']();
  assert.equal(s.relaunched(), 1);
});
