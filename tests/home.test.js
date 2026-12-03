import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOME_SECTIONS, ago, greeting, homeHighlights, homeRuns, homeSince, needsYou } from '../src/shared/home.js';
import { parseFeed } from '../src/shared/feed.js';

test("Home's overnight starts at 6 pm yesterday, or today's 6 pm once it's passed", () => {
  assert.equal(new Date(homeSince(new Date(2026, 11, 3, 9, 30))).getTime(), new Date(2026, 11, 2, 18).getTime());
  assert.equal(new Date(homeSince(new Date(2026, 11, 3, 18, 0))).getTime(), new Date(2026, 11, 3, 18).getTime());
  assert.equal(new Date(homeSince(new Date(2026, 11, 1, 2))).getTime(), new Date(2026, 10, 30, 18).getTime(), 'across a month');
});

test("Home's runs are standing-grant starts the policy allowed, newest first, with how each ended", () => {
  const starts = [
    { session_id: 's1', standing_grant: 'nightly', decision: { result: 'allow' }, identity: { subject: 'local:a' }, time: '2026-12-02T19:00:00Z' },
    { session_id: 's2', standing_grant: 'sync', decision: { result: 'allow' }, identity: { subject: 'local:b' }, time: '2026-12-03T02:00:00Z' },
    { session_id: 's3', standing_grant: 'sync', decision: { result: 'deny' }, time: '2026-12-03T03:00:00Z' },
    { session_id: 's4', decision: { result: 'allow' }, time: '2026-12-03T04:00:00Z' },
    { session_id: 's5', standing_grant: 'later', decision: { result: 'allow' }, identity: { subject: 'local:c' }, time: '2026-12-03T05:00:00Z' },
  ];
  const ends = [{ session_id: 's1', outcome: { status: 'ok' } }, { session_id: 's2', outcome: { status: 'error', error_code: '1' } }];
  assert.deepEqual(homeRuns(starts, ends).map((r) => [r.session, r.grant, r.status, r.end]), [['s5', 'later', 'running', null], ['s2', 'sync', 'error', '1'], ['s1', 'nightly', 'ok', null]]);
});

test('Needs you lists approvals, then failed runs, then high and critical advisories, and nothing when all is well', () => {
  const runs = [
    { session: 's1', identity: 'local:a', grant: 'nightly', startedAt: '', status: 'ok', end: null },
    { session: 's2', identity: 'local:b', grant: 'sync', startedAt: '', status: 'error', end: '1' },
    { session: 's3', identity: 'local:c', grant: 'later', startedAt: '', status: 'running', end: null },
  ];
  const adv = (/** @type {string} */ severity) => /** @type {any} */ ({ title: `${severity} one`, url: 'https://example.com/a', advisory: { tool: 'codex', severity, summary: '' } });
  const rows = needsYou({ approvals: 2, runs, advisories: [adv('critical'), adv('high'), adv('medium')] });
  assert.deepEqual(rows.map((r) => [r.kind, r.text]), [['approval', '2 approvals waiting'], ['run', 'sync failed'], ['advisory', 'codex: critical one'], ['advisory', 'codex: high one']]);
  assert.equal(rows[1].session, 's2');
  assert.equal(needsYou({ approvals: 1, runs: null, advisories: null })[0].text, '1 approval waiting');
  assert.deepEqual(needsYou({ approvals: 0, runs: runs.filter((r) => r.status !== 'error'), advisories: [adv('low')] }), []);
});

test("Home's feed card shows the highlighted items, or the newest when none is marked", () => {
  const item = (/** @type {string} */ id, /** @type {string} */ date, highlight = false) => ({ id, category: 'c', title: id, url: `https://example.com/${id}`, date, highlight });
  const feed = (/** @type {any[]} */ items) => parseFeed(JSON.stringify({ categories: [{ id: 'c', name: 'C', definition: 'd' }], items }));
  assert.deepEqual(homeHighlights(feed([item('a', '2026-12-01'), item('b', '2026-12-02', true)])).map((i) => i.id), ['b']);
  assert.deepEqual(homeHighlights(feed([item('a', '2026-12-01'), item('b', '2026-12-03'), item('c', '2026-12-02')]), 2).map((i) => i.id), ['b', 'c']);
});

test("Home's greeting, short times, and sections", () => {
  assert.deepEqual([3, 9, 13, 20].map(greeting), ['Good evening', 'Good morning', 'Good afternoon', 'Good evening']);
  const now = Date.parse('2026-12-03T12:00:00Z');
  assert.deepEqual([now - 5_000, now - 5 * 60_000, now - 3 * 3_600_000, now - 2 * 86_400_000].map((t) => ago(t, now)), ['now', '5m ago', '3h ago', '2d ago']);
  assert.equal(HOME_SECTIONS[0][0], 'attention');
  assert.equal(new Set(HOME_SECTIONS.map(([id]) => id)).size, HOME_SECTIONS.length);
});
