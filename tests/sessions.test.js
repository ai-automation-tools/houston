import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { fileResponse, hardenSession } from '../src/main/sessions.js';

const passthrough = async (/** @type {Request} */ req) => new Response(`read ${req.url}`);

test('file: a host-named path is refused before anything is read (an SMB sign-in would send the NTLM hash)', async () => {
  let read = 0;
  for (const url of ['file://attacker.example/share/x.png', 'file://10.0.0.5/c$/x', 'file:////attacker.example/share/x']) {
    const r = await fileResponse(new Request(url), async () => { read++; return new Response(''); });
    assert.equal(r.status, 403, url);
  }
  assert.equal(read, 0);
});

// A local file: path starts with a drive letter (isLocalFileUrl), so the temp folder only qualifies on Windows.
test('file: a folder gets a plain listing under a no-script policy; a file is read as Chromium would', { skip: process.platform !== 'win32' && 'needs a drive-letter path' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-file-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'sub'));
  const listing = await fileResponse(new Request(pathToFileURL(dir).href), passthrough);
  assert.equal(listing.headers.get('content-security-policy'), "default-src 'none'; style-src 'unsafe-inline'");
  const html = await listing.text();
  assert.ok(html.includes('a.txt') && html.includes('sub'));
  const file = await fileResponse(new Request(pathToFileURL(path.join(dir, 'a.txt')).href), passthrough);
  assert.match(await file.text(), /^read file:/);
});

test('a hardened session denies devices and every permission outside the allow list', () => {
  /** @type {Record<string, Function>} */
  const h = {};
  hardenSession(/** @type {any} */ ({
    setPermissionRequestHandler: (fn) => { h.request = fn; }, setPermissionCheckHandler: (fn) => { h.check = fn; },
    setDevicePermissionHandler: (fn) => { h.device = fn; }, protocol: { handle: (scheme, fn) => { h[scheme] = fn; } },
  }), passthrough);
  for (const p of ['media', 'geolocation', 'notifications', 'openExternal', 'hid', 'serial']) {
    let answer;
    h.request(null, p, (a) => { answer = a; });
    assert.equal(answer, false, p);
    assert.equal(h.check(null, p), false, p);
  }
  assert.equal(h.check(null, 'fullscreen'), true, 'the allow list still works');
  assert.equal(h.device(), false);
  assert.equal(typeof h.file, 'function');
});
