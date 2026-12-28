import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorkspaces } from '../src/main/workspace.js';
import { cleanWorkspaces } from '../src/shared/workspaces.js';

const dir = fs.realpathSync.native(os.tmpdir());
const other = fs.mkdtempSync(path.join(dir, 'houston-ws-'));
// drivePath takes a drive-letter path, so the folder workspaces are only built on Windows.
const win = process.platform === 'win32';
after(() => fs.rmSync(other, { recursive: true, force: true }));

/** Fake tabs, terminals and store: what the controller drives, recorded. */
function rig({ busy = false, saved = /** @type {unknown} */ (null) } = {}) {
  let nextId = 1;
  /** @type {{ id: number, url: string }[]} */
  let open = [];
  let activeTab = -1;
  const sent = /** @type {[string, any][]} */ ([]);
  const writes = /** @type {any[]} */ ([]);
  const removedChats = /** @type {string[]} */ ([]);
  const switched = /** @type {string[]} */ ([]);
  /** @type {Record<string, string[]>} */
  const live = {};
  const tabs = {
    snapshot: () => ({ urls: open.map((t) => t.url), active: open.findIndex((t) => t.id === activeTab), pinned: open.filter((t) => t.pinned).map((t) => t.url) }),
    setPinned: (/** @type {number} */ id, /** @type {boolean} */ on) => { const t = open.find((x) => x.id === id); if (t) t.pinned = on; },
    create: (/** @type {string} */ url) => { const t = { id: nextId++, url }; open.push(t); return t; },
    activate: (/** @type {number} */ id) => { activeTab = id; },
    closeAll: () => { open = []; activeTab = -1; },
  };
  const store = {
    workspaces: () => cleanWorkspaces(saved),
    saveWorkspaces: (/** @type {any} */ s) => writes.push(structuredClone(s)),
    removeChats: (/** @type {string} */ id) => removedChats.push(id),
  };
  const ws = createWorkspaces({
    store, tabs, send: (c, v) => sent.push([c, v]),
    terminals: { folders: (id) => live[id] ?? [] },
    chatBusy: () => busy,
    onSwitched: (id) => switched.push(id),
  });
  return { ws, tabs, open: () => open, sent, writes, removedChats, switched, live, setBusy: (/** @type {boolean} */ b) => { busy = b; } };
}

const two = win ? {
  active: 'default',
  list: [
    { id: 'default', name: 'Default', tabs: ['https://a.example/', 'https://b.example/'], activeTab: 1 },
    { id: 'app', name: 'App', folder: other, tabs: ['https://c.example/', 'acc://start/'], activeTab: 0 },
  ],
} : null;

test('restore reopens the saved tabs and their active one; Home opens none and keeps them', () => {
  const r = rig({ saved: { list: [{ id: 'default', tabs: ['https://a.example/', 'https://b.example/'], activeTab: 1 }] } });
  r.ws.restore(false);
  assert.deepEqual(r.open().map((t) => t.url), ['https://a.example/', 'https://b.example/']);
  assert.equal(r.tabs.snapshot().active, 1);

  const h = rig({ saved: { list: [{ id: 'default', tabs: ['https://a.example/'], activeTab: 0 }] } });
  h.ws.restore(true);
  h.ws.saveNow();
  assert.deepEqual(h.open(), []);
  assert.deepEqual(h.writes.at(-1).list[0].tabs, ['https://a.example/'], 'left on Home, the unopened tabs are kept');
});

test('a pinned tab is saved by its address and comes back pinned, one tab for each pin', () => {
  const page = 'https://a.example/';
  const r = rig({ saved: { list: [{ id: 'default', tabs: [page, page, 'https://b.example/'], pinned: [page, 'javascript:alert(1)'], activeTab: 0 }] } });
  r.ws.restore(false);
  assert.deepEqual(r.open().map((t) => Boolean(t.pinned)), [true, false, false]);
  r.tabs.setPinned(r.open()[2].id, true);
  r.ws.saveNow();
  assert.deepEqual(r.writes.at(-1).list[0].pinned, [page, 'https://b.example/']);
});

test('switching snapshots the tabs and live terminals, then opens the other workspace', { skip: !win }, () => {
  const r = rig({ saved: two });
  r.ws.restore(false);
  r.live.default = ['D:\\work'];
  const out = r.ws.switchTo('app');
  assert.equal(r.ws.active, 'app');
  assert.deepEqual(r.open().map((t) => t.url), ['https://c.example/'], 'a saved acc://start/ is not reopened');
  assert.deepEqual(r.switched, ['app']);
  assert.deepEqual(r.sent.at(-1), ['workspace:changed', out]);
  const saved = r.writes.at(-1);
  assert.equal(saved.active, 'app');
  const def = saved.list.find((/** @type {any} */ w) => w.id === 'default');
  assert.deepEqual([def.tabs, def.activeTab, def.terminals], [['https://a.example/', 'https://b.example/'], 1, ['D:\\work']]);
});

test('no switch while the chat is answering, nor to a workspace that does not exist', { skip: !win }, () => {
  const r = rig({ saved: two, busy: true });
  assert.throws(() => r.ws.switchTo('app'), /Wait for the chat/);
  r.setBusy(false);
  assert.throws(() => r.ws.switchTo('gone'), /No workspace gone/);
  assert.equal(r.ws.active, 'default');
  assert.deepEqual(r.switched, []);
});

test('removing the active workspace switches to the first, then drops it and its chats', { skip: !win }, () => {
  const r = rig({ saved: { ...two, active: 'app' } });
  const out = r.ws.remove('app');
  assert.equal(r.ws.active, 'default');
  assert.equal(r.ws.count, 1);
  assert.deepEqual(r.removedChats, ['app']);
  assert.deepEqual(r.sent.at(-1), ['workspace:changed', out]);
  assert.ok(!r.writes.at(-1).list.some((/** @type {any} */ w) => w.id === 'app'));
});

test('add refuses a path that is not a folder, and switches to a new one', { skip: !win }, () => {
  const r = rig();
  assert.throws(() => r.ws.add({ folder: path.join(other, 'missing') }), /Not a folder/);
  assert.throws(() => r.ws.add(null), /Not a folder/);
  const out = r.ws.add({ folder: other, name: 'Other' });
  assert.equal(r.ws.count, 2);
  assert.equal(out.folder, other);
  assert.notEqual(r.ws.active, 'default');
});
