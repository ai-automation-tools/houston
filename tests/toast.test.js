import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pausableTimer, toastMs } from '../src/shared/toast.js';

test('errors and sticky results wait to be closed; the rest time out', () => {
  assert.equal(toastMs({ error: true }), null);
  assert.equal(toastMs({ sticky: true }), null);
  assert.equal(toastMs({ action: true }), 10_000);
  assert.equal(toastMs({}), 6000);
});

test('the timer stops while paused and runs on with what was left', () => {
  let clock = 0;
  /** @type {{ fn: () => void, at: number } | null} */
  let pending = null;
  let fired = 0;
  const deps = {
    now: () => clock,
    later: (/** @type {() => void} */ fn, /** @type {number} */ ms) => (pending = { fn, at: clock + ms }),
    clear: () => { pending = null; },
  };
  const tick = (/** @type {number} */ to) => { clock = to; if (pending && pending.at <= clock) { const p = pending; pending = null; p.fn(); } };
  const t = pausableTimer(() => fired++, 6000, deps);
  tick(4000);
  t.pause();
  tick(60_000);
  assert.equal(fired, 0, 'nothing while paused');
  t.resume();
  assert.equal(pending?.at, 62_000, '2 s were left');
  tick(62_000);
  assert.equal(fired, 1);
  t.resume();
  assert.equal(pending, null, 'a fired timer stays done');
  const c = pausableTimer(() => fired++, 10, deps);
  c.cancel();
  c.resume();
  tick(70_000);
  assert.equal(fired, 1, 'a cancelled timer never fires');
});
