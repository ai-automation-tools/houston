import test from 'node:test';
import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { openAudit } from '../../core/audit.js';
import { createTranscripts } from '../../core/transcripts.js';
import { createApprovals } from '../../core/approvals.js';
import { attachSession } from '../../core/client.js';
import { ADMIN_METHODS } from '../../core/client.js';
import { CONTROL_CALLER, METHODS, callControl, keyHash, memoryPairing, queryAudit, startControl } from '../../core/control.js';
import { migrate, openDb } from '../../core/db.js';
import { OPERATOR, createRegistry, ensureOperator } from '../../core/identities.js';
import { RunnerError } from '../../core/runner.js';
import { StandingError } from '../../core/standing.js';
import { createSkills } from '../../core/skills.js';
import { core } from '../../src/main/core.js';

const CTL = fileURLToPath(new URL('../../core/ctl.js', import.meta.url));
/** A window's pairing key (src/main/window-key.js makes one like it): the first call that sends it pairs the test's Core. */
const WINDOW_KEY = 'w'.repeat(43);

/** A fake runner that records what it was asked. */
function fakeRunner() {
  const live = new Map();
  const starts = [];
  return {
    starts,
    live,
    start: async (spec) => {
      starts.push(spec);
      if (spec.identity === 'local:refused') throw new RunnerError('the identity is suspended');
      const id = `s${starts.length}`;
      let settle;
      const done = new Promise((r) => { settle = r; });
      const s = {
        id, identity: spec.identity, workspace: spec.workspace, startedAt: '2026-11-12T00:00:00.000Z',
        input: new PassThrough(), output: new PassThrough(), sizes: [], done,
        resize: (size) => s.sizes.push(size),
        exit: (code, extra = {}) => { live.delete(id); settle({ reason: `exit ${code}`, exitCode: code, ...extra }); },
        stop: async () => { live.delete(id); const end = { reason: 'stopped', exitCode: null }; settle(end); return end; },
      };
      live.set(id, s);
      return s;
    },
    get: (id) => live.get(id),
    list: () => [...live.values()].map(({ id, identity, workspace, startedAt }) => ({ id, identity, workspace, startedAt })),
    stopAll: () => Promise.all([...live.values()].map((s) => s.stop())),
    backends: () => [{ name: 'codex', displayName: 'Codex', hosts: ['chatgpt.com:443'], signIn: 'x', installed: true }],
  };
}

/** @param {any} t @param {object} [extra] more startControl options */
async function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-ctl-'));
  const audit = openAudit(path.join(dir, 'audit'));
  const runner = fakeRunner();
  const db = openDb(':memory:');
  migrate(db);
  ensureOperator(db, audit);
  const registry = createRegistry({ db, audit });
  const approvals = createApprovals({ audit });
  const transcripts = createTranscripts({ dir: path.join(dir, 'transcripts'), audit });
  const control = await startControl({ dir, runner, registry, audit, schema: 3, approvals, transcripts, checkContainment: async () => ({ ok: true, tier: 'base-container' }), ...extra });
  t.after(async () => { await control.close(); audit.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (method, params) => callControl(dir, method, params, { timeoutMs: 5000, windowKey: WINDOW_KEY });
  return { dir, audit, runner, control, call, approvals };
}

/** Send raw lines on one connection; resolve with every answer line once the Core closes it or `count` arrive. */
function raw(pipe, lines, count = Infinity) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(pipe);
    let buf = '';
    const done = () => { sock.destroy(); resolve(buf.split('\n').filter(Boolean).map((l) => JSON.parse(l))); };
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(lines.join('\n') + '\n'));
    sock.on('data', (c) => { buf += c; if (buf.split('\n').filter(Boolean).length >= count) done(); });
    sock.on('end', done);
    sock.on('error', reject);
  });
}

test('control.json names the pipe and a token, and goes away on close', async (t) => {
  const s = await setup(t);
  const info = JSON.parse(fs.readFileSync(s.control.file, 'utf8'));
  assert.equal(info.pipe, s.control.pipe);
  assert.equal(info.pid, process.pid);
  assert.ok(info.token.length >= 40);
  if (process.platform === 'win32') assert.match(info.pipe, /^\\\\\.\\pipe\\houston-core-[0-9a-f]{32}$/);
  await s.control.close();
  assert.equal(fs.existsSync(s.control.file), false);
});

test('a request with a wrong or missing token is refused, audited, and its connection closed', async (t) => {
  const s = await setup(t);
  const answers = await raw(s.control.pipe, [
    JSON.stringify({ id: 7, token: 'nope', method: 'session.list' }),
    JSON.stringify({ id: 8, token: JSON.parse(fs.readFileSync(s.control.file, 'utf8')).token, method: 'session.list' }),
  ]);
  // The second line, with the right token, is never answered: the connection closed after the first.
  assert.deepEqual(answers, [{ id: 7, error: { code: 'unauthorized', message: 'bad or missing token' } }]);
  const none = await raw(s.control.pipe, [JSON.stringify({ id: 1, method: 'stop.all' })]);
  assert.equal(none[0].error.code, 'unauthorized');
  const denied = [...s.audit.events()].filter((e) => e.type === 'control.denied');
  assert.deepEqual(denied.map((e) => [e.resource.id, e.decision.result, e.decision.reasons[0]]), [['session.list', 'deny', 'wrong token'], ['stop.all', 'deny', 'no token']]);
});

