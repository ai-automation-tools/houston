// The remote window's server (src/main/remote.js, ADR-007), driven over HTTP with a software
// passkey against the real WebAuthn checks: the request checks, pairing, unlock, lockout, which
// calls run, the event stream, revoking and expiry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRemote } from '../src/main/remote.js';
import { remoteVia } from '../src/main/remote-caller.js';
import { shellRoutes } from '../src/main/shellguard.js';
import { BODY_MAX, CALL_BURST, DEVICE_TTL_MS, IDLE_MS, REFUSALS_LOGGED_PER_MINUTE } from '../src/shared/remote.js';
import { softAuthenticator } from './helpers/authenticator.js';

const root = path.join(import.meta.dirname, '..');
const HOST = 'pc.tail1234.ts.net';
const LOGIN = 'me@github';
const ORIGIN = `https://${HOST}`;

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = /** @type {net.AddressInfo} */ (s.address()); s.close(() => resolve(port)); });
});

/**
 * @param {number} port
 * @param {{ method?: string, path: string, headers?: Record<string, string>, body?: unknown, raw?: string }} o
 * @returns {Promise<{ status: number, headers: http.IncomingHttpHeaders, body: any, text: string }>}
 */
function request(port, { method = 'GET', path: p, headers = {}, body, raw }) {
  return new Promise((resolve, reject) => {
    const payload = raw ?? (body === undefined ? undefined : JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: { host: HOST, 'tailscale-user-login': LOGIN, ...(method === 'POST' ? { origin: ORIGIN, 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let b = null; try { b = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: res.statusCode ?? 0, headers: res.headers, body: b, text }); });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-remote-'));
  const port = /** @type {number} */ (await freePort());
  /** @type {string[]} */
  const logs = [];
  /** @type {string[]} */
  const notes = [];
  /** @type {unknown[][]} */
  const calls = [];
  const clock = { t: Date.now() };
  const handlers = new Map(/** @type {[string, (...a: any[]) => unknown][]} */ ([
    ['hub:scan', (...a) => { calls.push(['hub:scan', ...a]); return { scanned: a }; }],
    ['logs:query', (...a) => { calls.push(['logs:query', ...a]); return { rows: a }; }],
    ['git:status', () => { throw new Error('not a repo'); }],
    ['term:write', (...a) => { calls.push(['term:write', ...a]); }],
    ['mcp:answer', (...a) => { calls.push(['mcp:answer', ...a]); }],
    ['remote:pair', () => { calls.push(['remote:pair']); }],
    ['approvals:decide', (...a) => { calls.push(['approvals:decide', ...a, remoteVia()]); return { result: 'allow' }; }],
  ]));
  const remote = createRemote({
    file: path.join(dir, 'remote.json'),
    routes: [['/remote/', path.join(root, 'src', 'remote')], ...shellRoutes(root)],
    rendererIndex: path.join(root, 'src', 'renderer', 'index.html'),
    handlers, log: (l) => logs.push(l), notify: (t, b) => notes.push(`${t}: ${b}`), changed: () => {}, now: () => clock.t,
  });
  await remote.configure({ enabled: true, host: HOST, login: LOGIN, port });
  const done = () => { remote.stop(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, port, remote, logs, notes, calls, clock, done, handlers };
}

/** @param {Awaited<ReturnType<typeof setup>>} s @param {ReturnType<typeof softAuthenticator>} auth */
async function pairDevice(s, auth, name = 'Phone') {
  const { code } = s.remote.pair();
  const o = await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code, name } });
  assert.equal(o.status, 200, o.text);
  const response = auth.register({ challenge: o.body.options.challenge, origin: ORIGIN, rpId: HOST });
  const v = await request(s.port, { method: 'POST', path: '/api/pair/verify', body: { pending: o.body.pending, response } });
  const cookie = String(v.headers['set-cookie']?.[0] ?? '').split(';')[0];
  return { v, cookie, options: o.body.options };
}

/** @param {Awaited<ReturnType<typeof setup>>} s @param {ReturnType<typeof softAuthenticator>} auth @param {string} cookie */
async function unlock(s, auth, cookie) {
  const o = await request(s.port, { method: 'POST', path: '/api/unlock/options', headers: { cookie }, body: {} });
  if (o.status !== 200) return o;
  const response = auth.assert({ challenge: o.body.challenge, origin: ORIGIN, rpId: HOST });
  return Object.assign(await request(s.port, { method: 'POST', path: '/api/unlock/verify', headers: { cookie }, body: { response } }), { response });
}

/** @param {Awaited<ReturnType<typeof setup>>} s @param {string} cookie @param {string} channel @param {unknown[]} [args] @param {unknown} [assertion] */
const call = (s, cookie, channel, args = [], assertion = undefined) => request(s.port, { method: 'POST', path: '/api/call', headers: { cookie }, body: assertion ? { channel, args, assertion } : { channel, args } });

/**
 * A step-up for one elevated call, signed by `auth`.
 * @param {Awaited<ReturnType<typeof setup>>} s @param {ReturnType<typeof softAuthenticator>} auth @param {string} cookie @param {string} channel @param {unknown[]} args
 */
async function stepUp(s, auth, cookie, channel, args) {
  const o = await request(s.port, { method: 'POST', path: '/api/stepup/options', headers: { cookie }, body: { channel, args } });
  assert.equal(o.status, 200, o.text);
  return { challenge: o.body.challenge, response: auth.assert({ challenge: o.body.challenge, origin: ORIGIN, rpId: HOST }) };
}

test('every request is refused without the right Host, the allowed login, and the Origin on a POST', async () => {
  const s = await setup();
  try {
    assert.equal((await request(s.port, { path: '/remote/unlock.html', headers: { host: 'evil.ts.net' } })).status, 403);
    assert.equal((await request(s.port, { path: '/remote/unlock.html', headers: { 'tailscale-user-login': 'friend@github' } })).status, 403);
    const noLogin = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: s.port, path: '/api/state', headers: { host: HOST } }, (r) => { r.resume(); resolve(r.statusCode); }));
    assert.equal(noLogin, 403);
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', headers: { origin: 'https://evil.example' }, body: {} })).status, 403);
    assert.equal((await request(s.port, { path: '/api/events', headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.ok(s.logs.some((l) => l.includes('refused: wrong Host')));
  } finally { s.done(); }
});

test('before pairing: only the unlock page; the window, its calls and its events need an unlocked device', async () => {
  const s = await setup();
  try {
    assert.equal((await request(s.port, { path: '/' })).headers.location, '/index.html');
    assert.equal((await request(s.port, { path: '/index.html' })).headers.location, '/remote/unlock.html');
    const page = await request(s.port, { path: '/remote/unlock.html' });
    assert.equal(page.status, 200);
    assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.match(String(page.headers['content-security-policy']), /script-src 'self'/);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.equal((await request(s.port, { path: '/app.js' })).status, 401);
    assert.equal((await request(s.port, { path: '/api/events' })).status, 401);
    assert.equal((await call(s, '', 'hub:scan')).status, 401);
    assert.notEqual((await request(s.port, { path: '/remote/../../package.json' })).status, 200);
    assert.deepEqual((await request(s.port, { path: '/api/state' })).body, { paired: false, unlocked: false, name: null });
  } finally { s.done(); }
});

test('pairing: a code shown only on the PC, burned after five wrong tries, then a passkey; the cookie is HttpOnly, Secure and SameSite=Strict', async () => {
  const s = await setup();
  try {
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code: 'AAAA-AAAA', name: 'x' } })).status, 403);
    s.remote.pair();
    for (let i = 0; i < 5; i++) assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code: 'ZZZZ-ZZZZ', name: 'x' } })).status, 403);
    assert.equal(s.remote.info().pairing, null);

    const auth = softAuthenticator();
    const { v, cookie, options } = await pairDevice(s, auth);
    assert.equal(v.status, 200, v.text);
    assert.equal(options.rp.id, HOST);
    assert.equal(options.authenticatorSelection.userVerification, 'required');
    const set = String(v.headers['set-cookie']?.[0]);
    for (const part of ['__Host-houston=', 'HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(set.includes(part), part);
    const info = s.remote.info();
    assert.equal(info.devices.length, 1);
    assert.equal(info.devices[0].name, 'Phone');
    assert.equal(info.devices[0].unlocked, true);
    assert.deepEqual(Object.keys(info.devices[0]).sort(), ['expires', 'id', 'lastSeen', 'locked', 'name', 'pairedAt', 'unlocked']);
    // The profile keeps the token's hash, never the token.
    const stored = fs.readFileSync(path.join(s.dir, 'remote.json'), 'utf8');
    assert.ok(!stored.includes(cookie.split('=')[1]));
    assert.ok(s.notes.some((n) => n.includes('paired')));
    // A code works once.
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code: 'x', name: 'y' } })).status, 403);
  } finally { s.done(); }
});

