import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TERM_NAME_MAX, termName } from '../src/shared/termname.js';

test('termName keeps one tidy line, capped, and empty means the shell title again', () => {
  assert.equal(termName('  build   watcher '), 'build watcher');
  assert.equal(termName('a\nb\tc\u0007d​e'), 'a b c d e');
  assert.equal(termName('x'.repeat(100)).length, TERM_NAME_MAX);
  assert.equal(termName('🚀'.repeat(50)), '🚀'.repeat(TERM_NAME_MAX), 'counts characters, never splits one');
  for (const empty of ['', '   ', '​', null, 7, undefined]) assert.equal(termName(empty), '', String(empty));
});
