import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAppMcp } from '../src/main/appmcp.js';
import { registerChatIpc } from '../src/main/ipc/chat.js';

const SERVER = { url: 'http://127.0.0.1:5000/mcp', token: 't0k', close: () => {} };

test('the app MCP server: every terminal gets its address and token, and the Core is offered it until it takes it', async () => {
  const terminals = { env: {} };
  const offers = [];
  let take = false;
  let ready = null;
  const m = createAppMcp({
    start: async () => SERVER, terminals, onReady: (s) => { ready = s; }, logError: () => {}, log: () => {},
    core: { offerMcp: async (s) => { offers.push(s.url); return take; } },
  });
  await m.ready;
  assert.equal(ready, SERVER);
  assert.deepEqual(terminals.env, { HOUSTON_APP_MCP_URL: SERVER.url, HOUSTON_APP_MCP_TOKEN: 't0k', ACC_MCP_URL: SERVER.url, ACC_MCP_TOKEN: 't0k' });
  await new Promise((r) => setImmediate(r));
  take = true;
  m.offer();
  await new Promise((r) => setImmediate(r));
  m.offer();
  await new Promise((r) => setImmediate(r));
  assert.equal(offers.length, 2, 'offered at start, again on the next check, then not once the Core took it');
});

test('the app MCP server failing to start leaves the app running: no env, nothing offered', async () => {
  const terminals = { env: {} };
  const warned = [];
  let offered = 0;
  const m = createAppMcp({
    start: async () => { throw new Error('port in use'); }, terminals, onReady: () => assert.fail('not ready'), logError: () => {},
    warn: (...a) => warned.push(a), core: { offerMcp: async () => { offered++; return true; } },
  });
  await m.ready;
  m.offer();
  assert.deepEqual([terminals.env, offered, warned.length], [{}, 0, 1]);
});

test('the confirm bar allows only a real yes', () => {
  /** @type {Record<string, Function>} */
  const h = {};
  const settled = [];
  const noop = () => {};
  registerChatIpc({
    handle: (ch, fn) => { h[ch] = fn; }, callLog: { entries: [] }, activity: () => [], runs: () => [],
    chats: { conversation: { info: noop, attach: noop, send: noop, stop: noop }, list: noop, create: noop, open: noop, rename: noop, remove: noop },
    confirmations: { settle: (id, yes) => settled.push([id, yes]) },
  });
  for (const a of [true, 'true', 1, { yes: true }, null]) h['mcp:answer']('7', a);
  assert.deepEqual(settled, [[7, true], [7, false], [7, false], [7, false], [7, false]]);
});
