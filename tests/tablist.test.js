import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rovingIndex, treeIndex } from '../src/shared/tablist.js';

test('tab strip keys: arrows wrap, Home and End go to the ends, other keys pass (HOU-UX-004)', () => {
  assert.equal(rovingIndex('ArrowRight', 1, 3), 2);
  assert.equal(rovingIndex('ArrowRight', 2, 3), 0);
  assert.equal(rovingIndex('ArrowLeft', 0, 3), 2);
  assert.equal(rovingIndex('Home', 2, 3), 0);
  assert.equal(rovingIndex('End', 0, 3), 2);
  assert.equal(rovingIndex('a', 0, 3), null);
  assert.equal(rovingIndex('ArrowRight', 0, 0), null);
});

test('tree keys: Up, Down, Home and End over the shown rows, Right into an open row, Left to the parent (HOU-UX-006)', () => {
  // docs (open) > guide (open) > setup.md, then notes (shut), then a.md at the top.
  const rows = [{ level: 1, open: true }, { level: 2, open: true }, { level: 3, open: false }, { level: 2, open: false }, { level: 1, open: false }];
  const from = (/** @type {number} */ i) => (/** @type {string} */ key) => treeIndex(key, i, rows);
  assert.deepEqual(['ArrowDown', 'ArrowUp', 'Home', 'End'].map(from(2)), [3, 1, 0, 4]);
  assert.equal(from(0)('ArrowUp'), null);
  assert.equal(from(4)('ArrowDown'), null);
  assert.equal(from(0)('ArrowRight'), 1);
  assert.equal(from(3)('ArrowRight'), null);
  assert.equal(from(2)('ArrowLeft'), 1);
  assert.equal(from(3)('ArrowLeft'), 0);
  assert.equal(from(4)('ArrowLeft'), null);
  // An open row's Left closes it (its own handler), and an open row with nothing under it has no child.
  assert.equal(from(1)('ArrowLeft'), null);
  assert.equal(treeIndex('ArrowRight', 0, [{ level: 1, open: true }, { level: 1, open: false }]), null);
  assert.equal(from(2)('a'), null);
  assert.equal(treeIndex('Home', -1, rows), null);
  assert.equal(treeIndex('End', 0, []), null);
});

test('the status and alert regions sit outside the panels and bars that hide', () => {
  const html = fs.readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  for (const id of ['toasts', 'sr-status', 'sr-alert']) {
    const at = html.indexOf(`id="${id}"`);
    assert.ok(at > html.indexOf('</main>') && at < html.indexOf('id="chat-split"'), id);
  }
});