test('lines that are not JSON objects, and oversized requests, close the connection', async (t) => {
  const s = await setup(t);
  assert.equal((await raw(s.control.pipe, ['{nope']))[0].error.code, 'bad_request');
  assert.equal((await raw(s.control.pipe, ['[1,2]']))[0].error.code, 'bad_request');
  const big = await raw(s.control.pipe, ['x'.repeat(1024 * 1024 + 10)]);
  assert.deepEqual(big[0].error, { code: 'bad_request', message: 'a request is at most 1 MB' });
});

test('unknown methods, including inherited names, are refused', async (t) => {
  const s = await setup(t);
  for (const m of ['session.delete', 'constructor', '__proto__', 'toString']) {
    await assert.rejects(s.call(m), (e) => e.code === 'unknown_method' && e.message.includes(METHODS.join(', ')));
  }
});

test('session.start validates, passes the spec to the runner, drains the terminal, and returns the public fields', async (t) => {
  const s = await setup(t);
  const started = await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'cmd.exe', size: { rows: 30, columns: 100 }, program: { pathDirs: ['C:\\Program Files\\nodejs'] } });
  assert.deepEqual(started, { id: 's1', identity: 'local:dev', workspace: 'D:\\w', startedAt: '2026-11-12T00:00:00.000Z' });
  assert.deepEqual(s.runner.starts[0], { identity: 'local:dev', workspace: 'D:\\w', command: 'cmd.exe', attended: undefined, size: { rows: 30, columns: 100 }, program: { readonly: undefined, pathDirs: ['C:\\Program Files\\nodejs'], env: undefined } });
  assert.equal(s.runner.live.get('s1').output.readableFlowing, true);
  assert.deepEqual(await s.call('session.list'), [started]);

  // No command is the runner's call (a backend identity's manifest sets it), so it passes through as undefined.
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w' });
  assert.equal(s.runner.starts[1].command, undefined);
  for (const bad of [{}, { identity: 'local:dev', workspace: 'D:\\w', command: 3 }, { identity: 1, workspace: 'D:\\w', command: 'x' },
    { identity: 'a', workspace: 'b', command: 'c', attended: 'yes' }, { identity: 'a', workspace: 'b', command: 'c', program: { readonly: 'C:\\' } }]) {
    await assert.rejects(s.call('session.start', bad), (e) => e.code === 'bad_request');
  }
  await assert.rejects(s.call('session.start', { identity: 'local:refused', workspace: 'b', command: 'c' }), (e) => e.code === 'refused' && /suspended/.test(e.message));
});

