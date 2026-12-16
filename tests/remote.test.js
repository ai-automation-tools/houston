import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHANNEL_CLASS, EVENT_CLASS, IDLE_MS, UNLOCK_MAX_MS, channelAccess, codeMatches, cookieToken, deviceName, eventServed,
  pairCode, remoteConfig, remoteLogLine, requestRefusal, setCookie, unlocked,
} from '../src/shared/remote.js';
import { ACC_SPEC } from '../src/remote/spec.js';
import { remoteApi } from '../src/remote/acc.js';
import { remoteHtml } from '../src/remote/page.js';
import { preloadSpec } from './helpers/preload-spec.js';
import { KEY_ROW, keySequence, withCtrl } from '../src/shared/keys.js';

const root = path.join(import.meta.dirname, '..');
const read = (/** @type {string} */ p) => fs.readFileSync(path.join(root, p), 'utf8');

/** @param {Record<string, any>} o @returns {string[]} */
const leaves = (o) => Object.values(o).flatMap((v) => (typeof v === 'string' ? [v] : leaves(v)));

test("the remote window's call map is the preload's, call for call", () => {
  assert.deepEqual(ACC_SPEC, preloadSpec());
});

test('every IPC channel main registers has a class, and every class names a real channel', () => {
  const files = fs.readdirSync(path.join(root, 'src/main'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.js')).map((e) => path.join(e.parentPath, e.name));
  const registered = new Set(files.flatMap((f) => [...fs.readFileSync(f, 'utf8').matchAll(/\b(?:handle|on)\('([a-zA-Z]+:[a-zA-Z-]+)'/g)].map((m) => m[1])));
  assert.ok(registered.size > 90);
  assert.deepEqual([...registered].filter((c) => !Object.hasOwn(CHANNEL_CLASS, c)), [], 'classify these in CHANNEL_CLASS');
  assert.deepEqual(Object.keys(CHANNEL_CLASS).filter((c) => !registered.has(c)), [], 'no longer registered');
});

test('every event the window listens for has a class', () => {
  const events = leaves(ACC_SPEC).filter((l) => l.startsWith('listen ')).map((l) => l.slice(7));
  assert.deepEqual(events.filter((e) => !Object.hasOwn(EVENT_CLASS, e)), []);
});

test('R4 serves look, act and elevated (the server asks a step-up of elevated): PC-only and unknown channels are refused with a reason', () => {
  assert.deepEqual(channelAccess('hub:scan'), { ok: true, cls: 'look' });
  for (const ch of ['term:write', 'term:create', 'term:list', 'chat:send', 'agents:stopAll', 'mcp:log', 'remote:revoke', 'remote:turnOff']) assert.deepEqual(channelAccess(ch), { ok: true, cls: 'act' }, ch);
  for (const ch of ['mcp:answer', 'approvals:decide', 'integrations:install', 'prefs:set']) assert.deepEqual(channelAccess(ch), { ok: true, cls: 'elevated' }, ch);
  for (const [ch, cls, why] of [['remote:pair', 'pc', /Only at the PC/], ['tabs:restore', 'pc', /Only at the PC/], ['layout:save', 'pc', /Only at the PC/], ['nope:x', 'unknown', /knows/], [undefined, 'unknown', /knows/]]) {
    const a = channelAccess(ch);
    assert.equal(a.ok, false, String(ch));
    assert.equal(a.cls, cls);
    assert.match(String(a.why), /** @type {RegExp} */ (why));
  }
  // What decides who gets in, and the pairing code, never reach a device; a device may only take access away.
  for (const ch of ['remote:info', 'remote:configure', 'remote:pair', 'remote:signOutAll', 'tabs:bounds', 'workspace:pick']) assert.equal(CHANNEL_CLASS[ch], 'pc', ch);
  assert.equal(CHANNEL_CLASS['remote:devices'], 'look');
  assert.equal(eventServed('remote:changed'), false);
  // What an MCP client or the chat was asked is *act*: served from R2, never to a *look*-only build.
  for (const ch of ['mcp:log', 'activity:list', 'chat:info', 'chat:list', 'connections:check']) assert.equal(CHANNEL_CLASS[ch], 'act', ch);
  for (const ev of ['mcp:logged', 'mcp:confirm', 'activity:changed', 'chat:event', 'term:data']) assert.equal(eventServed(ev), true, ev);
  assert.equal(eventServed('hub:changed'), true);
  assert.equal(eventServed('made:up'), false);
});

test('requestRefusal: Host and login exact, Origin on POST, and the event stream from the same site', () => {
  const config = { host: 'pc.tail1.ts.net', login: 'me@github' };
  const ok = { method: 'GET', path: '/index.html', host: 'pc.tail1.ts.net', login: 'me@github' };
  assert.equal(requestRefusal(ok, config), null);
  assert.equal(requestRefusal({ ...ok, host: 'PC.tail1.ts.net:443' }, config), null);
  assert.equal(requestRefusal({ ...ok, host: 'evil.ts.net' }, config), 'wrong Host');
  assert.equal(requestRefusal({ ...ok, host: undefined }, config), 'wrong Host');
  assert.equal(requestRefusal({ ...ok, login: 'friend@github' }, config), 'not the allowed Tailscale login');
  assert.equal(requestRefusal({ ...ok, login: undefined }, config), 'not the allowed Tailscale login');
  assert.equal(requestRefusal({ ...ok, method: 'POST', origin: 'https://pc.tail1.ts.net' }, config), null);
  assert.equal(requestRefusal({ ...ok, method: 'POST' }, config), 'wrong Origin');
  assert.equal(requestRefusal({ ...ok, method: 'POST', origin: 'https://evil.example' }, config), 'wrong Origin');
  assert.equal(requestRefusal({ ...ok, path: '/api/events', fetchSite: 'same-origin' }, config), null);
  assert.equal(requestRefusal({ ...ok, path: '/api/events', fetchSite: 'cross-site' }, config), 'wrong Origin');
  assert.equal(requestRefusal({ ...ok, path: '/api/events', origin: 'https://evil.example' }, config), 'wrong Origin');
  assert.equal(requestRefusal(ok, { host: '', login: '' }), 'no host name or login set');
});

test('unlocked: 15 minutes idle or 8 hours at most', () => {
  const t = 1_000_000_000;
  assert.equal(unlocked(undefined, t), false);
  assert.equal(unlocked({ unlockedAt: t, lastActive: t }, t + IDLE_MS - 1), true);
  assert.equal(unlocked({ unlockedAt: t, lastActive: t }, t + IDLE_MS), false);
  assert.equal(unlocked({ unlockedAt: t, lastActive: t + UNLOCK_MAX_MS - 1 }, t + UNLOCK_MAX_MS - 1), true);
  assert.equal(unlocked({ unlockedAt: t, lastActive: t + UNLOCK_MAX_MS }, t + UNLOCK_MAX_MS), false);
});

test('pairing codes: XXXX-XXXX from a readable alphabet, matched without case or the dash', () => {
  const code = pairCode(() => new Uint8Array([0, 1, 2, 31, 32, 255, 18, 9]));
  assert.equal(code, '012Z-0ZJ9');
  assert.match(pairCode(), /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  assert.equal(codeMatches('012z-0zj9', code), true);
  assert.equal(codeMatches('012Z 0ZJ9', code), true);
  assert.equal(codeMatches('012Z0ZJ9', code), true);
  assert.equal(codeMatches('012Z-0ZJ90', code), false);
  assert.equal(codeMatches('012Z-0ZJ8', code), false);
  assert.equal(codeMatches('', code), false);
  assert.equal(codeMatches(undefined, code), false);
});

test('device names, settings and the cookie are checked', () => {
  assert.equal(deviceName('  Phone '), 'Phone');
  for (const bad of ['', ' ', 'x'.repeat(41), 'a\u0000b', 'a‮b', null]) assert.throws(() => deviceName(bad), /1 to 40/);
  assert.deepEqual(remoteConfig({}), { enabled: false, port: 47821, host: '', login: '' });
  assert.deepEqual(remoteConfig({ enabled: true, host: 'PC.Tail1.ts.net ', login: ' Me@GitHub', port: '50000' }), { enabled: true, port: 50000, host: 'pc.tail1.ts.net', login: 'me@github' });
  assert.throws(() => remoteConfig({ enabled: true }), /before turning/);
  for (const port of [80, 70000, 1.5, 'x']) assert.throws(() => remoteConfig({ port }), /1024/);
  for (const host of ['pc', 'pc .ts.net', 'http://pc.ts.net', '-pc.ts.net', 'pc.ts.net/x']) assert.throws(() => remoteConfig({ host }), /MagicDNS/, host);
  assert.throws(() => remoteConfig({ login: 'a b' }), /login/);
  assert.equal(cookieToken('a=1; __Host-houston=tok; b=2'), 'tok');
  assert.equal(cookieToken('houston=tok'), '');
  assert.equal(cookieToken(undefined), '');
  const c = setCookie('tok', 30 * 24 * 3600_000);
  for (const part of ['__Host-houston=tok', 'Path=/', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Max-Age=2592000']) assert.ok(c.includes(part), part);
  assert.doesNotMatch(c, /Domain=/);
});

test('a log line has no arguments', () => {
  const line = JSON.parse(remoteLogLine({ time: 't', device: 'Phone', channel: 'term:write', cls: 'act', outcome: 'refused' }));
  assert.deepEqual(Object.keys(line).sort(), ['channel', 'class', 'device', 'outcome', 'time']);
});

test("remoteHtml loads window.acc before app.js; the page's CSP keeps script-src 'self'", () => {
  const html = remoteHtml(read('src/renderer/index.html'));
  assert.ok(html.indexOf('remote/install.js') < html.indexOf('src="app.js"'));
  assert.match(html, /script-src 'self'/);
  assert.match(html, /name="viewport"/);
  assert.throws(() => remoteHtml('<html></html>'), /expected/);
});

test('remoteApi: invoke posts the channel and arguments, a refusal rejects with its reason, 401 goes to the unlock page', async () => {
  /** @type {any[]} */
  const posts = [];
  /** @type {string[]} */
  const went = [];
  let status = 200;
  /** @type {any} */
  let reply = { result: 42 };
  const fake = async (/** @type {string} */ url, /** @type {any} */ init) => { posts.push([url, JSON.parse(init.body)]); return { status, ok: status === 200, json: async () => reply }; };
  const api = remoteApi({ fetch: /** @type {any} */ (fake), go: (u) => went.push(u), EventSource: /** @type {any} */ (class {}) });
  assert.equal(await api.hub.scan('x', undefined), 42);
  assert.deepEqual(posts[0], ['/api/call', { channel: 'hub:scan', args: ['x'] }]);
  status = 403;
  reply = { error: 'Only at the PC.' };
  await assert.rejects(api.remote.pair(), /Only at the PC/);
  status = 401;
  await assert.rejects(api.git.status(), /locked/);
  assert.deepEqual(went, ['/remote/unlock.html']);
  // A send isn't answered and never throws.
  status = 403;
  api.term.setActive(1);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(posts.at(-1), ['/api/call', { channel: 'term:active', args: [1] }]);
});

test('remoteApi: keystrokes to a terminal go in one call per batch; layout, terminal sizes and PC-only sends stay on the device', async () => {
  /** @type {any[]} */
  const posts = [];
  /** @type {(() => void)[]} */
  const timers = [];
  const fake = async (/** @type {string} */ url, /** @type {any} */ init) => { posts.push(JSON.parse(init.body)); return { status: 200, ok: true, json: async () => ({ result: null }) }; };
  const api = remoteApi({ fetch: /** @type {any} */ (fake), go: () => {}, EventSource: /** @type {any} */ (class {}), wait: (fn) => { timers.push(fn); } });
  for (const k of ['l', 's', '\r']) api.term.write(1, k);
  api.term.write(2, 'x');
  assert.equal(posts.length, 0);
  assert.equal(timers.length, 2);
  timers.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(posts, [{ channel: 'term:write', args: [1, 'ls\r'] }, { channel: 'term:write', args: [2, 'x'] }]);
  api.term.write(1, 'y');
  assert.equal(timers.length, 3, 'a new batch after the last was sent');
  posts.length = 0;
  api.term.resize(1, 40, 20);
  api.tabs.setBounds({});
  api.tabs.setHidden(true);
  assert.equal(await api.saveLayout({ chatOpen: true }), undefined);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(posts, []);
});

test('remoteApi: one event stream, events go to their listeners, "locked" goes to the unlock page', () => {
  /** @type {any[]} */
  const sources = [];
  class FakeES {
    /** @param {string} url */
    constructor(url) { this.url = url; /** @type {Record<string, Function>} */ this.on = {}; sources.push(this); }
    /** @param {string} type @param {Function} fn */
    addEventListener(type, fn) { this.on[type] = fn; }
  }
  /** @type {string[]} */
  const went = [];
  const api = remoteApi({ fetch: /** @type {any} */ (async () => ({})), EventSource: /** @type {any} */ (FakeES), go: (u) => went.push(u) });
  /** @type {any[]} */
  const got = [];
  const off = api.hub.onChanged((/** @type {unknown[]} */ ...a) => got.push(['hub', ...a]));
  api.recent.onChanged((/** @type {unknown} */ a) => got.push(['recent', a]));
  assert.equal(sources.length, 1);
  assert.equal(sources[0].url, '/api/events');
  sources[0].on.message({ data: JSON.stringify({ channel: 'hub:changed', args: [1, 2] }) });
  sources[0].on.message({ data: JSON.stringify({ channel: 'recent:changed', args: ['r'] }) });
  sources[0].on.message({ data: 'not json' });
  off();
  sources[0].on.message({ data: JSON.stringify({ channel: 'hub:changed', args: [3] }) });
  assert.deepEqual(got, [['hub', 1, 2], ['recent', 'r']]);
  sources[0].on.locked();
  assert.deepEqual(went, ['/remote/unlock.html']);
});

test('the remote page and its scripts call nothing but their own origin and write no HTML', () => {
  for (const f of ['acc.js', 'install.js', 'unlock.js', 'page.js', 'spec.js']) {
    const text = read(`src/remote/${f}`);
    assert.doesNotMatch(text, /https?:\/\//, f);
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|eval\(/, f);
  }
});

test('the key row: Esc, Tab and arrows in either cursor-key mode; a latched Ctrl changes one typed character', () => {
  assert.deepEqual(KEY_ROW.map((k) => k.id), ['esc', 'tab', 'ctrl', 'left', 'up', 'down', 'right']);
  assert.equal(keySequence('esc'), '\x1b');
  assert.equal(keySequence('tab'), '\t');
  assert.equal(keySequence('up'), '\x1b[A');
  assert.equal(keySequence('left', true), '\x1bOD', 'application cursor mode, as vim sets it');
  assert.equal(keySequence('ctrl'), '');
  assert.equal(withCtrl('c'), '\x03');
  assert.equal(withCtrl('C'), '\x03');
  assert.equal(withCtrl('['), '\x1b');
  assert.equal(withCtrl(' '), '\x00');
  assert.equal(withCtrl('1'), '1');
  assert.equal(withCtrl('ls'), 'ls', 'a soft keyboard\'s word goes through');
});

test('remoteApi: the menu and folder dialogs are answered on the device and never sent to the PC', async () => {
  /** @type {string[]} */
  const sent = [];
  const fake = async (/** @type {string} */ _u, /** @type {any} */ init) => { sent.push(JSON.parse(init.body).channel); return { status: 200, ok: true, json: async () => ({ result: 'pc' }) }; };
  const api = remoteApi({ fetch: /** @type {any} */ (fake), go: () => {}, EventSource: /** @type {any} */ (class {}), local: { 'menu:popup': (items) => `local:${items.length}`, 'workspace:pick': () => 'D:/work' } });
  assert.equal(await api.menu([{ id: 'a', label: 'A' }]), 'local:1');
  assert.equal(await api.workspace.pick(), 'D:/work');
  assert.equal(await api.agents.pickFolder(), 'pc', 'a channel with no local answer still goes to the PC');
  assert.deepEqual(sent, ['agents:pickFolder']);
});

test('the remote page lets the phone keyboard resize the layout, so the terminal stays above it', () => {
  assert.match(remoteHtml('<title>Houston</title><script type="module" src="app.js"></script>'), /interactive-widget=resizes-content/);
});

test('remoteApi: an elevated call asks for a step-up, signs it and sends it with the call; a cancelled passkey prompt sends nothing', async () => {
  /** @type {any[]} */
  const posts = [];
  const fake = async (/** @type {string} */ url, /** @type {any} */ init) => {
    posts.push([url, JSON.parse(init.body)]);
    const body = url === '/api/stepup/options' ? { challenge: 'c-1', allowCredentials: [] } : { result: { result: 'allow' } };
    return { status: 200, ok: true, json: async () => body };
  };
  let cancel = false;
  const api = remoteApi({ fetch: /** @type {any} */ (fake), go: () => {}, EventSource: /** @type {any} */ (class {}), assert: async (o) => { if (cancel) throw new Error('NotAllowedError'); return { signed: o.challenge }; } });
  assert.deepEqual(await api.approvals.decide('ap-1', 'once'), { result: 'allow' });
  assert.deepEqual(posts, [
    ['/api/stepup/options', { channel: 'approvals:decide', args: ['ap-1', 'once'] }],
    ['/api/call', { channel: 'approvals:decide', args: ['ap-1', 'once'], assertion: { challenge: 'c-1', response: { signed: 'c-1' } } }],
  ]);
  posts.length = 0;
  await api.logs.query({});
  assert.equal(posts.length, 1, 'a look call takes no step-up');
  posts.length = 0;
  cancel = true;
  await assert.rejects(api.mcp.answer(3, true), /cancelled, so nothing was done/);
  assert.deepEqual(posts.map((p) => p[0]), ['/api/stepup/options']);
});
