import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { listenerProblem, listeners } from '../../core/listener.js';

const WIN = process.platform === 'win32';
const URL_ = 'http://127.0.0.1:4100/mcp';
const on = (/** @type {any[]} */ found) => ({ platform: 'win32', list: async () => found });

test('listenerProblem: every listener on the port must run as this user (HOU-SEC-019)', async () => {
  assert.equal(await listenerProblem(URL_, on([{ pid: 1, name: 'node.exe', same: true }])), null);
  assert.equal(await listenerProblem(URL_, on([])), 'nothing is listening on port 4100');
  // One of two listeners (IPv4 and IPv6, say) belongs to someone else: refused.
  assert.equal(await listenerProblem(URL_, on([{ pid: 1, name: 'node.exe', same: true }, { pid: 2, name: 'evil.exe', same: false }])),
    "port 4100 is held by evil.exe (pid 2), which doesn't run as you, so its headers aren't sent");
  assert.match(await listenerProblem(URL_, on([{ pid: 3, name: null, same: false }])) ?? '', /a process \(pid 3\)/);
  assert.match(await listenerProblem(URL_, { platform: 'win32', list: async () => { throw new Error('Get-NetTCPConnection failed\nmore'); } }) ?? '', /^Windows wouldn't say which process listens on port 4100 \(Get-NetTCPConnection failed\)$/);
  assert.equal(await listenerProblem('http://localhost/mcp', { platform: 'win32', list: async (p) => [{ pid: p, name: 'x', same: true }] }), null, 'no port is 80');
  assert.equal(await listenerProblem(URL_, { platform: 'linux', list: async () => { throw new Error('not asked'); } }), null);
});

test('listeners finds this process on a port it listens on, as this user', { skip: !WIN && 'Windows only' }, async (t) => {
  const s = http.createServer();
  await new Promise((r) => s.listen(0, '127.0.0.1', () => r(undefined)));
  t.after(() => s.close());
  const port = /** @type {import('node:net').AddressInfo} */ (s.address()).port;
  const found = await listeners(port);
  assert.deepEqual(found.map((l) => [l.pid, l.same]), [[process.pid, true]]);
  assert.equal(await listenerProblem(`http://127.0.0.1:${port}/mcp`), null);
});