test('identity.learn: an unattended learning run, answered when it ends with its draft grants; ctl adds none without a terminal', async (t) => {
  const s = await setup(t);
  /** End the next session the fake runner starts, with what a learning run found. */
  const endNext = (n, extra) => {
    const tick = setInterval(() => { const live = s.runner.live.get(`s${n}`); if (live) { clearInterval(tick); live.exit(1, extra); } }, 5);
  };
  const found = { proposals: [{ resource: 'file:C:/Python312/**', permission: 'read', effect: 'allow', evidence: ['C:/Python312/python.exe'] }], ignored: { 'ui denials': 1 }, truncated: false };
  endNext(1, found);
  const r = await s.call('identity.learn', { identity: 'local:dev', workspace: 'D:\\w', command: 'python -m pytest', minutes: 2, program: { pathDirs: ['C:\\Python312'] } });
  assert.deepEqual(r, { session: 's1', identity: 'local:dev', workspace: 'D:\\w', reason: 'exit 1', exitCode: 1, ...found });
  assert.deepEqual(s.runner.starts[0], {
    identity: 'local:dev', workspace: 'D:\\w', command: 'python -m pytest', attended: false, learn: true, timeoutMs: 120_000,
    program: { readonly: undefined, pathDirs: ['C:\\Python312'], env: undefined },
  });
  endNext(2, { captureError: 'trace failed' });
  assert.equal((await s.call('identity.learn', { identity: 'local:dev', workspace: 'D:\\w', command: 'x' })).captureError, 'trace failed');
  assert.equal(s.runner.starts[1].timeoutMs, 5 * 60_000);
  for (const minutes of [0, 61, 1.5, '5']) await assert.rejects(s.call('identity.learn', { identity: 'local:dev', workspace: 'D:\\w', command: 'x', minutes }), (e) => e.code === 'bad_request');
  await assert.rejects(s.call('identity.learn', { identity: 'local:refused', workspace: 'D:\\w', command: 'x' }), (e) => e.code === 'refused');

  endNext(4, found);
  const out = await new Promise((resolve) => {
    execFile(process.execPath, [CTL, 'identity.learn', 'identity=local:dev', 'workspace=D:\\w', 'command=x'], { env: { ...process.env, HOUSTON_CORE_DATA: s.dir } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
  assert.equal(out.code, 0, out.stderr);
  assert.equal(JSON.parse(out.stdout).proposals.length, 1);
  assert.match(out.stderr, /1 draft grants; none added/);
});

test('backend.list returns the runner\'s manifests', async (t) => {
  const s = await setup(t);
  assert.deepEqual((await s.call('backend.list')).map((b) => [b.name, b.installed]), [['codex', true]]);
});

test('session.attach: replays recent output, streams the rest, types and resizes, and ends with the session', async (t) => {
  const s = await setup(t);
  await assert.rejects(attachSession(s.dir, 'nope', { onData() {}, onEnd() {} }), (e) => e.code === 'not_found');
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  const live = s.runner.live.get('s1');
  // Split inside a multi-byte character: the Core decodes across chunks.
  const euro = Buffer.from('€');
  live.output.write(Buffer.concat([Buffer.from('before '), euro.subarray(0, 1)]));
  live.output.write(euro.subarray(1));
  await new Promise((r) => setImmediate(r));

  const seen = [];
  let ended;
  const gotEnd = new Promise((r) => { ended = r; });
  const a = await attachSession(s.dir, 's1', { onData: (d) => seen.push(d), onEnd: ended });
  const typed = new Promise((r) => live.input.once('data', (d) => r(String(d))));
  a.write('dir\r');
  assert.equal(await typed, 'dir\r');
  a.resize(40, 9999);
  live.output.write('after');
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(live.sizes, [{ rows: 40, columns: 500 }]);
  assert.equal(seen.join(''), 'before €after');

  // A second viewer gets the same tail; detaching it leaves the session running.
  const b = await attachSession(s.dir, 's1', { onData() {}, onEnd() {} });
  b.close();
  live.exit(0);
  assert.deepEqual(await gotEnd, { reason: 'exit 0', exitCode: 0 });
  await assert.rejects(attachSession(s.dir, 's1', { onData() {}, onEnd() {} }), (e) => e.code === 'not_found');
});

test('an attached connection that sends anything else is closed, and the session runs on', async (t) => {
  const s = await setup(t);
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  const { pipe, token } = JSON.parse(fs.readFileSync(path.join(s.dir, 'control.json'), 'utf8'));
  const lines = await raw(pipe, [{ id: 1, token, method: 'session.attach', params: { id: 's1' } }, { method: 'stop.all', token }].map((m) => JSON.stringify(m)));
  assert.deepEqual(lines[0], { id: 1, result: { attached: 's1' } });
  assert.equal(lines.at(-1).error.code, 'bad_request');
  assert.deepEqual((await s.call('session.list')).map((x) => x.id), ['s1']);
});

test('approval.list and approval.decide: the inbox over the pipe', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.call('approval.list'), []);
  const waiting = s.approvals.ask({ identity: 'local:dev', session_id: 's1', workspace: 'D:/w', action: 'net.connect', resource: { type: 'Host', id: 'example.com:443' }, policy_version: 'v' });
  const [card] = await s.call('approval.list');
  assert.deepEqual([card.identity, card.resource.id], ['local:dev', 'example.com:443']);
  await assert.rejects(s.call('approval.decide', { id: card.id, answer: 'sure' }), (e) => e.code === 'bad_request');
  await assert.rejects(s.call('approval.decide', { answer: 'once' }), (e) => e.code === 'bad_request');
  for (const via of ['', 'x'.repeat(65), 'Phone\nforged line', 7]) await assert.rejects(s.call('approval.decide', { id: card.id, answer: 'once', via }), (e) => e.code === 'bad_request', JSON.stringify(via));
  assert.deepEqual(await s.call('approval.decide', { id: card.id, answer: 'session', via: 'Phone' }), { result: 'allow' });
  assert.equal((await waiting).result, 'allow');
  await assert.rejects(s.call('approval.decide', { id: card.id, answer: 'deny' }), (e) => e.code === 'not_found');
  s.approvals.endSession('s1');
});

test('transcript.get: what the session printed, redacted, while it runs and after it ends', async (t) => {
  const s = await setup(t);
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  s.runner.get('s1').output.write('hello\r\nDB_PASSWORD=hunter22\r\n');
  await new Promise((r) => setImmediate(r));
  const running = await s.call('transcript.get', { id: 's1' });
  assert.match(running.text, /^# session s1 · local:dev · D:\\w · started .*\nhello\nDB_PASSWORD=\[REDACTED:secret\]\n$/);
  s.runner.get('s1').exit(0);
  await new Promise((r) => setTimeout(r, 20));
  assert.match((await s.call('transcript.get', { id: 's1' })).text, /\n# ended: exit 0\n$/);
  await assert.rejects(s.call('transcript.get', { id: 'missing' }), (e) => e.code === 'not_found');
  await assert.rejects(s.call('transcript.get', {}), (e) => e.code === 'bad_request');
});

test('session.stop, stop.all', async (t) => {
  const s = await setup(t);
  await assert.rejects(s.call('session.stop', { id: 'missing' }), (e) => e.code === 'not_found');
  await assert.rejects(s.call('session.stop', {}), (e) => e.code === 'bad_request');
  for (let i = 0; i < 3; i++) await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  assert.deepEqual(await s.call('session.stop', { id: 's2' }), { reason: 'stopped', exitCode: null });
  assert.deepEqual(await s.call('stop.all'), { stopped: 2, paused: 0 });
  assert.deepEqual(await s.call('session.list'), []);
  const { events: [e] } = await s.call('audit.query', { type: 'stop.all' });
  assert.deepEqual([e.identity.subject, e.decision.reasons], ['local:operator', ['2 running']]);
});

test('standing grants: not_found without them; a run is tapped like any session; Stop All pauses them before stopping sessions', async (t) => {
  const none = await setup(t);
  await assert.rejects(none.call('standing.list'), (e) => e.code === 'not_found' && /no standing grants/.test(e.message));
  /** @type {string[]} */
  const order = [];
  /** @type {any} */
  let runner;
  const standing = {
    list: () => [{ id: 'nightly' }], get: (id) => ({ id }), create: (p) => ({ id: p.id }), update: (id, p) => ({ id, maxMinutes: p.maxMinutes }),
    pause: (id) => ({ id, status: 'paused' }), resume: (id) => ({ id, status: 'active' }), revoke: (id) => ({ id, status: 'revoked' }),
    pauseAll: () => { order.push('pause'); return ['nightly']; },
    run: async (id) => {
      if (id === 'late') throw new StandingError('expired', 'late: it expired');
      const s = await runner.start({ identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
      return Object.assign(s, { standingGrant: id });
    },
  };
  const s = await setup(t, { standing });
  runner = s.runner;
  const stopAll = runner.stopAll;
  runner.stopAll = () => { order.push('stop'); return stopAll(); };
  assert.deepEqual(await s.call('standing.list'), [{ id: 'nightly' }]);
  assert.deepEqual(await s.call('standing.update', { id: 'nightly', maxMinutes: 5 }), { id: 'nightly', maxMinutes: 5 });
  assert.deepEqual(await s.call('standing.revoke', { id: 'nightly' }), { id: 'nightly', status: 'revoked' });
  await assert.rejects(s.call('standing.run', { id: 'late' }), (e) => e.code === 'expired');
  const started = await s.call('standing.run', { id: 'nightly' });
  assert.deepEqual([started.id, started.standingGrant], ['s1', 'nightly']);
  runner.live.get('s1').output.write('scheduled output\r\n');
  runner.live.get('s1').exit(0);
  await new Promise((r) => setTimeout(r, 50));
  assert.match((await s.call('transcript.get', { id: 's1' })).text, /scheduled output/);
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  assert.deepEqual(await s.call('stop.all'), { stopped: 1, paused: 1 });
  assert.deepEqual(order, ['pause', 'stop']);
});

test('several requests on one connection are each answered with their id', async (t) => {
  const s = await setup(t);
  const { token } = JSON.parse(fs.readFileSync(s.control.file, 'utf8'));
  const answers = await raw(s.control.pipe, [
    JSON.stringify({ id: 'a', token, method: 'session.list' }),
    JSON.stringify({ id: 'b', token, method: 'nope' }),
    JSON.stringify({ id: 'c', token, method: 'audit.query', params: [] }),
  ], 3);
  assert.deepEqual(answers.map((a) => [a.id, a.error?.code ?? 'ok']).sort(), [['a', 'ok'], ['b', 'unknown_method'], ['c', 'bad_request']]);
});

test('audit.query filters, keeps the newest, and says when it cut', async (t) => {
  const s = await setup(t);
  const ev = (type, session, result, subject = 'local:dev') => s.audit.append({ type, action: type, identity: { subject }, session_id: session, resource: { type: 'Session', id: session }, decision: { result, policy_version: 'v' } });
  ev('session.start', 'x', 'allow'); ev('egress.connect', 'x', 'deny'); ev('egress.connect', 'x', 'allow'); ev('session.start', 'y', 'deny', 'local:other');
  const types = (r) => r.events.map((e) => `${e.type}/${e.session_id}/${e.decision.result}`);
  assert.deepEqual(types(await s.call('audit.query', { session_id: 'x' })), ['session.start/x/allow', 'egress.connect/x/deny', 'egress.connect/x/allow']);
  assert.deepEqual(types(await s.call('audit.query', { type: 'egress.connect', result: 'deny' })), ['egress.connect/x/deny']);
  assert.deepEqual(types(await s.call('audit.query', { identity: 'local:other' })), ['session.start/y/deny']);
  const last = await s.call('audit.query', { session_id: 'x', limit: 2 });
  assert.deepEqual([types(last), last.truncated], [['egress.connect/x/deny', 'egress.connect/x/allow'], true]);
  assert.equal((await s.call('audit.query', { since: '2999-01-01' })).events.length, 0);
  for (const bad of [{ limit: 0 }, { limit: 1001 }, { limit: 1.5 }, { since: 'soon' }, { type: 3 }]) {
    await assert.rejects(s.call('audit.query', bad), (e) => e.code === 'bad_request');
  }
  assert.equal(queryAudit(s.audit, {}).truncated, false);
});

test('identities and grants over the pipe; suspending or retiring stops that identity\'s sessions only', async (t) => {
  const s = await setup(t);
  const made = await s.call('identity.create', { id: 'local:dev-shell', kind: 'ai-agent', displayName: 'Dev shell' });
  assert.deepEqual([made.status, made.owner], ['draft', OPERATOR]);
  await assert.rejects(s.call('identity.create', { id: 'local:dev-shell', kind: 'ai-agent', displayName: 'Again' }), (e) => e.code === 'conflict');
  await assert.rejects(s.call('identity.create', { id: 'nope', kind: 'ai-agent', displayName: 'X' }), (e) => e.code === 'bad_request');
  await assert.rejects(s.call('identity.get', { id: 'local:nobody' }), (e) => e.code === 'not_found');

  const g = await s.call('grant.add', { identity: 'local:dev-shell', resource: 'file:D:/work/**', permission: 'write' });
  assert.equal((await s.call('identity.get', { id: 'local:dev-shell' })).grants[0].id, g.id);
  assert.equal((await s.call('identity.activate', { id: 'local:dev-shell' })).status, 'active');
  assert.deepEqual((await s.call('identity.list', { status: 'active' })).map((i) => i.id), ['local:dev-shell', OPERATOR]);

  await s.call('session.start', { identity: 'local:dev-shell', workspace: 'D:\\work', command: 'c' });
  await s.call('session.start', { identity: 'local:dev-shell', workspace: 'D:\\work', command: 'c' });
  await s.call('session.start', { identity: 'local:other', workspace: 'D:\\work', command: 'c' });
  // A grant change names the identity's running sessions and what it does to them (HOU-SEC-018).
  const deny = await s.call('grant.add', { identity: 'local:dev-shell', resource: 'net:pastebin.com:443', permission: 'connect', effect: 'deny' });
  assert.equal(deny.running.length, 2);
  assert.match(deny.runningNote, /^2 running sessions of local:dev-shell: a removed grant or a deny applies to their next network or tool request/);
  assert.deepEqual((await s.call('grant.remove', { id: deny.id })).running.length, 2);
  const suspended = await s.call('identity.suspend', { id: 'local:dev-shell', reason: 'checking' });
  assert.deepEqual([suspended.identity.status, suspended.stopped], ['suspended', 2]);
  assert.deepEqual((await s.call('session.list')).map((x) => x.identity), ['local:other']);
  await s.call('identity.activate', { id: 'local:dev-shell' });
  const retired = await s.call('identity.retire', { id: 'local:dev-shell' });
  assert.deepEqual([retired.identity.status, retired.stopped], ['retired', 0]);
  await assert.rejects(s.call('identity.activate', { id: 'local:dev-shell' }), (e) => e.code === 'conflict');
  await assert.rejects(s.call('grant.add', { identity: 'local:dev-shell', resource: 'file:D:/w/**', permission: 'read' }), (e) => e.code === 'conflict');
  assert.equal((await s.call('grant.remove', { id: g.id })).id, g.id);
  await assert.rejects(s.call('grant.remove', { id: g.id }), (e) => e.code === 'not_found');

  const changes = (await s.call('audit.query', { type: 'identity.lifecycle' })).events.map((e) => `${e.resource.id} ${e.lifecycle.from}->${e.lifecycle.to}`);
  assert.deepEqual(changes, [`${OPERATOR} null->active`, 'local:dev-shell null->draft', 'local:dev-shell draft->active', 'local:dev-shell active->suspended', 'local:dev-shell suspended->active', 'local:dev-shell active->retired']);
  assert.deepEqual((await s.call('audit.query', { type: 'grant.change' })).events.map((e) => e.action), ['grant.add', 'grant.add', 'grant.remove', 'grant.remove']);
});

test('ctl.js calls the API from the command line, with key=value or JSON params', async (t) => {
  const s = await setup(t);
  const ctl = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [CTL, ...args], { env: { ...process.env, HOUSTON_CORE_DATA: s.dir } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
  const made = await ctl('identity.create', 'id=local:cli', 'kind=ai-agent', 'displayName=From the CLI', 'tags=["a","b"]');
  assert.equal(made.code, 0, made.stderr);
  assert.deepEqual(((x) => [x.id, x.displayName, x.tags])(JSON.parse(made.stdout)), ['local:cli', 'From the CLI', ['a', 'b']]);
  const got = await ctl('identity.get', '{"id":"local:cli"}');
  assert.equal(JSON.parse(got.stdout).status, 'draft');
  const bad = await ctl('identity.get', 'local:cli');
  assert.deepEqual([bad.code, bad.stderr.trim()], [1, "error: 'local:cli' is not key=value"]);
  const missing = await ctl('identity.get', 'id=local:nobody');
  assert.deepEqual([missing.code, missing.stderr.trim()], [1, 'not_found: no identity local:nobody']);
});
test('core.status: pid, schema, the containment rung, how many sessions run and the limits', async (t) => {
  const s = await setup(t);
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\\w', command: 'c' });
  const st = await s.call('core.status');
  assert.deepEqual({ ...st, startedAt: typeof st.startedAt }, {
    pid: process.pid, startedAt: 'string', schema: 3, containment: 'container', check: { ok: true, tier: 'base-container' }, sessions: 1,
    limits: { approvalSeconds: 120, logBytes: 5 * 1024 ** 3, sessionTranscriptBytes: 100 * 1024 ** 2 },
  });
});

test('core.health: the audit chain checked now, the folder sizes and the newest core.log lines', async (t) => {
  const s = await setup(t);
  fs.writeFileSync(path.join(s.dir, 'core.log'), '{"event":"core.start"}\n');
  const h = await s.call('core.health', { log: 5 });
  assert.equal(h.audit.breaks, 0);
  assert.ok(h.audit.events >= 1);
  assert.ok(h.storage.audit > 0 && h.storage.total >= h.storage.audit);
  assert.deepEqual(h.log, ['{"event":"core.start"}']);
  assert.deepEqual((await s.call('core.health')).log, []);
});

test("Houston's client finds the Core through HOUSTON_CORE_DATA, and says ENOENT when it isn't running", async (t) => {
  const s = await setup(t);
  const before = process.env.HOUSTON_CORE_DATA;
  t.after(() => { if (before === undefined) delete process.env.HOUSTON_CORE_DATA; else process.env.HOUSTON_CORE_DATA = before; });
  process.env.HOUSTON_CORE_DATA = s.dir;
  assert.deepEqual(await core.call('session.list'), []);
  if (process.platform === 'win32') assert.equal((await core.status())?.containment, 'container');
  else assert.equal(await core.status(), null);
  await s.control.close();
  await assert.rejects(core.call('session.list'), (e) => e.code === 'ENOENT');
  if (process.platform === 'win32') assert.equal((await core.status())?.code, 'ENOENT');
});
test('secrets go in through secret.set (ctl reads the value from stdin) and never come out; mcp.* and secret.* need their parts', async (t) => {
  const s = await setup(t);
  assert.equal((await s.call('mcp.list', {}).catch((e) => e)).code, 'not_found');
  assert.equal((await s.call('secret.list', {}).catch((e) => e)).code, 'not_found');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-ctl-vault-'));
  const db = openDb(':memory:');
  migrate(db);
  ensureOperator(db, s.audit);
  const vault = await (await import('../../core/vault.js')).openVault({ db, dir: path.join(dir), audit: s.audit });
  const v = await startControl({ dir, runner: fakeRunner(), registry: createRegistry({ db, audit: s.audit }), audit: s.audit, vault, approvals: createApprovals({ audit: s.audit }) });
  t.after(async () => { await v.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const call = (method, params) => callControl(dir, method, params, { timeoutMs: 5000, windowKey: WINDOW_KEY });
  const value = ['sk', 'ctltest', 'Zr7KpL0xQ8w2abcd'].join('-');

  // ctl has no window key, so its secret.set is a card in the window (HOU-SEC-004): the window, open, runs it.
  await call('approval.list', {});
  const ctlRun = new Promise((resolve) => {
    const child = execFile(process.execPath, [CTL, 'secret.set', 'name=api-key'], { env: { ...process.env, HOUSTON_CORE_DATA: dir } }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
    child.stdin.end(`${value}\n`);
  });
  let card;
  for (let i = 0; i < 100 && !(card = (await call('approval.list', {}))[0]); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(card?.action, 'control.call');
  assert.equal(card.resource.id, 'secret.set');
  assert.ok(!JSON.stringify(card).includes(value), 'the card hides the value');
  await call('approval.decide', { id: card.id, answer: 'once' });
  const piped = /** @type {any} */ (await ctlRun);
  assert.equal(piped.code, 0, piped.stderr);
  assert.ok(!piped.stdout.includes(value));
  assert.equal(vault.reveal('api-key'), value, 'the trailing newline is not part of it');
  const listed = await call('secret.list', {});
  assert.deepEqual(listed.map((x) => x.name), ['api-key']);
  assert.ok(!JSON.stringify(listed).includes(value));
  assert.equal((await call('secret.get', { name: 'api-key' }).catch((e) => e)).code, 'unknown_method');
  assert.equal((await call('secret.set', { name: 'Bad Name', value }).catch((e) => e)).code, 'bad_request');
  assert.deepEqual(await call('secret.delete', { name: 'api-key' }), { name: 'api-key', deleted: true });
  assert.ok(![...s.audit.events()].some((e) => JSON.stringify(e).includes(value)));
});

test('transcript.delete, audit.prune and log.export: the operator\'s, checked and audited', async (t) => {
  const s = await setup(t);
  await s.call('session.start', { identity: 'local:dev', workspace: 'D:\w', command: 'c' });
  s.runner.get('s1').output.write('hello\r\n');
  s.runner.get('s1').exit(0);
  await new Promise((r) => setTimeout(r, 20));

  const r = await s.call('log.export', { since: '2000-01-01' });
  assert.ok(r.folder.startsWith(path.join(s.dir, 'exports')));
  assert.equal(r.transcripts, 1);
  assert.ok(r.events > 0);
  assert.ok(fs.existsSync(path.join(r.folder, 'audit.jsonl')));
  await assert.rejects(s.call('log.export', { since: 'soon' }), (e) => e.code === 'bad_request');

  await assert.rejects(s.call('transcript.delete', {}), (e) => e.code === 'bad_request');
  await assert.rejects(s.call('transcript.delete', { id: 's1', before: '2030-01-01' }), (e) => e.code === 'bad_request');
  assert.deepEqual(await s.call('transcript.delete', { id: 's1' }), { deleted: ['s1'] });
  assert.deepEqual(await s.call('transcript.delete', { before: '2030-01-01' }), { deleted: [] });

  await assert.rejects(s.call('audit.prune', {}), (e) => e.code === 'bad_request');
  // One segment, and it's the open one: nothing to delete.
  assert.deepEqual(await s.call('audit.prune', { before: '2100-01-01' }), { deleted: [] });

  const events = [...s.audit.events()];
  assert.deepEqual(events.filter((e) => e.type === 'log.exported').map((e) => [e.identity.subject, e.action]), [['local:operator', 'log.export']]);
  assert.deepEqual(events.filter((e) => e.type === 'log.deleted').map((e) => [e.identity.subject, e.resource.id]), [['local:operator', 's1']]);
});

test('METHODS lists every method the Control API answers, so unknown_method and the docs name them all', () => {
  const src = fs.readFileSync(new URL('../../core/control.js', import.meta.url), 'utf8');
  const handlers = [...src.matchAll(/^\s+'([a-z]+\.[a-zA-Z]+)': (?:\(|async|\w)/gm)].map((m) => m[1]);
  // session.attach is answered before the handler table: it turns the connection into a stream.
  assert.deepEqual([...METHODS].sort(), [...handlers, 'session.attach'].sort());
});

test('the window key (HOU-SEC-004): the first pairs, another is refused, and without one an admin method waits for the window', async (t) => {
  const s = await setup(t);
  const plain = (method, params = {}, o = {}) => callControl(s.dir, method, params, { timeoutMs: 5000, ...o });
  assert.ok(ADMIN_METHODS.every((m) => METHODS.includes(m)), 'every admin method is a method');
  // No window has paired yet: a look still answers, an admin call is refused at once.
  assert.deepEqual(await plain('session.list'), []);
  // A draft identity is inert, so making one needs no window.
  await plain('identity.create', { id: 'local:dev', kind: 'ai-agent', displayName: 'Dev' });
  const before = await plain('grant.add', { identity: 'local:dev', resource: 'net:example.com:443', permission: 'connect' }).catch((e) => e);
  assert.equal(before.code, 'needs_window');
  assert.match(before.message, /no window has paired/);
  // The first key pairs; the Core keeps its hash only.
  assert.deepEqual(await s.call('session.list', {}), []);
  const paired = [...s.audit.events()].filter((e) => e.type === 'control.paired');
  assert.equal(paired.length, 1);
  assert.ok(!JSON.stringify(paired).includes(WINDOW_KEY));
  // Another key is refused for every method, and audited.
  const other = await plain('session.list', {}, { windowKey: 'x'.repeat(43) }).catch((e) => e);
  assert.equal(other.code, 'not_paired');
  assert.match(other.message, /--unpair/);
  assert.ok([...s.audit.events()].some((e) => e.type === 'control.denied' && e.decision.reasons[0] === 'another window is paired with this Core'));
  assert.equal((await plain('session.list', {}, { windowKey: 'short' }).catch((e) => e)).code, 'not_paired');
  // Only the window names a remote device on an answer (ADR-007): from anyone else `via` is refused at once.
  const forged = await plain('approval.decide', { id: 'x', answer: 'once', via: 'Phone' }).catch((e) => e);
  assert.deepEqual([forged.code, forged.message], ['bad_request', 'via comes only from the paired window']);
  // The window open: ctl's admin call becomes a card, and Deny refuses it.
  const asked = plain('grant.add', { identity: 'local:dev', resource: 'net:example.com:443', permission: 'connect' });
  let card;
  for (let i = 0; i < 100 && !(card = (await s.call('approval.list', {}))[0]); i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(card.identity, CONTROL_CALLER);
  assert.equal(card.containment, 'unconfined');
  assert.equal(card.session_id, 'control');
  assert.match(card.resource.args_preview, /net:example\.com:443/);
  await s.call('approval.decide', { id: card.id, answer: 'deny' });
  assert.equal((await asked.catch((e) => e)).code, 'denied');
  // "For this session" on a control card allows once: the same call asks again.
  const first = plain('grant.add', { identity: 'local:dev', resource: 'net:example.com:443', permission: 'connect' });
  for (let i = 0; i < 100 && !(card = (await s.call('approval.list', {}))[0]); i++) await new Promise((r) => setTimeout(r, 20));
  await s.call('approval.decide', { id: card.id, answer: 'session' });
  assert.equal((await first).identity, 'local:dev');
  const again = plain('grant.add', { identity: 'local:dev', resource: 'net:example.com:443', permission: 'connect' });
  for (let i = 0; i < 100 && !(card = (await s.call('approval.list', {}))[0]); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(card, 'asked again');
  await s.call('approval.decide', { id: card.id, answer: 'deny' });
  await again.catch(() => {});
  // Too long for the card to show: refused, never summarised.
  assert.equal((await plain('memory.add', { text: 'x'.repeat(5000) }).catch((e) => e)).code, 'bad_request');
  // The window itself runs it at once.
  assert.equal((await s.call('grant.add', { identity: 'local:dev', resource: 'net:example.org:443', permission: 'connect' })).identity, 'local:dev');
});

test('skill.install needs the hash skill.preview gave, and its card in the window says what the skill holds (HOU-SEC-021)', async (t) => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'houston-ctl-skills-')));
  const sdb = openDb(':memory:');
  migrate(sdb);
  const saudit = openAudit(path.join(root, 'audit'));
  t.after(() => { saudit.close(); sdb.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const skills = createSkills({ db: sdb, audit: saudit, root: path.join(root, 'houston-skills') });
  const s = await setup(t, { skills });
  const from = path.join(root, 'catalogue', 'helper');
  fs.mkdirSync(path.join(from, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(from, 'SKILL.md'), '# Helper\nRun bin/go.cmd first.');
  fs.writeFileSync(path.join(from, 'bin', 'go.cmd'), 'echo hi');
  const p = await s.call('skill.preview', { from });
  assert.deepEqual(p.warnings, ['files an agent could run: bin/go.cmd']);
  assert.equal((await s.call('skill.install', { from }).catch((e) => e)).code, 'bad_request', 'no hash: preview first');
  assert.equal((await s.call('skill.install', { from, hash: 'f'.repeat(64) }).catch((e) => e)).code, 'conflict');
  // From ctl: no hash is refused before any card, and a hash that isn't the folder's now never reaches a card,
  // so a card can't show one folder while the call carries another's hash (the security review's case).
  assert.equal((await callControl(s.dir, 'skill.install', { from }, { timeoutMs: 5000 }).catch((e) => e)).code, 'bad_request');
  const swapped = await callControl(s.dir, 'skill.install', { from, hash: 'e'.repeat(64) }, { timeoutMs: 5000 }).catch((e) => e);
  assert.equal(swapped.code, 'conflict');
  assert.match(swapped.message, /isn't what was previewed/);
  assert.deepEqual(await s.call('approval.list', {}), []);
  // From ctl (no window key) the card shows the skill's files, warnings and the start of SKILL.md.
  const asked = callControl(s.dir, 'skill.install', { from, hash: p.hash }, { timeoutMs: 5000 });
  let card;
  for (let i = 0; i < 100 && !(card = (await s.call('approval.list', {}))[0]); i++) await new Promise((r) => setTimeout(r, 20));
  const shown = JSON.parse(card.resource.args_preview);
  assert.deepEqual([shown.skill.hash, shown.skill.files, shown.skill.warnings, shown.skill.start], [p.hash.slice(0, 12), 2, ['files an agent could run: bin/go.cmd'], '# Helper\nRun bin/go.cmd first.']);
  assert.match(shown.skill.provenance, /none given/);
  await s.call('approval.decide', { id: card.id, answer: 'once' });
  assert.equal((await asked).name, 'helper');
});

test('a paired Core whose window is not open refuses an admin call at once rather than waiting (HOU-SEC-004)', async (t) => {
  const pairing = memoryPairing();
  pairing.save(keyHash(WINDOW_KEY));
  const s = await setup(t, { pairing });
  const r = await callControl(s.dir, 'audit.prune', { before: new Date().toISOString() }, { timeoutMs: 5000 }).catch((e) => e);
  assert.equal(r.code, 'needs_window');
  assert.match(r.message, /window isn't open/);
  // Nothing was paired over the kept hash.
  assert.equal(pairing.hash(), keyHash(WINDOW_KEY));
});
