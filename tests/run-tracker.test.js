import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunTracker } from '../src/main/runs.js';
import { Activity } from '../src/shared/activity.js';

/** Fake terminals and store, a real Activity, and git status that changes between calls. */
function rig({ saveFails = false } = {}) {
  /** @type {Record<number, string>} */
  const output = {};
  const terminals = { read: (/** @type {number} */ id) => (id in output ? { raw: output[id] } : null), onExit: /** @type {any} */ (undefined) };
  const saved = /** @type {any[][]} */ ([]);
  const errors = /** @type {string[]} */ ([]);
  const sent = /** @type {string[]} */ ([]);
  let worked = 0;
  /** @type {import('../src/shared/git.js').GitFile[][]} */
  const statuses = [[], [{ path: 'a.txt', from: null, staged: null, unstaged: 'M', kind: 'changed' }]];
  const activity = new Activity();
  const tracker = createRunTracker({
    store: { runs: () => null, saveRuns: (list) => { if (saveFails) throw new Error('disk full'); saved.push(structuredClone(list)); } },
    terminals, activity, send: (c) => sent.push(c), logError: (where) => errors.push(where),
    workChanged: () => { worked++; },
    gitFiles: async () => /** @type {any} */ (statuses.shift() ?? []),
  });
  return { tracker, terminals, output, saved, errors, sent, activity, worked: () => worked };
}

/** Let the async run-ended work (two awaits on git) finish. */
const settle = () => new Promise((r) => setImmediate(r));

test('a run that exits 0 succeeds, its work follows, and its page lists the files it changed', async () => {
  const r = rig();
  const w = r.activity.ask({ kind: 'command', asked: 'echo hi', target: 'D:\\w' });
  r.activity.answered(w.id, true, false);
  const before = r.tracker.gitBefore('D:\\w');
  const run = r.tracker.start({ terminal: 7, command: 'echo hi', cwd: 'D:\\w', before, work: w.id });
  assert.equal(r.tracker.status(run.run)?.info.state, 'running');
  r.output[7] = 'hi\r\n';
  r.terminals.onExit(7, 0);
  await settle();
  assert.equal(r.tracker.status(run.run)?.info.state, 'succeeded');
  assert.equal(r.activity.get(w.id)?.state, 'succeeded');
  assert.deepEqual(r.saved.at(-1)[0].changed, ['a.txt']);
  assert.match(r.tracker.page(`acc://runlog/${run.run}`), /a\.txt/);
  assert.ok(r.sent.every((c) => c === 'runs:changed'));
});

test('closing the terminal first cancels the run; an unknown terminal changes nothing', async () => {
  const r = rig();
  const run = r.tracker.start({ terminal: 3, command: 'sleep', cwd: 'D:\\w', before: Promise.resolve(null), work: 99 });
  const writes = r.saved.length;
  await r.tracker.cancel(42);
  assert.equal(r.saved.length, writes);
  await r.tracker.cancel(3);
  assert.equal(r.tracker.status(run.run)?.info.state, 'cancelled');
  assert.equal(r.saved.at(-1)[0].changed, null, 'outside a repo there is no changed list');
});

test('the run page refuses an address with no run; rows filter by text', () => {
  const r = rig();
  r.tracker.start({ terminal: 1, command: 'npm test', cwd: 'D:\\w', before: Promise.resolve(null), work: 1 });
  assert.throws(() => r.tracker.page('acc://runlog/999'), /No run has this address/);
  assert.equal(r.tracker.rows('npm').length, 1);
  assert.equal(r.tracker.rows('cargo').length, 0);
  assert.equal(r.tracker.rows(5).length, 1, 'a query that is not text matches everything');
});

test('a failed save of runs.json is logged, and the shell still hears of the change', () => {
  const r = rig({ saveFails: true });
  r.tracker.start({ terminal: 1, command: 'x', cwd: 'D:\\w', before: Promise.resolve(null), work: 1 });
  assert.deepEqual(r.errors, ['runs.json']);
  assert.deepEqual(r.sent, ['runs:changed']);
});
