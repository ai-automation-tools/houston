// The sidebar's sections hold every tab exactly once (HOU-UX-014).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SIDE_GROUPS, groupOf } from '../src/shared/sidegroups.js';

test('every sidebar tab is in exactly one section, in the order the tab row has them', () => {
  const html = fs.readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  const nav = html.slice(html.indexOf('class="side-tabs"'), html.indexOf('</nav>'));
  const tabs = [...nav.matchAll(/data-panel="([a-z]+)"/g)].map((m) => m[1]);
  assert.equal(tabs.length, 12);
  assert.deepEqual(SIDE_GROUPS.flatMap((g) => g.tabs), tabs);
  assert.equal(groupOf('mcp'), 'agents');
  assert.equal(groupOf('cron'), 'schedule');
  assert.equal(groupOf('nope'), 'work');
});
