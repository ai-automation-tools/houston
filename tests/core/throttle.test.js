import test from 'node:test';
import assert from 'node:assert/strict';
import { createThrottle } from '../../core/throttle.js';

const ev = (reason) => ({ type: 'gateway.denied', decision: { result: 'deny', reasons: [reason] } });

test('the first event for a key is written, the rest in its window counted and written once when it closes (HOU-SEC-015)', async () => {
  const out = [];
  const th = createThrottle((e) => out.push(e), { windowMs: 30 });
  assert.equal(th.event('a', ev('x')), true);
  assert.equal(th.event('a', ev('x')), false);
  assert.equal(th.event('a', ev('x')), false);
  assert.equal(th.event('b', ev('y')), true);
  assert.equal(out.length, 2);
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(out.slice(2).map((e) => [e.repeated, e.decision.reasons]), [[2, ['x', '2 more like this in 0 s']]]);
  // A new window starts fresh; flush writes what's open without waiting.
  th.event('a', ev('x')); th.event('a', ev('x'));
  th.flush('a');
  assert.equal(out.at(-1).repeated, 1);
  assert.equal(out.length, 5);
});
