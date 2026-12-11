import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitterKey } from '../src/shared/splitter.js';

test('a splitter moves 16 px a press, 64 with Shift, to its ends with Home and End, never past them (HOU-UX-009)', () => {
  const side = { value: 300, min: 200, max: 600, grow: /** @type {const} */ ('ArrowRight') };
  assert.equal(splitterKey('ArrowRight', false, side), 316);
  assert.equal(splitterKey('ArrowLeft', true, side), 236);
  assert.equal(splitterKey('Home', false, side), 200);
  assert.equal(splitterKey('End', false, side), 600);
  assert.equal(splitterKey('ArrowLeft', true, { ...side, value: 210 }), 200);
  assert.equal(splitterKey('ArrowUp', false, side), null, 'not its axis');
  assert.equal(splitterKey('Tab', false, side), null);
  // The chat pane sits on the right: Left grows it. The terminal sits at the bottom: Up grows it.
  assert.equal(splitterKey('ArrowLeft', false, { ...side, grow: 'ArrowLeft' }), 316);
  assert.equal(splitterKey('ArrowDown', false, { value: 280, min: 120, max: 700, grow: 'ArrowUp' }), 264);
});