test('a passkey made for another site, or without user verification, pairs nothing', async () => {
  const s = await setup();
  try {
    const { code } = s.remote.pair();
    const o = await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code, name: 'Phone' } });
    const response = softAuthenticator().register({ challenge: o.body.options.challenge, origin: 'https://evil.example', rpId: HOST });
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/verify', body: { pending: o.body.pending, response } })).status, 403);

    const { code: code2 } = s.remote.pair();
    const o2 = await request(s.port, { method: 'POST', path: '/api/pair/options', body: { code: code2, name: 'Phone' } });
    const noUv = softAuthenticator({ uv: false }).register({ challenge: o2.body.options.challenge, origin: ORIGIN, rpId: HOST });
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/verify', body: { pending: o2.body.pending, response: noUv } })).status, 403);
    assert.equal(s.remote.info().devices.length, 0);
  } finally { s.done(); }
});

test('an unlocked device runs look and act calls with their arguments; elevated calls with no passkey check, PC-only and unknown calls never reach a handler', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    const r = await call(s, cookie, 'logs:query', ['secret-arg', 2]);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.body.result, { rows: ['secret-arg', 2] });
    const e = await call(s, cookie, 'git:status');
    assert.deepEqual([e.status, e.body.error], [400, 'not a repo']);
    assert.equal((await call(s, cookie, 'term:write', [1, 'ls\r'])).status, 200);
    for (const [ch, why] of [['mcp:answer', /passkey check/], ['remote:pair', /Only at the PC/], ['__proto__', /knows/]]) {
      const x = await call(s, cookie, ch, ['ls\r']);
      assert.equal(x.status, 403, ch);
      assert.match(x.body.error, why);
    }
    assert.deepEqual(s.calls, [['logs:query', 'secret-arg', 2], ['term:write', 1, 'ls\r']]);
    // The log names the channel and the outcome, never an argument.
    assert.ok(s.logs.some((l) => l.includes('"logs:query"') && l.includes('"ok"')));
    assert.ok(!s.logs.some((l) => l.includes('secret-arg') || l.includes('ls\\r')));
  } finally { s.done(); }
});

