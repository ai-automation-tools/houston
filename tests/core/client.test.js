import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { attachSession, callControl } from '../../core/client.js';

/** A fake Core on its own pipe that answers each request with `reply` (or nothing when it's null). @param {import('node:test').TestContext} t @param {string | null} reply */
async function fakeCore(t, reply) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-client-'));
  const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\houston-client-test-${process.pid}-${Date.now()}` : path.join(dir, 'sock');
  const server = net.createServer((s) => s.on('data', () => { if (reply !== null) s.write(reply); }));
  await new Promise((r) => server.listen(pipe, () => r(undefined)));
  fs.writeFileSync(path.join(dir, 'control.json'), JSON.stringify({ pipe, token: 't' }));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

test('a reply that is not JSON rejects instead of throwing out of the socket handler (HOU-QUALITY-002)', async (t) => {
  const dir = await fakeCore(t, 'not json\n');
  await assert.rejects(callControl(dir, 'core.status', {}, { timeoutMs: 2000 }), { code: 'bad_reply' });
  await assert.rejects(attachSession(dir, 's1', { onData() {}, onEnd() {} }, { timeoutMs: 2000 }), { code: 'bad_reply' });
});

test('attaching to a Core that never answers times out (HOU-QUALITY-002)', async (t) => {
  const dir = await fakeCore(t, null);
  await assert.rejects(attachSession(dir, 's1', { onData() {}, onEnd() {} }, { timeoutMs: 100 }), { code: 'ETIMEDOUT' });
});
