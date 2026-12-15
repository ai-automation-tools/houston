import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerCoreIpc } from '../src/main/ipc/core.js';

/** @param {{ transport: string, confirmed?: boolean }} o */
function setup({ transport, confirmed = false }) {
  /** @type {Record<string, Function>} */
  const h = {};
  const asked = [];
  const installed = [];
  registerCoreIpc({
    handle: (ch, fn) => { h[ch] = fn; },
    agents: new Proxy({}, { get: (_, k) => (...a) => [k, ...a] }),
    integrations: {
      get: async (name) => ({ name, transport, state: 'discovered', identity: `local:mcp/${name}`, command: 'node x.js', url: 'http://127.0.0.1:1/mcp' }),
      install: async (name) => { installed.push(name); return { name, state: 'installed' }; },
    },
    approvals: { list: () => [], decide: (id, answer) => ['decide', id, answer] },
    stopAll: () => 'stopped',
    pickFolder: async (title) => `picked for: ${title}`,
    confirm: async (warn, yes) => { asked.push([warn.message, yes]); return confirmed; },
  });
  return { h, asked, installed };
}

test('installing a server that runs as you asks first, Cancel first; a contained one installs without asking (HOU-SEC-004)', async () => {
  const host = setup({ transport: 'host' });
  assert.equal(await host.h['integrations:install']('cronsole'), false);
  assert.deepEqual(host.installed, [], 'cancelled: nothing ran');
  assert.equal(host.asked.length, 1);
  assert.equal(host.asked[0][1], 'Run it outside a container');
  const yes = setup({ transport: 'http', confirmed: true });
  assert.equal((await yes.h['integrations:install']('roundtable')).state, 'installed');
  assert.match(yes.asked[0][0], /Run roundtable outside a container/);
  const boxed = setup({ transport: 'container' });
  await boxed.h['integrations:install']('stub');
  assert.deepEqual([boxed.asked.length, boxed.installed], [0, ['stub']]);
});

test('the Agents, Logs and approvals channels pass through what the renderer names', async () => {
  const s = setup({ transport: 'container' });
  assert.deepEqual(s.h['agents:start']('local:dev'), ['start', 'local:dev']);
  assert.deepEqual(s.h['logs:query']({ type: 'x' }), ['logs', { type: 'x' }]);
  assert.equal(s.h['agents:stopAll'](), 'stopped');
  assert.match(await s.h['agents:pickFolder'](), /folder this agent may read and change/);
  assert.deepEqual(s.h['approvals:decide']('a1', 'deny'), ['decide', 'a1', 'deny']);
});
