import test from 'node:test';
import assert from 'node:assert/strict';
import { rovingIndex } from '../src/shared/tablist.js';

test('tab strip keys: arrows wrap, Home and End go to the ends, other keys pass (HOU-UX-004)', () => {
  assert.equal(rovingIndex('ArrowRight', 1, 3), 2);
  assert.equal(rovingIndex('ArrowRight', 2, 3), 0);
  assert.equal(rovingIndex('ArrowLeft', 0, 3), 2);
  assert.equal(rovingIndex('Home', 2, 3), 0);
  assert.equal(rovingIndex('End', 0, 3), 2);
  assert.equal(rovingIndex('a', 0, 3), null);
  assert.equal(rovingIndex('ArrowRight', 0, 0), null);
});
