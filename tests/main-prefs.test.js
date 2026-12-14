import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPrefs } from '../src/main/prefs.js';

function setup() {
  const layout = { theme: 'dark', closeToTray: false, defaultShell: 'gone', termFontSize: 14 };
  const settings = { quickLinks: [{ label: 'a', url: 'https://a.example/' }], newsSources: [] };
  const writes = [];
  const applied = [];
  const prefs = createPrefs({
    store: {
      layout: () => ({ ...layout }), rawSettings: () => ({}), settings: () => settings,
      saveSetting: (k, v) => { writes.push(['settings', k, v]); settings[k] = v; },
      saveLayout: (p) => { writes.push(['layout', ...Object.entries(p)[0]]); Object.assign(layout, p); },
    },
    terminals: { list: () => [{ id: 'pwsh' }, { id: 'cmd' }] },
    hub: { importable: async () => false },
    sidebarFolders: async () => [],
    settingsData: async () => ({ core: null, chat: { missing: [] }, cronsole: { configured: false }, workspace: {}, profile: { active: 'default', name: 'default', list: [] } }),
    applied: (c) => applied.push(c.key),
  });
  return { prefs, writes, applied, layout };
}

test('Settings: a shell that is gone shows the first one; the default links show as none of your own', async () => {
  const { prefs } = setup();
  const p = await prefs.get();
  assert.equal(p.defaultShell, 'pwsh');
  assert.deepEqual(p.quickLinks, [], 'no quickLinks in settings.json: the defaults are shown, not listed as yours');
  assert.equal(p.quickLinksShown.length, 1);
  assert.ok(Array.isArray(p.readOnly));
});

test('Settings: each change is checked, written to its file, then applied; closeToTray is left to the window, which writes it', async () => {
  const { prefs, writes, applied } = setup();
  const after = await prefs.set('theme', 'light');
  assert.equal(after.theme, 'light');
  await prefs.set('closeToTray', true);
  await prefs.set('defaultShell', 'cmd');
  assert.deepEqual(writes, [['layout', 'theme', 'light'], ['layout', 'defaultShell', 'cmd']]);
  assert.deepEqual(applied, ['theme', 'closeToTray', 'defaultShell']);
  await assert.rejects(prefs.set('defaultShell', 'not-a-shell'));
  await assert.rejects(prefs.set('noSuchPref', 1));
  assert.equal(writes.length, 2, 'a refused change writes nothing');
});