test('a process on the PC with forged headers but no paired cookie gets nothing', async () => {
  const s = await setup();
  try {
    await pairDevice(s, softAuthenticator());
    assert.equal((await call(s, '', 'hub:scan')).status, 401);
    assert.equal((await call(s, '__Host-houston=forged', 'hub:scan')).status, 401);
    assert.equal((await request(s.port, { path: '/index.html', headers: { cookie: '__Host-houston=forged' } })).status, 302);
    assert.deepEqual(s.calls, []);
  } finally { s.done(); }
});

test('15 minutes idle locks it; the passkey unlocks it; an assertion works once', async () => {
  const s = await setup();
  try {
    const auth = softAuthenticator();
    const { cookie } = await pairDevice(s, auth);
    s.clock.t += IDLE_MS;
    assert.equal((await call(s, cookie, 'hub:scan')).status, 401);
    const u = await unlock(s, auth, cookie);
    assert.equal(u.status, 200, u.text);
    assert.equal((await call(s, cookie, 'hub:scan')).status, 200);
    // The same assertion again: its challenge is gone.
    const replay = await request(s.port, { method: 'POST', path: '/api/unlock/verify', headers: { cookie }, body: { response: /** @type {any} */ (u).response } });
    assert.equal(replay.status, 401);
    // Another passkey can't unlock this device.
    assert.equal((await unlock(s, softAuthenticator(), cookie)).status, 401);
    assert.ok(s.notes.some((n) => n.includes('unlocked')));
  } finally { s.done(); }
});

test('five failed unlocks lock the device out until it is paired again', async () => {
  const s = await setup();
  try {
    const auth = softAuthenticator();
    const { cookie } = await pairDevice(s, auth);
    await request(s.port, { method: 'POST', path: '/api/lock', headers: { cookie }, body: {} });
    const other = softAuthenticator();
    for (let i = 0; i < 5; i++) assert.equal((await unlock(s, other, cookie)).status, 401);
    assert.equal(s.remote.info().devices[0].locked, true);
    assert.equal((await unlock(s, auth, cookie)).status, 401);
    assert.equal((await request(s.port, { path: '/api/state', headers: { cookie } })).body.paired, false);
    assert.ok(s.notes.some((n) => n.includes('locked out')));
  } finally { s.done(); }
});

