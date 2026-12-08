import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECENT_MAX, cleanRecent, pushRecent, recentIcon, visitItem } from '../src/shared/recent.js';

test('pushRecent puts the newest first and de-duplicates by type and target', () => {
  let list = pushRecent([], { type: 'url', target: 'https://a.com', label: 'A' }, 1);
  list = pushRecent(list, { type: 'file', target: 'x.md', label: 'x' }, 2);
  list = pushRecent(list, { type: 'url', target: 'https://a.com', label: 'A again' }, 3);
  assert.deepEqual(list.map((r) => [r.target, r.label, r.at]), [['https://a.com', 'A again', 3], ['x.md', 'x', 2]]);
});

test('same target with a different type is a different entry', () => {
  let list = pushRecent([], { type: 'folder', target: 'D:/x', label: 'x' }, 1);
  list = pushRecent(list, { type: 'terminal', target: 'D:/x', label: 'x' }, 2);
  assert.equal(list.length, 2);
});

test('a drive path is one entry whatever its slashes, case or trailing slash, and is kept with backslashes', () => {
  let list = pushRecent([], { type: 'terminal', target: 'D:/work/notes', label: 'D:/work/notes' }, 1);
  list = pushRecent(list, { type: 'url', target: 'https://example.com/a/', label: 'A' }, 2);
  list = pushRecent(list, { type: 'terminal', target: 'd:\\Work\\notes\\', label: 'd:\\Work\\notes\\' }, 3);
  assert.deepEqual(list.map((r) => [r.target, r.label]), [['d:\\Work\\notes', 'd:\\Work\\notes'], ['https://example.com/a/', 'A']]);
  assert.equal(pushRecent([], { type: 'terminal', target: 'C:/', label: 'C' })[0].target, 'C:\\', "a drive keeps its own slash");
  // A file saved before this held both forms: one entry, the newest.
  const old = cleanRecent([
    { type: 'terminal', target: 'D:\\work\\notes', label: 'D:\\work\\notes', at: 3 },
    { type: 'terminal', target: 'D:/work/notes', label: 'D:/work/notes', at: 2 },
    { type: 'file', target: 'Projects/a.md', label: 'a.md', at: 1 },
  ]);
  assert.deepEqual(old.map((r) => [r.target, r.at]), [['D:\\work\\notes', 3], ['Projects/a.md', 1]]);
});

test('pushRecent caps the list', () => {
  let list = [];
  for (let i = 0; i < RECENT_MAX + 10; i++) list = pushRecent(list, { type: 'url', target: `u${i}`, label: '' }, i);
  assert.equal(list.length, RECENT_MAX);
  assert.equal(list[0].target, `u${RECENT_MAX + 9}`);
});

test('cleanRecent drops malformed entries from a hand-edited file', () => {
  const cleaned = cleanRecent([
    { type: 'url', target: 'https://a.com', label: 'A', at: 1 },
    { type: 'nope', target: 'x', label: 'x', at: 1 },
    { type: 'file', target: 5, label: 'x', at: 1 },
    { type: 'file', target: 'x', label: 'x', at: 'yesterday' },
    null,
  ]);
  assert.equal(cleaned.length, 1);
  assert.deepEqual(cleanRecent({ not: 'a list' }), []);
});

test('visitItem keeps web, file and previewed-document pages, each document by its Hub id', () => {
  assert.deepEqual(visitItem('https://a.com/', 'A'), { type: 'url', target: 'https://a.com/', label: 'A' });
  assert.equal(visitItem('https://a.com/', '').label, 'https://a.com/');
  assert.deepEqual(visitItem('acc://doc/Projects/My%20Lab/README.md', 'README.md'), { type: 'url', target: 'acc://doc/Projects/My%20Lab/README.md', label: 'Projects/My Lab/README.md' });
  assert.equal(visitItem('acc://doc/a/%E0%A4%A', 'x'), null);
  assert.equal(visitItem('acc://shell/index.html', 'Houston'), null);
  assert.equal(visitItem('acc://runlog/3', 'Run'), null);
  assert.equal(visitItem('about:blank', ''), null);
});

test('recentIcon shows a previewed document as a file', () => {
  assert.equal(recentIcon({ type: 'url', target: 'acc://doc/a/README.md' }), '📄');
  assert.equal(recentIcon({ type: 'url', target: 'https://a.com/' }), '🌐');
  assert.equal(recentIcon({ type: 'terminal', target: 'D:\a' }), '💻');
  assert.equal(recentIcon({ type: 'other', target: '' }), '•');
});
