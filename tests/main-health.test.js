import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createHealth } from '../src/main/health.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-health-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const calls = [];
  const offered = [];
  const health = createHealth({
    core: { status: async () => { calls.push('core'); return { error: 'not running', code: 'ENOENT' }; }, call: async () => { throw Object.assign(new Error('not running'), { code: 'ENOENT' }); } },
    hub: { health: async () => { calls.push('hub'); return { ok: true, state: 'ready' }; } },
    cron: { info: () => ({ configured: false }), tasks: async () => [] },
    terminals: { rescanShells: () => { calls.push('shells'); return [{ id: 'pwsh' }]; } },
    conversation: { info: () => ({ missing: ['ANTHROPIC_API_KEY'] }) },
    mcp: () => ({ url: 'http://127.0.0.1:1/mcp' }), offerMcp: () => offered.push(1), activeProfile: () => 'default',
    root: path.resolve('.'), version: '0.0.0-test', userData,
  });
  return { health, calls, offered, userData };
}

test('Connections: every row with no id, one row for its Retry, the shells for the group; only a running Core is offered the MCP server', async (t) => {
  const s = setup(t);
  const all = await s.health.connectionRows();
  assert.deepEqual(all.map((r) => r.id).filter((id) => !id.startsWith('shell:')), ['core', 'hub', 'cronsole', 'chat', 'mcp']);
  assert.ok(all.some((r) => r.id === 'shell:pwsh' && r.state === 'ok'));
  s.calls.length = 0;
  assert.deepEqual((await s.health.connectionRows('hub')).map((r) => r.id), ['hub']);
  assert.deepEqual(s.calls, ['hub'], 'a Retry checks only its row');
  const shells = await s.health.connectionRows('shells');
  assert.ok(shells.length > 0 && shells.every((r) => r.id.startsWith('shell:')));
  assert.equal(s.offered.length, 0, 'a Core that answered with an error is not offered the MCP server');
});

test('the diagnostics bundle is written under the data folder, with the home folder taken out', async (t) => {
  const s = setup(t);
  fs.mkdirSync(path.join(s.userData, 'logs'));
  fs.writeFileSync(path.join(s.userData, 'logs', 'app.log'), `opened ${os.homedir()}\\secret-project\n`);
  const file = await s.health.saveDiagnostics();
  assert.equal(path.dirname(file), path.join(s.userData, 'diagnostics'));
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /0\.0\.0-test/);
  assert.ok(!text.includes(os.homedir()), 'no home path in the bundle');
});