test('the event stream carries served events but never the pairing code, and revoking the device ends it at once', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    let text = '';
    let ended = false;
    await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', headers: { host: HOST, 'tailscale-user-login': LOGIN, cookie, 'sec-fetch-site': 'same-origin' } }, (res) => {
        assert.equal(res.headers['content-type'], 'text/event-stream');
        res.setEncoding('utf8');
        res.on('data', (c) => { text += c; });
        res.on('end', () => { ended = true; });
        resolve(undefined);
      });
    });
    await new Promise((r) => setTimeout(r, 20));
    s.remote.broadcast('hub:changed', [1]);
    s.remote.broadcast('term:data', [1, 'password: hunter2']);
    s.remote.broadcast('remote:changed', [{ pairing: { code: 'ABCD-EFGH' } }]);
    await new Promise((r) => setTimeout(r, 20));
    assert.match(text, /"channel":"hub:changed","args":\[1\]/);
    assert.match(text, /hunter2/, 'terminal output is act, served from R2');
    assert.doesNotMatch(text, /ABCD-EFGH/);
    s.remote.revoke(s.remote.info().devices[0].id);
    await new Promise((r) => setTimeout(r, 20));
    assert.match(text, /event: locked/);
    assert.equal(ended, true);
    assert.equal((await call(s, cookie, 'hub:scan')).status, 401);
  } finally { s.done(); }
});

test('a device expires 30 days after it was last unlocked', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    s.clock.t += DEVICE_TTL_MS;
    assert.equal((await request(s.port, { path: '/api/state', headers: { cookie } })).body.paired, false);
    assert.equal(s.remote.info().devices.length, 0);
  } finally { s.done(); }
});

test('bodies are JSON only, and capped', async () => {
  const s = await setup();
  try {
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', headers: { 'content-type': 'text/plain' }, raw: 'code=x' })).status, 415);
    assert.equal((await request(s.port, { method: 'POST', path: '/api/pair/options', raw: 'x'.repeat(BODY_MAX + 10) }).catch(() => ({ status: 413 }))).status, 413);
    assert.equal((await request(s.port, { method: 'PUT', path: '/api/call' })).status, 405);
  } finally { s.done(); }
});

test('turning it off stops the listener, and pairing needs it on', async () => {
  const s = await setup();
  try {
    await s.remote.turnOff();
    assert.equal(s.remote.info().listening, false);
    await assert.rejects(request(s.port, { path: '/api/state' }), /ECONNREFUSED/);
    assert.throws(() => s.remote.pair(), /on first/);
  } finally { s.done(); }
});

test('the remote page is the renderer with window.acc over HTTP loaded first', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    const page = await request(s.port, { path: '/index.html', headers: { cookie } });
    assert.equal(page.status, 200);
    assert.ok(page.text.indexOf('remote/install.js') < page.text.indexOf('src="app.js"'));
    const js = await request(s.port, { path: '/remote/acc.js', headers: { cookie } });
    assert.match(String(js.headers['content-type']), /text\/javascript/);
    assert.equal((await request(s.port, { path: '/shared/remote.js', headers: { cookie } })).status, 200);
  } finally { s.done(); }
});

test('a device that calls too fast is slowed, and a device never forces a full rescan', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    const results = await Promise.all(Array.from({ length: CALL_BURST + 5 }, () => call(s, cookie, 'hub:scan', [true])));
    assert.ok(results.filter((r) => r.status === 429).length >= 5);
    assert.ok(s.calls.every((c) => c.length === 1), 'hub:scan ran without its fresh argument');
    s.clock.t += 2000;
    assert.equal((await call(s, cookie, 'hub:scan')).status, 200);
  } finally { s.done(); }
});

test('a new host name or login signs every device out', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    await s.remote.configure({ host: HOST, login: LOGIN });
    assert.equal(s.remote.info().devices.length, 1);
    await s.remote.configure({ login: 'other@github' });
    assert.equal(s.remote.info().devices.length, 0);
    assert.equal((await call(s, cookie, 'hub:scan')).status, 403);
  } finally { s.done(); }
});

test('a folder, not a file, is a 404 and the request ends', async () => {
  const s = await setup();
  try {
    const { cookie } = await pairDevice(s, softAuthenticator());
    assert.equal((await request(s.port, { path: '/shared', headers: { cookie } })).status, 404);
    assert.equal((await request(s.port, { path: '/remote', headers: { cookie } })).status, 404);
  } finally { s.done(); }
});

test('refusals are logged up to a cap a minute', async () => {
  const s = await setup();
  try {
    for (let i = 0; i < REFUSALS_LOGGED_PER_MINUTE + 10; i++) await request(s.port, { path: '/x', headers: { host: 'evil.ts.net' } });
    assert.equal(s.logs.filter((l) => l.includes('wrong Host')).length, REFUSALS_LOGGED_PER_MINUTE);
  } finally { s.done(); }
});

