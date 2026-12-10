import test from 'node:test';
import assert from 'node:assert/strict';
import { isCoreCommandLine, stopAllText } from '../src/shared/stopall.js';

test('only the Core\'s own command line passes, so a reused pid is never ended (HOU-SEC-005)', () => {
  assert.ok(isCoreCommandLine('"C:\\Program Files\\nodejs\\node.exe" "D:\\x\\houston\\core\\main.js" --exit-with-parent'));
  assert.ok(isCoreCommandLine('node D:/x/houston/core/main.js'));
  for (const cmd of ['"C:\\Windows\\notepad.exe"', 'node D:\\x\\core\\main.json', 'node D:\\x\\score\\main.js', null, undefined, 42]) {
    assert.equal(isCoreCommandLine(cmd), false, String(cmd));
  }
});

test('Stop All says what it did, including the out-of-band end (HOU-UX-011)', () => {
  assert.equal(stopAllText({ stopped: 0 }), 'Stop All: no agent session was running.');
  assert.equal(stopAllText({ stopped: 1, paused: 2 }), 'Stop All: stopped 1 agent session. Paused 2 standing grants: no scheduled run starts until you resume it on the Integrations tab.');
  assert.match(stopAllText({ forced: true }), /ended it, and every agent session .* not paused/);
  assert.equal(stopAllText({ error: 'boom' }), 'Stop All: boom');
});
