import test from 'node:test';
import assert from 'node:assert/strict';
import { armedLabel, hubLabel, resultWord, tabLabel } from '../src/shared/labels.js';

test('status read from a colour or badge has a name too (HOU-UX-008)', () => {
  assert.equal(hubLabel({ ok: true, state: 'ready' }), 'Connections: Project Hub ready');
  assert.equal(hubLabel({ ok: false, state: 'warming' }), 'Connections: Project Hub not ready (warming)');
  assert.equal(tabLabel('Cron', 3, 'task failed', 'tasks failed'), 'Cron, 3 tasks failed');
  assert.equal(tabLabel('Cron', 1, 'task failed', 'tasks failed'), 'Cron, 1 task failed');
  assert.equal(tabLabel('Cron', 0, 'task failed', 'tasks failed'), 'Cron');
  assert.equal(armedLabel('Delete gh from the vault'), 'Press again to confirm: Delete gh from the vault');
  assert.deepEqual(['allow', 'deny', 'ask', 'x'].map(resultWord), ['Allowed', 'Denied', 'Asked', '']);
});