test('a device can revoke a device and turn the remote window off, but not pair, sign out all or change settings', async () => {
  const s = await setup();
  try {
    const revoked = [];
    let off = 0;
    s.handlers.set('remote:revoke', (id) => { revoked.push(id); return true; });
    s.handlers.set('remote:turnOff', () => { off += 1; return true; });
    for (const ch of ['remote:pair', 'remote:signOutAll', 'remote:configure', 'remote:info']) s.handlers.set(ch, () => { throw new Error(`${ch} ran`); });
    const { cookie } = await pairDevice(s, softAuthenticator());
    assert.equal((await call(s, cookie, 'remote:revoke', ['dev-1'])).status, 200);
    assert.equal((await call(s, cookie, 'remote:turnOff')).status, 200);
    assert.deepEqual([revoked, off], [['dev-1'], 1]);
    for (const ch of ['remote:pair', 'remote:signOutAll', 'remote:configure', 'remote:info']) {
      const r = await call(s, cookie, ch, [{ login: 'thief@github' }]);
      assert.equal(r.status, 403, ch);
    }
  } finally { s.done(); }
});

test('an elevated call runs once per passkey step-up made for it: never replayed, late, for other arguments or another call, or from another key; only the last three count toward lockout', async () => {
  const s = await setup();
  try {
    const auth = softAuthenticator();
    const { cookie } = await pairDevice(s, auth);
    const ok = await stepUp(s, auth, cookie, 'mcp:answer', [7, true]);
    const r = await call(s, cookie, 'mcp:answer', [7, true], ok);
    assert.equal(r.status, 200, r.text);
    assert.ok(s.notes.some((n) => /Phone answered an agent's command/.test(n)), 'the PC is told');
    assert.ok(s.logs.some((l) => l.includes('"mcp:answer"') && l.includes('ok, with a passkey')));
    // The Core hears which device answered (approval.decided's via).
    const d = await call(s, cookie, 'approvals:decide', ['ap-1', 'once'], await stepUp(s, auth, cookie, 'approvals:decide', ['ap-1', 'once']));
    assert.equal(d.status, 200, d.text);

    // Used, or run out: refused, but not held against the device (a slow phone does this).
    const late = await stepUp(s, auth, cookie, 'mcp:answer', [9, true]);
    s.clock.t += 61_000;
    for (const [why, a, args] of [['replayed', ok, [7, true]], ['late', late, [9, true]]]) {
      const x = await call(s, cookie, 'mcp:answer', /** @type {unknown[]} */ (args), a);
      assert.equal(x.status, 403, String(why));
      assert.match(x.body.error, /ran out or was used already/, String(why));
    }
    // Made for other arguments or another call, or signed by another key: refused and counted.
    const thief = softAuthenticator();
    const forged = async () => {
      const o = await request(s.port, { method: 'POST', path: '/api/stepup/options', headers: { cookie }, body: { channel: 'mcp:answer', args: [1, true] } });
      return { challenge: o.body.challenge, response: thief.assert({ challenge: o.body.challenge, origin: ORIGIN, rpId: HOST }) };
    };
    const counted = [
      ['other arguments', () => stepUp(s, auth, cookie, 'mcp:answer', [7, true]), 'mcp:answer', [8, true]],
      ['another call', () => stepUp(s, auth, cookie, 'mcp:answer', ['ap-1', 'once']), 'approvals:decide', ['ap-1', 'once']],
      ['another key', forged, 'mcp:answer', [1, true]],
      ['another key', forged, 'mcp:answer', [1, true]],
    ];
    for (const [why, make, ch, args] of counted) {
      const x = await call(s, cookie, /** @type {string} */ (ch), /** @type {unknown[]} */ (args), await /** @type {() => any} */ (make)());
      assert.equal(x.status, 403, String(why));
      assert.match(x.body.error, /passkey check failed\.$/, String(why));
    }
    assert.deepEqual(s.calls, [['mcp:answer', 7, true], ['approvals:decide', 'ap-1', 'once', s.calls[1][3]]]);
    assert.match(String(s.calls[1][3]), /^Phone \([0-9a-f-]{8}\)$/, 'the Core hears the device\'s name and the start of its id');
    assert.equal((await request(s.port, { method: 'POST', path: '/api/stepup/options', headers: { cookie }, body: { channel: 'term:write', args: [] } })).status, 400, 'only elevated calls take a step-up');

    // The fifth counted failure in a row locks the device out.
    const x = await call(s, cookie, 'mcp:answer', [1, true], await forged());
    assert.equal(x.status, 403);
    assert.match(x.body.error, /pair this device again/);
    assert.ok(s.notes.some((n) => /locked out/.test(n)));
    assert.equal((await call(s, cookie, 'logs:query')).status, 401, 'a locked-out device gets nothing');
    assert.equal(s.calls.length, 2);
  } finally { s.done(); }
});
