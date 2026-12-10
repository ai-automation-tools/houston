import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsFrom } from '../src/shared/settings.js';

test('settingsFrom gives neutral defaults for no file, junk, or an empty object', () => {
  for (const raw of [undefined, null, 'x', [], {}]) {
    const s = settingsFrom(raw);
    assert.deepEqual(s.quickLinks.map((l) => l.label), ['Chrome Web Store']);
    assert.equal('hubUrl' in s, false, 'no Hub address: Project Hub is built in');
  }
});

test('settingsFrom keeps only well-formed quick links, capped, and the default when none is', () => {
  const s = settingsFrom({
    quickLinks: [
      { label: ' Docs ', url: 'https://docs.example/' },
      { label: '', url: 'https://nolabel.example' },
      { label: 'No url' },
      { label: 'Bad scheme', url: 'javascript:alert(1)' },
      'junk',
      { label: 'x'.repeat(100), url: 'http://long.example' },
    ],
  });
  assert.deepEqual(s.quickLinks, [
    { label: 'Docs', url: 'https://docs.example' },
    { label: 'x'.repeat(40), url: 'http://long.example' },
  ]);
  assert.equal(settingsFrom({ quickLinks: 'nope' }).quickLinks[0].url, 'https://chromewebstore.google.com');
  const many = settingsFrom({ quickLinks: Array.from({ length: 20 }, (_, i) => ({ label: `l${i}`, url: `https://l${i}.example` })) });
  assert.equal(many.quickLinks.length, 12);
});

test('settingsFrom keeps news sources that are web addresses or local .md files, none by default', () => {
  assert.deepEqual(settingsFrom({}).newsSources, []);
  assert.deepEqual(settingsFrom({ newsSources: 'nope' }).newsSources, []);
  const s = settingsFrom({
    newsSources: [
      { label: ' Feed ', url: 'https://news.example.com/feed/' },
      { label: 'Digest', url: 'D:/work/notes/ai-digest.md' },
      { label: 'Backslashes', url: 'C:\\Users\\dev\\links.MD' },
      { label: 'Not markdown', url: 'D:/work/notes/secrets.txt' },
      { label: 'Relative', url: 'notes/digest.md' },
      { label: 'Climbs out', url: 'D:/work/../other/digest.md' },
      { label: 'File URL', url: 'file:///D:/work/digest.md' },
      { label: '', url: 'https://nolabel.example.com/' },
      { url: 'https://nolabel.example.com/' },
      null,
    ],
  });
  assert.deepEqual(s.newsSources, [
    { label: 'Feed', url: 'https://news.example.com/feed/' },
    { label: 'Digest', url: 'D:/work/notes/ai-digest.md' },
    { label: 'Backslashes', url: 'C:\\Users\\dev\\links.MD' },
  ]);
  const many = settingsFrom({ newsSources: Array.from({ length: 20 }, (_, i) => ({ label: `n${i}`, url: `https://n${i}.example.com/` })) });
  assert.equal(many.newsSources.length, 12);
});
