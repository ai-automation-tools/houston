import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { NEWS_MAX_BYTES, readNewsSource, registerContentIpc } from '../src/main/ipc/content.js';

const SCAN = { base: 'D:/work', home: 'C:/Users/dev', tree: [{ id: 'Documents', name: 'Documents', kind: 'docroot', children: [] }] };

/** @param {{ scan?: () => Promise<any>, sources?: { label: string, url: string }[], readNews?: (url: string) => Promise<string> }} [o] */
function setup({ scan = async () => SCAN, sources = [], readNews } = {}) {
  /** @type {Record<string, Function>} */
  const h = {};
  const sent = [];
  const opened = [];
  const added = [];
  const { sidebarFolders } = registerContentIpc({
    handle: (ch, fn) => { h[ch] = fn; },
    hub: { health: () => 'ok', scan, webmarks: (s) => ['webmarks', s] },
    store: { settings: () => ({ newsSources: sources }), recent: () => [], addRecent: (i) => { added.push(i); return [i]; }, clearRecent: () => [] },
    feed: { list: () => [], bookmark: () => {}, discover: () => {} }, homeInfo: () => ({}),
    bookmarks: () => [], bookmarkOp: (op) => op, openInHub: (...a) => opened.push(a), showDownload: () => {},
    send: (ch, ...a) => sent.push([ch, ...a]), readNews, scanWaitMs: 20,
  });
  return { h, sidebarFolders, sent, opened, added };
}

test('the Files tree roots: from the last scan, or none when Hub is slow or down', async () => {
  assert.deepEqual(await setup({ scan: () => new Promise(() => {}) }).sidebarFolders(), []);
  assert.deepEqual(await setup({ scan: async () => { throw new Error('down'); } }).sidebarFolders(), []);
  const s = setup();
  await s.h['hub:scan'](1);
  assert.deepEqual(await s.sidebarFolders(), [{ name: 'Documents', dir: 'D:/work/Documents' }]);
});

test('the renderer only names ids: hub:open coerces how, webmarks a string, Recent refuses a download', async () => {
  const s = setup();
  s.h['hub:open'](42, 'rm -rf', '');
  s.h['hub:open']('a.md', 'reveal', 'A');
  assert.deepEqual(s.opened, [['42', 'code', '42'], ['a.md', 'reveal', 'A']]);
  assert.deepEqual(s.h['hub:webmarks']({ path: 'C:/x' }), ['webmarks', undefined]);
  assert.throws(() => s.h['recent:add']({ type: 'download', target: 'C:/evil.exe' }), /Only a download/);
  assert.deepEqual(s.added, []);
  s.h['recent:clear']();
  assert.deepEqual(s.sent, [['recent:changed', []]]);
});

test('News: one source failing keeps the others', async () => {
  const s = setup({
    sources: [{ label: 'Good', url: 'g' }, { label: 'Bad', url: 'b' }],
    readNews: async (u) => { if (u === 'b') throw new Error('It returned 500'); return '# Good\n\n## [One](https://example.com/1)\n'; },
  });
  const r = await s.h['news:list']();
  assert.deepEqual(r.sources.map((x) => [x.label, x.error]), [['Good', undefined], ['Bad', 'It returned 500']]);
});

test('readNewsSource caps a file and a streamed answer at 2 MB', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-news-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const big = path.join(dir, 'big.md');
  fs.writeFileSync(big, Buffer.alloc(NEWS_MAX_BYTES + 1, 'a'));
  await assert.rejects(readNewsSource(big), /over 2 MB/);
  const server = http.createServer((req, res) => {
    if (req.url === '/500') { res.statusCode = 500; res.end(); return; }
    res.write(Buffer.alloc(NEWS_MAX_BYTES, 'a'));
    res.end(Buffer.alloc(10, 'a'));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  await assert.rejects(readNewsSource(`${base}/500`), /returned 500/);
  await assert.rejects(readNewsSource(`${base}/stream`), /over 2 MB/);
});
