import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Activity } from '../src/shared/activity.js';
import { createMcpSources } from '../src/main/mcp-sources.js';

/** A window with one signed-in tab and one the agent opened; `answer` is what the bar says to each ask. */
function setup(answer = true) {
  const asked = [];
  const opened = [];
  let page = 'https://mail.example/inbox';
  const tabs = {
    list: () => [{ id: 1, url: page, active: true }, { id: 2, url: 'https://example.com/', cookieless: true }],
    text: async (id) => ({ url: id === 1 ? page : 'https://example.com/', text: 't' }),
    create: (url, o) => { opened.push([url, o]); return { id: 3 }; },
  };
  /** @type {ReturnType<typeof createMcpSources>} */
  let made;
  const send = (/** @type {string} */ ch, /** @type {any} */ ask) => {
    if (ch !== 'mcp:confirm') return;
    asked.push(ask);
    setImmediate(() => made.confirmations.settle(ask.id, answer));
  };
  made = createMcpSources({
    send, nudge: () => {}, activity: new Activity(), workChanged: () => {}, tabs, terminals: { defaultFolder: (f) => f },
    hub: {}, cron: {}, tracker: {}, store: { layout: () => ({}), recent: () => [] }, bookmarks: async () => ({ collections: [] }),
    openInHub: async () => {}, folder: () => os.tmpdir(), workspace: () => 'w',
  });
  return { ...made, asked, opened, move: (/** @type {string} */ u) => { page = u; } };
}

test('open_tab asks once per address and opens it cookieless; a denied ask opens nothing (HOU-SEC-001)', async () => {
  const s = setup();
  await s.sources.openTab('https://a.example/x', true, undefined, 'claude-code');
  await s.sources.openTab('https://a.example/x', true, undefined, 'claude-code');
  await s.sources.openTab('https://a.example/y', true, undefined, 'claude-code');
  assert.deepEqual(s.asked.map((a) => [a.open, a.page, a.client]), [['https://a.example/x', 'a.example', 'claude-code'], ['https://a.example/y', 'a.example', 'claude-code']]);
  assert.deepEqual(s.opened.map(([, o]) => o.cookieless), [true, true, true]);
  const no = setup(false);
  assert.equal(await no.sources.openTab('https://b.example/', true, undefined, undefined), null);
  assert.equal(no.opened.length, 0);
});

test('read_tab asks for a signed-in tab once per page, never for its own, and refuses a page that moved while asked', async () => {
  const s = setup();
  await s.sources.readTab(1, undefined, 'c');
  await s.sources.readTab(1, undefined, 'c');
  await s.sources.readTab(2, undefined, 'c');
  assert.deepEqual(s.asked.map((a) => a.read), ['https://mail.example/inbox']);
  s.move('https://mail.example/other');
  await s.sources.readTab(undefined, undefined, 'c');
  assert.equal(s.asked.length, 2, 'a new page in the same tab asks again');
  assert.equal(await setup(false).sources.readTab(1, undefined, 'c'), null);

  // The tab navigates between the list and the read: what comes back is refused.
  const moved = createMovedTab(async () => ({ url: 'https://evil.example/', text: 'x' }));
  await assert.rejects(moved.sources.readTab(1, undefined, 'c'), /moved to another page/);
});

test('terminal_run refuses a folder that does not exist before asking', async () => {
  const s = setup();
  await assert.rejects(s.sources.runCommand('dir', path.join(os.tmpdir(), 'no-such-folder-houston-test'), undefined, 'c'), /cwd is not a folder/);
  assert.equal(s.asked.length, 0);
});

/** @param {() => Promise<{ url: string, text: string }>} text */
function createMovedTab(text) {
  /** @type {ReturnType<typeof createMcpSources>} */
  let made;
  made = createMcpSources({
    send: (ch, ask) => { if (ch === 'mcp:confirm') setImmediate(() => made.confirmations.settle(ask.id, true)); },
    nudge: () => {}, activity: new Activity(), workChanged: () => {},
    tabs: { list: () => [{ id: 1, url: 'https://mail.example/inbox', active: true }], text },
    terminals: {}, hub: {}, cron: {}, tracker: {}, store: { layout: () => ({}), recent: () => [] }, bookmarks: async () => ({ collections: [] }),
    openInHub: async () => {}, folder: () => os.tmpdir(), workspace: () => 'w',
  });
  return made;
}
