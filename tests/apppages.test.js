import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appPages, createSettings } from '../src/main/apppages.js';

test('Settings data: counts, the active workspace, and what the Core and profile say', async () => {
  const s = createSettings({
    store: { settings: () => ({ quickLinks: [1, 2], newsSources: [1], feedIndex: 'D:/feed.md' }), layout: () => ({ bookmarkSource: 'edge', adBlock: true, closeToTray: false }) },
    chat: () => ({ model: 'x' }), cronsole: () => ({ ok: true }), mcpUrl: () => 'http://127.0.0.1:1/mcp',
    workspace: () => ({ count: 3, name: 'Lab', folder: 'D:/lab', tabs: 4, terminals: 2 }),
    coreSettings: async () => ({ running: true }), profileInfo: async () => ({ active: 'default' }),
  });
  const d = await s.data();
  assert.deepEqual(
    [d.quickLinks, d.newsSources, d.feedIndex, d.bookmarkSource, d.adBlock, d.closeToTray, d.mcpUrl, d.workspaces, d.workspace, d.core, d.profile],
    [2, 1, 'D:/feed.md', 'edge', true, false, 'http://127.0.0.1:1/mcp', 3, { name: 'Lab', folder: 'D:/lab', tabs: 4, terminals: 2 }, { running: true }, { active: 'default' }],
  );
});

test('app pages: every acc:// host renders, the Git diff in the active folder, Health read when it renders', async () => {
  let health = null;
  const pages = appPages({
    cron: { page: (u) => `run ${u}` }, devs: { page: (u) => `dev ${u}` }, tracker: { page: (u) => `log ${u}` },
    health: () => health, gitDiff: (f, u) => `diff ${f} ${u}`, folder: () => 'D:/lab',
    transcriptPage: (u) => `t ${u}`, sessionPage: (u) => `s ${u}`, identitiesPage: () => 'ids', settingsPage: () => 'settings',
    hub: { overview: async () => ({ projects: [] }) }, now: () => 0,
  });
  assert.deepEqual(Object.keys(pages), ['run', 'git', 'dev', 'runlog', 'transcript', 'session', 'settings', 'health', 'identities', 'projects']);
  assert.equal(await pages.git.render('acc://git/a.js'), 'diff D:/lab acc://git/a.js');
  health = { page: () => 'healthy' };
  assert.equal(pages.health.render(), 'healthy');
  assert.match(await pages.projects.render(), /Projects/);
});
