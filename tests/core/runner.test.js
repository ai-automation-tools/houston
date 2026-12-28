import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { openAudit } from '../../core/audit.js';
import { migrate, openDb } from '../../core/db.js';
import { createApprovals } from '../../core/approvals.js';
import { RunnerError, SESSION_LIMITS, capRefusal, compileGrants, containerName, containmentCheck, createRunner, listBrokers, markInterrupted } from '../../core/runner.js';

const WIN = process.platform === 'win32';
// Workspaces can't sit in the user profile (launch.js refuses them), and the system temp folder
// is in it, so these tests work in a gitignored folder in the repo.
const SCRATCH = fileURLToPath(new URL('../../.test-tmp/', import.meta.url));
const g = (id, resource, permission, effect = 'allow', expires_at = null) => ({ id, resource, permission, effect, expires_at });

test('compileGrants: what a container can enforce, and nothing it cannot', () => {
  const c = compileGrants([
    g('w', 'file:D:/work/**', 'write'),
    g('r', 'file:C:/Program Files/nodejs/**', 'read'),
    g('f', 'file:D:/data/one.csv', 'read'),
    g('d', 'file:D:/work/secrets/**', 'read', 'deny'),
    g('a', 'file:D:/work/app/**', 'write', 'ask'),
    g('l', 'file:D:/listing/**', 'list'),
    g('mid', 'file:D:/work/*/build/**', 'write'),
    g('old', 'file:D:/old/**', 'read', 'allow', '2020-01-01T00:00:00Z'),
    g('n', 'net:api.openai.com:443', 'connect'),
    g('nask', 'net:example.com:443', 'connect', 'ask'),
    g('t', 'tool:github/*', 'call'),
  ], new Date('2026-06-01T00:00:00Z'));
  assert.deepEqual(c.readwrite, ['D:/work']);
  assert.deepEqual(c.readonly, ['C:/Program Files/nodejs', 'D:/data/one.csv']);
  assert.deepEqual(c.denied, ['D:/work/secrets']);
  assert.deepEqual(c.net.map((x) => x.id), ['n']);
  assert.deepEqual(c.skipped.map((s) => s.id), ['a', 'l', 'mid', 'old']);
  assert.throws(() => compileGrants([g('bad', 'file:D:/work/**/.env', 'read', 'deny')]), (e) => e instanceof RunnerError && /bad.*can't be enforced/.test(e.message));
  // An expired deny is dropped; one whose date doesn't parse keeps denying.
  assert.deepEqual(compileGrants([g('x', 'file:D:/a/**', 'read', 'deny', '2020-01-01T00:00:00Z')]).denied, []);
  assert.deepEqual(compileGrants([g('x', 'file:D:/a/**', 'read', 'deny', 'someday')]).denied, ['D:/a']);
});

/** A fake SDK: records each request and hands back a terminal the test drives. */
function fakeSdk({ fail } = {}) {
  const calls = [];
  return {
    calls,
    spawnWithPty: async (request, options) => {
      if (fail) throw typeof fail === 'string' ? new Error(fail) : fail;
      let settle;
      let waiting = false;
      const waited = new Promise((r) => { settle = r; });
      const streams = { input: new PassThrough(), output: new PassThrough() };
      // Like the real SDK: the streams are gone once wait() starts draining them.
      const take = (k) => { if (waiting) throw new Error(`${k} is unavailable because wait() began draining it`); return streams[k]; };
      const term = {
        get input() { return take('input'); }, get output() { return take('output'); }, streams, sizes: [], killed: 0, disposed: 0,
        resize: (s) => term.sizes.push(s), wait: () => { waiting = true; return waited; },
        kill: () => { term.killed++; settle({ exitCode: 1, timedOut: false }); },
        exit: (code) => settle({ exitCode: code, timedOut: false }),
        dispose: () => { term.disposed++; },
      };
      calls.push({ request, options, term });
      return term;
    },
  };
}

/** A Core-shaped setup in a scratch folder: database, audit log, operator, one agent. */
function setup(t, { status = 'active', containment = 'container', grants = [], backend = null, isFile, missing = /** @type {string[]} */ ([]), limits = undefined } = {}) {
  fs.mkdirSync(SCRATCH, { recursive: true });
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(SCRATCH, 'runner-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = openDb(':memory:');
  migrate(db);
  const audit = openAudit(path.join(root, 'audit'));
  t.after(() => audit.close());
  const at = '2026-01-01T00:00:00Z';
  db.prepare("INSERT INTO identities (id, kind, display_name, containment, created_at, status) VALUES ('local:me', 'operator', 'Me', 'unconfined', ?, 'active')").run(at);
  db.prepare("INSERT INTO identities (id, kind, display_name, owner, containment, created_at, status, backend) VALUES ('local:dev', 'ai-agent', 'Dev', 'local:me', ?, ?, ?, ?)").run(containment, at, status, backend);
  const ws = path.join(root, 'ws');
  fs.mkdirSync(ws);
  for (const [id, resource, permission, effect = 'allow'] of [['ws', `file:${ws}/**`, 'write'], ...grants]) {
    db.prepare("INSERT INTO grants (id, identity_id, resource, permission, effect, granted_at, granted_by) VALUES (?, 'local:dev', ?, ?, ?, ?, 'local:me')").run(id, resource.replaceAll('\\', '/'), permission, effect, at);
  }
  const sdk = fakeSdk();
  const runner = createRunner({
    db, audit, coreDir: path.join(root, 'core'), tempRoot: path.join(root, 'sessions'), agentsRoot: path.join(root, 'agents'), home: 'C:\\Users\\nobody-here', sdk, isFile,
    // A broad-access identity's terminal: the same fake, its request the host spawn's options.
    hostPty: (o) => sdk.spawnWithPty({ host: o }, undefined),
    where: { home: 'C:\\Users\\nobody-here', appData: 'C:\\Users\\nobody-here\\AppData\\Roaming', PATH: 'C:\\Program Files\\Git\\cmd' },
    // The fake programs aren't run: their check is given.
    limits,
    backendCheck: async (name) => ({ name, ok: !missing.length, program: 'x', version: '9.9.9', missing, checkedAt: at }),
  });
  const events = () => [...audit.events()].map((e) => e);
  return { root, db, audit, ws, sdk, runner, events };
}

test('start: a contained session on a PTY, recorded in the database and the audit log; stop closes it', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { grants: [['node', 'file:C:/Program Files/nodejs/**', 'read']] });
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe', size: { rows: 30, columns: 100 }, program: { pathDirs: ['C:\\Program Files\\nodejs'] } });

  const { request, options } = s.sdk.calls[0];
  assert.deepEqual(options, { size: { rows: 30, columns: 100 } });
  assert.equal(request.workingDirectory.toLowerCase(), s.ws.toLowerCase());
  assert.ok(request.filesystem.readwritePaths.some((p) => p.toLowerCase() === s.ws.toLowerCase()));
  assert.ok(request.filesystem.readonlyPaths.includes('C:\\Program Files\\nodejs'));
  assert.ok(request.filesystem.deniedPaths.includes('C:\\Users'));
  assert.deepEqual(request.network, { egress: { default: 'deny' } });
  // Named after the session, so a restarted Core can find it (AT-16).
  assert.match(request.containerName, /^[0-9a-f]{32}$/);
  assert.equal(request.containerName, containerName(session.id));
  const temp = request.environment.TEMP;
  assert.ok(fs.existsSync(temp));

  const row = s.db.prepare('SELECT * FROM sessions WHERE id = ?').get(session.id);
  assert.deepEqual([row.identity_id, row.attended, row.ended_at], ['local:dev', 1, null]);
  assert.equal(s.db.prepare("SELECT last_used_at FROM identities WHERE id = 'local:dev'").get().last_used_at, session.startedAt);
  const started = s.events().find((e) => e.type === 'session.start');
  assert.equal(started.decision.result, 'allow');
  assert.deepEqual(started.decision.policy_ids, ['ws']);
  assert.deepEqual(started.launch.network, { proxy: false });
  assert.equal(started.launch.container, request.containerName);
  assert.ok(started.launch.denied.includes('C:\\Users'));
  assert.deepEqual(s.runner.list().map((x) => x.id), [session.id]);
  // The session's streams are the terminal's, taken before wait() started.
  const { streams } = s.sdk.calls[0].term;
  const typed = new Promise((r) => streams.input.once('data', (d) => r(String(d))));
  session.input.write('dir');
  assert.equal(await typed, 'dir');
  const shown = new Promise((r) => session.output.once('data', (d) => r(String(d))));
  streams.output.write('prompt> ');
  assert.equal(await shown, 'prompt> ');
  session.resize({ rows: 40, columns: 132 });
  assert.deepEqual(s.sdk.calls[0].term.sizes, [{ rows: 40, columns: 132 }]);

  const end = await session.stop();
  assert.equal(end.reason, 'stopped');
  assert.equal(s.sdk.calls[0].term.killed, 1);
  assert.equal(s.sdk.calls[0].term.disposed, 1);
  assert.ok(!fs.existsSync(path.dirname(temp)));
  assert.equal(s.db.prepare('SELECT end_reason FROM sessions WHERE id = ?').get(session.id).end_reason, 'stopped');
  assert.deepEqual(s.events().map((e) => e.type), ['session.start', 'session.end']);
  assert.deepEqual(s.runner.list(), []);
});

test('a session that exits by itself is recorded with its exit code', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe /c exit 0' });
  s.sdk.calls[0].term.exit(0);
  assert.deepEqual(await session.done, { reason: 'exit 0', exitCode: 0 });
  assert.equal(s.events().at(-1).outcome.status, 'ok');
});

test('a learning run: denial capture in block mode, a proxy for refused hosts, draft grants as grant.proposed events, nothing granted', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd /c python -m pytest', attended: false, learn: true });
  const { request, term } = s.sdk.calls[0];
  const folder = path.dirname(request.environment.TEMP);
  assert.deepEqual(request.containment.config.captureDenials, { mode: 'block', outputPath: path.join(folder, 'denials.json') });
  assert.ok(request.network.runtimeConfig.networkProxy, 'a proxy even with no net grant');
  assert.equal(s.events().find((e) => e.type === 'session.start').launch.learn, true);

  // The proxy refuses a host no grant allows.
  const port = Number(/:(\d+)$/.exec(request.network.runtimeConfig.networkProxy)[1]);
  const answer = await new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write('CONNECT pypi.example.com:443 HTTP/1.1\r\nHost: pypi.example.com:443\r\n\r\n'));
    sock.once('data', (d) => { resolve(String(d)); sock.destroy(); });
  });
  assert.match(answer, /^HTTP\/1\.1 403/);

  // MXC 1.1.0 names the report itself, beside the path it was given, and on a PTY says where only in the terminal.
  // A report in the temp folder, which the agent can write, is not read.
  fs.writeFileSync(path.join(request.environment.TEMP, 'denials.2_ff.json'), JSON.stringify({ denials: [{ resource: 'D:\\forged\\a', resourceType: 'file', accessType: 'read' }] }));
  fs.writeFileSync(path.join(folder, 'denials.1_ab.verbose.json'), '{}');
  const at = path.join(folder, 'denials.1_ab.json');
  fs.writeFileSync(at, `\uFEFF${JSON.stringify({ denials: [
    { resource: 'C:\\Python312\\python.exe', resourceType: 'file', accessType: 'execute' },
    { resource: 'C:\\Users\\nobody-here\\.ssh\\config', resourceType: 'file', accessType: 'read' },
    { resource: 'Handles', resourceType: 'ui', accessType: 'unknown' },
  ] })}`);
  term.exit(1);
  const end = await session.done;
  assert.deepEqual(end.proposals, [
    { resource: 'file:C:/Python312/**', permission: 'read', effect: 'allow', evidence: ['C:/Python312/python.exe'] },
    { resource: 'net:pypi.example.com:443', permission: 'connect', effect: 'allow', evidence: ['pypi.example.com:443'] },
  ]);
  assert.deepEqual(end.ignored, { 'under a global deny or the users folder': 1, 'ui denials': 1 });
  assert.equal(end.truncated, false);
  assert.ok(!fs.existsSync(folder), 'the report goes with the session folder');
  const proposed = s.events().filter((e) => e.type === 'grant.proposed');
  assert.deepEqual(proposed.map((e) => [e.resource.id, e.session_id, e.decision.result]), [['file:C:/Python312/**', session.id, 'deny'], ['net:pypi.example.com:443', session.id, 'deny']]);
  assert.equal(s.events().at(-1).type, 'session.end');
  assert.deepEqual(s.db.prepare("SELECT id FROM grants WHERE identity_id = 'local:dev'").all().map((r) => r.id), ['ws']);
});

test('a learning run with no report, or one outside its folder, says so and proposes no file', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const a = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true });
  s.sdk.calls[0].term.outputMetadata = { captureDenialsError: { message: 'trace failed', etlPath: 'D:\\x.etl' } };
  s.sdk.calls[0].term.exit(0);
  assert.deepEqual(((e) => [e.proposals, e.captureError])(await a.done), [[], 'trace failed']);
  // Where the SDK does give the path (a run without a PTY), that is the one read, and it must be in the session's folder.
  const m = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true });
  const named = path.join(path.dirname(s.sdk.calls[1].request.environment.TEMP), 'report.json');
  fs.writeFileSync(named, JSON.stringify({ denials: [{ resource: 'D:\\data\\a.csv', resourceType: 'file', accessType: 'read' }] }));
  s.sdk.calls[1].term.outputMetadata = { captureDenials: { outputPath: named, deniedResourcesTruncated: true } };
  s.sdk.calls[1].term.exit(0);
  assert.deepEqual(((e) => [e.proposals.map((p) => p.resource), e.truncated])(await m.done), [['file:D:/data/**'], true]);
  s.sdk.calls.splice(1, 1);
  const b = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true });
  s.sdk.calls[1].term.outputMetadata = { captureDenials: { outputPath: path.join(s.ws, 'denials.json') } };
  s.sdk.calls[1].term.exit(0);
  assert.match((await b.done).captureError, /outside the session's folder/);
  const c = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true });
  s.sdk.calls[2].term.exit(0);
  assert.equal((await c.done).captureError, 'the container wrote no denial report');
  // A plain session's end carries none of it.
  const d = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x' });
  s.sdk.calls[3].term.exit(0);
  assert.deepEqual(await d.done, { reason: 'exit 0', exitCode: 0 });
});

test('a learning run whose drafting throws still ends its session', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true });
  const folder = path.dirname(s.sdk.calls[0].request.environment.TEMP);
  fs.writeFileSync(path.join(folder, 'denials.json'), JSON.stringify({ denials: [{ resource: 'D:\\data\\a.csv', resourceType: 'file', accessType: 'read' }] }));
  s.sdk.calls[0].term.outputMetadata = { captureDenials: { outputPath: path.join(folder, 'denials.json') } };
  const append = s.audit.append.bind(s.audit);
  s.audit.append = (e) => { if (e.type === 'grant.proposed') throw new Error('disk full'); return append(e); };
  s.sdk.calls[0].term.exit(0);
  const end = await session.done;
  assert.deepEqual([end.reason, end.proposals, end.captureError], ['exit 0', [], 'drafting the grants failed: disk full']);
  assert.ok(s.db.prepare('SELECT ended_at FROM sessions WHERE id = ?').get(session.id).ended_at, 'the session row is ended');
  assert.equal(s.events().at(-1).type, 'session.end');
  assert.ok(!fs.existsSync(folder), 'cleanup ran');
});

test('a learning run of a broad-access identity is refused: it has no container to watch', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { containment: 'unconfined' });
  await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'x', learn: true }), (e) => e instanceof RunnerError && /broad-access/.test(e.message));
  assert.equal(s.sdk.calls.length, 0);
});

test('start refuses, and writes a session.start deny, for each thing that would make the launch unsafe', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const cases = [
    [{ status: 'suspended' }, {}, /identity is suspended/],
    [{ containment: 'restricted-token' }, {}, /restricted-token rung is not built/],
    [{}, { identity: 'local:ghost' }, /unknown identity/],
    [{}, { workspace: 'D:\\not-granted' }, /no write grant on the workspace/],
    [{ grants: [['env', 'file:D:/x/**/.env', 'read', 'deny']] }, {}, /can't be enforced by the container/],
    [{ grants: [['ssh', 'file:C:/Users/nobody-here/.ssh/**', 'read']] }, {}, /overlaps a global deny/],
    [{ grants: [['no-cmd', 'command:cmd.exe*', 'run', 'deny']] }, {}, /a command grant denies cmd\.exe/],
    [{ grants: [['pwsh', 'command:pwsh*', 'run']] }, {}, /no command grant allows cmd\.exe/],
  ];
  for (const [shape, change, want] of cases) {
    const s = setup(t, shape);
    await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe', ...change }), (e) => e instanceof RunnerError && want.test(e.message), String(want));
    const [ev] = s.events();
    assert.deepEqual([ev.type, ev.decision.result], ['session.start', 'deny'], String(want));
    assert.match(ev.decision.reasons[0], want);
    assert.equal(s.sdk.calls.length, 0);
    assert.equal(s.db.prepare('SELECT count(*) AS n FROM sessions').get().n, 0);
    assert.ok(!fs.existsSync(path.join(s.root, 'sessions')) || fs.readdirSync(path.join(s.root, 'sessions')).length === 0, 'temp left behind');
  }
  await assert.rejects(setup(t).runner.start({ identity: '', workspace: 'D:\\w', command: 'x' }), /identity is an id/);
  // Only an agent or a service account starts a session of its own (HOU-AIMCP-011).
  const k = setup(t);
  k.db.prepare("INSERT INTO identities (id, kind, display_name, owner, containment, created_at, status) VALUES ('local:mcp/x', 'mcp-server', 'X', 'local:me', 'container', 'x', 'active')").run();
  k.db.prepare("INSERT INTO identities (id, kind, display_name, owner, parent, containment, created_at, status) VALUES ('local:dev/sub-9', 'sub-agent', 'Sub', 'local:dev', 'local:dev', 'container', 'x', 'active')").run();
  for (const [id, want] of [['local:mcp/x', /MCP server's identity runs only as that server/], ['local:me', /the operator is you/], ['local:dev/sub-9', /sub-agent starts only under its parent/]]) {
    await assert.rejects(k.runner.start({ identity: id, workspace: k.ws, command: 'cmd.exe' }), (e) => e instanceof RunnerError && want.test(e.message), String(want));
  }
  assert.deepEqual(k.events().map((e) => e.decision.result), ['deny', 'deny', 'deny']);
  assert.equal(k.sdk.calls.length, 0);
});

test('command grants: an identity with none starts any command; with an allow, a matching command starts', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  for (const grants of [[], [['cmd', 'command:cmd.exe*', 'run']], [['all', 'command:*', 'run'], ['git', 'command:git push*', 'run', 'deny']]]) {
    const s = setup(t, { grants });
    const started = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe /d', attended: true });
    assert.ok(started.id, JSON.stringify(grants));
    await started.stop();
  }
});

test('a backend identity runs its manifest: command, its own home, the program, and the hosts it lacks', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const claude = 'C:\\Users\\nobody-here\\.local\\bin\\claude.exe';
  const isFile = (p) => [claude, 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'].includes(p);
  const s = setup(t, { backend: 'claude-code', isFile, grants: [['anthropic', 'net:api.anthropic.com:443', 'connect']] });
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, program: { env: { CLAUDE_CONFIG_DIR: 'C:\\elsewhere', EXTRA: '1' } } });
  const { request } = s.sdk.calls[0];
  const home = path.join(s.root, 'agents', 'dev', 'claude-code');
  assert.equal(request.command, `${claude} --strict-mcp-config`);
  assert.ok(fs.existsSync(home));
  assert.ok(request.filesystem.readwritePaths.some((p) => p.toLowerCase() === home.toLowerCase()));
  assert.ok(request.filesystem.readonlyPaths.includes(claude));
  // The manifest's variables win over the caller's.
  assert.equal(request.environment.CLAUDE_CONFIG_DIR.toLowerCase(), home.toLowerCase());
  assert.equal(request.environment.EXTRA, '1');
  assert.match(request.environment.PATH, /\\\.local\\bin;C:\\Program Files\\Git\\cmd$/);
  const { launch } = s.events()[0];
  assert.deepEqual([launch.backend.name, launch.backend.missingHosts, launch.backend.version], ['claude-code', ['platform.claude.com:443'], '9.9.9']);
  await session.stop();
  // The home outlives the session: it holds the identity's sign-in.
  assert.ok(fs.existsSync(home));
});

test('a Codex session gets a profile file of its own in its home, chosen with -p, and it goes when the session ends', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const codex = 'C:\\Program Files\\Git\\cmd\\codex.exe'; // on the runner's PATH
  const s = setup(t, { backend: 'codex', isFile: (p) => p === codex });
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws });
  const home = path.join(s.root, 'agents', 'dev', 'codex');
  const file = path.join(home, `houston-${session.id}.config.toml`);
  assert.equal(s.sdk.calls[0].request.command, `"${codex}" --sandbox danger-full-access -p houston-${session.id}`);
  assert.equal(fs.readFileSync(file, 'utf8'), 'check_for_update_on_startup = false\n\n[analytics]\nenabled = false\n', 'no gateway here, so no server');
  await session.stop();
  assert.ok(!fs.existsSync(file), 'removed with the session');
  assert.ok(fs.existsSync(home), 'the home stays: it holds the sign-in');
});

test('a backend identity refuses a command, a missing program, and a runner with no agents folder', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { backend: 'codex', isFile: () => false });
  await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' }), /manifest sets the command/);
  await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws }), /Codex is not installed/);
  const bare = createRunner({ db: s.db, audit: s.audit, coreDir: path.join(s.root, 'core'), tempRoot: path.join(s.root, 'sessions'), home: 'C:\\Users\\nobody-here', sdk: fakeSdk() });
  await assert.rejects(bare.start({ identity: 'local:dev', workspace: s.ws }), /no agents folder/);
  assert.deepEqual(s.events().map((e) => e.decision.result), ['deny', 'deny', 'deny']);
  // An identity with no backend still names its command.
  await assert.rejects(setup(t).runner.start({ identity: 'local:dev', workspace: s.ws }), /a command is required/);
});

test('an ask grant gets a proxy; its CONNECT waits in the approval inbox, and the operator\'s deny refuses it', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { grants: [['maybe', 'net:example.com:443', 'connect', 'ask']] });
  const approvals = createApprovals({ audit: s.audit });
  const sdk = fakeSdk();
  const runner = createRunner({ db: s.db, audit: s.audit, coreDir: path.join(s.root, 'core'), tempRoot: path.join(s.root, 'sessions'), home: 'C:\\Users\\nobody-here', sdk, approvals });
  const session = await runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' });
  const { launch } = s.events().find((e) => e.type === 'session.start');
  assert.deepEqual(launch.network, { proxy: true, hosts: [], ask: ['example.com:443'] });
  const port = Number(/:(\d+)$/.exec(sdk.calls[0].request.network.runtimeConfig.networkProxy)[1]);
  const status = new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n'));
    c.once('data', (d) => { resolve(Number(String(d).slice(9, 12))); c.destroy(); });
  });
  for (let i = 0; i < 50 && !approvals.list().length; i++) await new Promise((r) => setTimeout(r, 20));
  const [card] = approvals.list();
  assert.deepEqual([card.identity, card.session_id, card.action, card.resource.id], ['local:dev', session.id, 'net.connect', 'example.com:443']);
  assert.equal(card.workspace.toLowerCase(), s.ws.toLowerCase());
  approvals.decide(card.id, 'deny');
  assert.equal(await status, 403);
  const ev = s.events().find((e) => e.type === 'egress.connect');
  assert.deepEqual([ev.decision.result, ev.decision.reasons[0]], ['deny', 'denied by the operator']);
  // A card left waiting when the session ends is denied with it.
  void approvals.ask({ identity: 'local:dev', session_id: session.id, workspace: s.ws, action: 'net.connect', resource: { type: 'Host', id: 'x:443' }, policy_version: 'v' });
  await session.stop();
  assert.deepEqual(approvals.list(), []);
});

test('a container that fails to start ends the session and cleans up', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const runner = createRunner({ db: s.db, audit: s.audit, coreDir: path.join(s.root, 'core'), tempRoot: path.join(s.root, 'sessions'), home: 'C:\\Users\\nobody-here', sdk: fakeSdk({ fail: 'backend_unavailable' }) });
  await assert.rejects(runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' }), /did not start: backend_unavailable/);
  assert.match(s.db.prepare('SELECT end_reason FROM sessions').get().end_reason, /failed to start/);
  assert.deepEqual(s.events().map((e) => e.type), ['session.start', 'session.end']);
  assert.deepEqual(fs.readdirSync(path.join(s.root, 'sessions')), []);
});

test('a container Windows refuses by policy names each refused grant, in the error and on session.end', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const { MxcError } = await import('@microsoft/mxc-sdk/v1');
  const detail = { failureClass: 2, failureReason: 2, requiredAction: 2, resourceKind: 1, valueKind: 1, flags: 3, requestedValue: '2', requiredValue: '1', resource: 'D:\\work\\secrets' };
  const refusal = new MxcError({ code: 'backend_error', message: 'the process container could not be created', nativeCode: '0x800704EC',
    details: { policyFailures: { formatVersion: 1, results: [{ version: 1, minimumReaderVersion: 1, outcome: 1, details: [detail] }] } } });
  const runner = createRunner({ db: s.db, audit: s.audit, coreDir: path.join(s.root, 'core'), tempRoot: path.join(s.root, 'sessions'), home: 'C:\\Users\\nobody-here', sdk: fakeSdk({ fail: refusal }) });
  const named = 'filesystem D:\\work\\secrets: access above the managed ceiling (asked read-write, allowed read-only), Windows suggests: restrict its file access';
  await assert.rejects(runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' }), (e) => e.message.endsWith(`(0x800704EC); Windows refused: ${named}`));
  assert.deepEqual(s.events().map((e) => e.type), ['session.start', 'session.end']);
  assert.deepEqual(s.events().at(-1).refused, [named]);
  assert.match(s.db.prepare('SELECT end_reason FROM sessions').get().end_reason, /Windows refused: filesystem D:\\work\\secrets/);
  assert.equal(runner.list().length, 0);
});

test('a net grant starts the egress proxy on the frozen grants, and its decisions are audited', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { grants: [['openai', 'net:api.openai.com:443', 'connect']] });
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' });
  t.after(() => session.stop());
  const { request } = s.sdk.calls[0];
  const port = Number(/:(\d+)$/.exec(request.network.runtimeConfig.networkProxy)[1]);
  assert.equal(request.environment.NODE_USE_ENV_PROXY, '1');
  assert.deepEqual(s.events()[0].launch.network, { proxy: true, hosts: ['api.openai.com:443'] });

  // A grant added after the start does not reach this session.
  s.db.prepare("INSERT INTO grants (id, identity_id, resource, permission, effect, granted_at, granted_by) VALUES ('late', 'local:dev', 'net:example.com:443', 'connect', 'allow', '2026-01-01T00:00:00Z', 'local:me')").run();
  const status = await new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write('CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n'));
    c.once('data', (d) => { resolve(Number(String(d).slice(9, 12))); c.destroy(); });
  });
  assert.equal(status, 403);
  const ev = s.events().find((e) => e.type === 'egress.connect');
  assert.deepEqual([ev.decision.result, ev.resource.id, ev.session_id, ev.decision.reasons[0]], ['deny', 'example.com:443', session.id, 'not on the allow-list']);
  assert.equal(ev.decision.policy_version, s.events()[0].decision.policy_version);

  await session.stop();
  await assert.rejects(new Promise((resolve, reject) => net.connect(port, '127.0.0.1', resolve).on('error', reject)), /ECONNREFUSED/);
});

test('stopAll stops every live session', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'a' });
  await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'b' });
  const ends = await s.runner.stopAll();
  assert.deepEqual(ends.map((e) => e.reason), ['stopped', 'stopped']);
  assert.ok(s.sdk.calls.every((c) => c.term.killed === 1));
  assert.deepEqual(s.runner.list(), []);
});

test('stopAll ends the container of a session whose terminal hangs (HOU-SEC-005)', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const killed = [];
  const runner = createRunner({
    db: s.db, audit: s.audit, coreDir: path.join(s.root, 'core'), tempRoot: path.join(s.root, 'sessions'), agentsRoot: path.join(s.root, 'agents'), home: 'C:\\Users\\nobody-here',
    sdk: s.sdk, stopDeadlineMs: 50, kill: (pid) => killed.push(pid),
    brokers: () => [{ pid: 7, containerId: containerName(hung.id) }, { pid: 8, containerId: 'someoneelses' }],
  });
  const hung = await runner.start({ identity: 'local:dev', workspace: s.ws, command: 'a' });
  // This terminal ignores kill: its wait() hangs until the test lets it go.
  const term = s.sdk.calls.at(-1).term;
  const release = term.kill;
  term.kill = () => {};
  const ends = await runner.stopAll();
  assert.match(ends[0].reason, /did not end in time; ended its container/);
  assert.deepEqual(killed, [7], 'only its own broker');
  release();
  await hung.done;
});

/** A database with sessions in it, and an audit log. @param {import('node:test').TestContext} t @param {[string, string | null][]} sessions [id, end_reason] */
function deadCore(t, sessions) {
  const db = openDb(':memory:');
  migrate(db);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-int-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const audit = openAudit(dir);
  t.after(() => audit.close());
  db.exec("INSERT INTO identities (id, kind, display_name, containment, created_at) VALUES ('local:me', 'operator', 'Me', 'unconfined', 'x')");
  const add = db.prepare("INSERT INTO sessions (id, identity_id, workspace, containment, attended, policy_version, started_at, ended_at, end_reason) VALUES (?, 'local:me', 'D:/w', 'container', 1, 'v', 'x', ?, ?)");
  for (const [id, reason] of sessions) add.run(id, reason && 'y', reason);
  const ends = () => [...audit.events()].map((e) => [e.session_id, e.outcome.error_code, e.decision.reasons[0]]);
  return { db, audit, ends };
}

test('markInterrupted ends a dead Core\'s containers and closes its sessions (AT-16)', (t) => {
  const [running, gone, stuck, done] = Array.from({ length: 4 }, () => crypto.randomUUID());
  const s = deadCore(t, [[running, null], [gone, null], [stuck, null], [done, 'exit 0']]);
  const killed = [];
  const brokers = () => [
    { pid: 11, containerId: containerName(running) },
    { pid: 12, containerId: containerName(stuck) },
    { pid: 13, containerId: containerName(done) },   // a finished session's name: not touched
    { pid: 14, containerId: 'someone-elses' },
    { pid: 15, containerId: null },
  ];
  const kill = (pid) => {
    if (pid === 12) throw Object.assign(new Error('Access is denied'), { code: 'EPERM' });
    killed.push(pid);
  };
  assert.deepEqual(markInterrupted(s.db, s.audit, { brokers, kill }).sort(), [running, gone, stuck].sort());
  assert.deepEqual(killed, [11]);
  const reason = (id) => s.db.prepare('SELECT end_reason FROM sessions WHERE id = ?').get(id).end_reason;
  assert.deepEqual([running, gone, stuck, done].map(reason), ['interrupted', 'interrupted', 'interrupted', 'exit 0']);
  const ends = new Map(s.ends().map(([id, code, why]) => [id, [code, why]]));
  assert.deepEqual(ends.get(running), ['interrupted', 'ended its container']);
  assert.deepEqual(ends.get(gone), ['interrupted', 'no container was running']);
  assert.deepEqual(ends.get(stuck), ['interrupted', 'could not end its container (pid 12: Access is denied)']);
  assert.equal(ends.has(done), false);
  // Already closed: nothing to do, and the process list isn't read.
  assert.deepEqual(markInterrupted(s.db, s.audit, { brokers: () => assert.fail('listed') }), []);
});

test('markInterrupted still closes the sessions when the process list can\'t be read, and says so', (t) => {
  const id = crypto.randomUUID();
  const s = deadCore(t, [[id, null]]);
  assert.deepEqual(markInterrupted(s.db, s.audit, { brokers: () => { throw new Error('no CIM'); } }), [id]);
  assert.deepEqual(s.ends(), [[id, 'interrupted', 'could not check for its container: no CIM']]);
});

test('markInterrupted: a broker that exited between the listing and the kill counts as ended', (t) => {
  const id = crypto.randomUUID();
  const s = deadCore(t, [[id, null]]);
  const kill = () => { throw Object.assign(new Error('gone'), { code: 'ESRCH' }); };
  markInterrupted(s.db, s.audit, { brokers: () => [{ pid: 9, containerId: containerName(id) }], kill });
  assert.deepEqual(s.ends(), [[id, 'interrupted', 'ended its container']]);
});

test('listBrokers reads the real process list', { skip: !WIN && 'the Core is Windows only' }, () => {
  const all = listBrokers();
  assert.ok(Array.isArray(all));
  for (const b of all) assert.ok(Number.isInteger(b.pid));
});

test('a sub-agent runs under a running parent: its toolchain, no later end, at most two deep, and stopped with it', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t);
  const at = '2026-01-01T00:00:00Z';
  for (const [id, parent] of [['local:dev/sub-1', 'local:dev'], ['local:dev/sub-1/sub-1', 'local:dev/sub-1'], ['local:dev/sub-1/sub-1/sub-1', 'local:dev/sub-1/sub-1']]) {
    s.db.prepare("INSERT INTO identities (id, kind, display_name, owner, parent, containment, created_at, status) VALUES (?, 'sub-agent', 'Sub', 'local:dev', ?, 'container', ?, 'active')").run(id, parent, at);
    s.db.prepare("INSERT INTO grants (id, identity_id, resource, permission, effect, granted_at, granted_by) VALUES (?, ?, ?, 'write', 'allow', ?, 'local:dev')").run(`w-${id}`, id, `file:${s.ws.replaceAll('\\', '/')}/**`, at);
  }
  const parent = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe', timeoutMs: 60_000, program: { pathDirs: ['C:\\Program Files\\nodejs'] } });
  const child = await s.runner.start({ identity: 'local:dev/sub-1', workspace: s.ws, command: 'cmd.exe', parentSession: parent.id });
  assert.deepEqual([child.parent, child.depth], [parent.id, 1]);
  assert.ok(child.endsAt <= parent.endsAt + 5, 'ends no later than its parent');
  assert.match(s.sdk.calls[1].request.environment.PATH ?? s.sdk.calls[1].request.environment.Path, /nodejs/i, 'the parent\'s toolchain');
  assert.equal(/** @type {any} */ (s.db.prepare('SELECT parent_session_id FROM sessions WHERE id = ?').get(child.id)).parent_session_id, parent.id);
  assert.equal(s.events().find((e) => e.type === 'session.start' && e.session_id === child.id).parent_session_id, parent.id);
  const grandchild = await s.runner.start({ identity: 'local:dev/sub-1/sub-1', workspace: s.ws, command: 'cmd.exe', parentSession: child.id });
  assert.equal(grandchild.depth, 2);
  await assert.rejects(s.runner.start({ identity: 'local:dev/sub-1/sub-1/sub-1', workspace: s.ws, command: 'cmd.exe', parentSession: grandchild.id }), /nest at most 2 deep/);
  await assert.rejects(s.runner.start({ identity: 'local:dev/sub-1', workspace: s.ws, command: 'cmd.exe', parentSession: 'nope' }), /parent session is not running/);
  assert.deepEqual(s.runner.list().map((x) => x.parent), [null, parent.id, child.id]);
  await parent.stop();
  await Promise.all([child.done, grandchild.done]);
  assert.deepEqual(s.runner.list(), [], 'its children and theirs ended with it');
});

test('a broad-access (unconfined) identity runs on the host, not in a container, and says so in the session, its events and the list', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { containment: 'unconfined' });
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe /c dir', program: { pathDirs: ['C:\\Tools'] } });
  const { host } = s.sdk.calls[0].request;
  assert.equal(host.command, 'cmd.exe /c dir');
  assert.equal(host.cwd.toLowerCase(), s.ws.toLowerCase());
  assert.equal(host.env.PATH, 'C:\\Tools;C:\\Program Files\\Git\\cmd', 'its program folders, then the operator\'s PATH');
  assert.match(host.env.TEMP, /sessions/);
  assert.equal(s.db.prepare('SELECT containment FROM sessions WHERE id = ?').get(session.id).containment, 'unconfined');
  const [start] = s.events();
  assert.deepEqual([start.identity.containment, start.launch.containment, start.launch.container], ['unconfined', 'unconfined', undefined]);
  assert.match(start.launch.note, /grants do not bind it/);
  assert.equal(s.runner.list()[0].containment, 'unconfined');
  s.sdk.calls[0].term.exit(0);
  assert.deepEqual(await session.done, { reason: 'exit 0', exitCode: 0 });
  assert.equal(s.events().at(-1).identity.containment, 'unconfined');
});

test('containmentCheck: the SDK probe\'s tier, or why there is none (HOU-DOCS-007)', { skip: !WIN && 'the Core is Windows only' }, async () => {
  assert.deepEqual(await containmentCheck(async () => ({ probe: () => ({ tier: 'base-container' }) })), { ok: true, tier: 'base-container' });
  assert.deepEqual(await containmentCheck(async () => ({ probe: () => ({ error: 'no PSEC' }) })), { ok: false, error: 'no PSEC' });
  assert.deepEqual(await containmentCheck(async () => ({ probe: () => { throw new Error('boom'); } })), { ok: false, error: 'boom' });
});

test('an unattended run refuses early when its CLI no longer lists a flag it relies on; an attended one still starts (HOU-AIMCP-003)', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const claude = 'C:\\Users\\nobody-here\\.local\\bin\\claude.exe';
  const isFile = (/** @type {string} */ p) => [claude, 'C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'].includes(p);
  const s = setup(t, { backend: 'claude-code', isFile, missing: ['--dangerously-skip-permissions'] });
  await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws, prompt: 'tidy the repo', attended: false }), /backend contract failed: Claude Code 9\.9\.9 no longer lists --dangerously-skip-permissions/);
  assert.equal(s.sdk.calls.length, 0, 'nothing started');
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws });
  await session.stop();
});

test('session caps: refusals name the limit, and the defaults are 8 at once and 4 sub-agents a session (HOU-SEC-017)', () => {
  assert.deepEqual({ ...SESSION_LIMITS }, { sessions: 8, children: 4, childrenPerHour: 20 });
  const at = (/** @type {object} */ n) => capRefusal({ running: 0, children: 0, childrenLastHour: 0, child: true, ...n }, SESSION_LIMITS);
  assert.equal(at({}), null);
  assert.match(at({ running: 8 }) ?? '', /at most 8 sessions run at once/);
  assert.match(at({ running: 5, children: 4 }) ?? '', /at most 4 sub-agents at once/);
  assert.equal(at({ running: 5, children: 4, child: false }), null, 'a top-level start has no parent to count');
  assert.match(at({ childrenLastHour: 20 }) ?? '', /20 sub-agents an hour/);
});

test('the runner holds the caps, parallel starts included, and audits each refusal (HOU-SEC-017)', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { limits: { sessions: 3, children: 1, childrenPerHour: 2 } });
  s.db.prepare("INSERT INTO identities (id, kind, display_name, owner, parent, containment, created_at, status) VALUES ('local:dev/sub-1', 'sub-agent', 'Sub', 'local:dev', 'local:dev', 'container', '2026-01-01T00:00:00Z', 'active')").run();
  s.db.prepare("INSERT INTO grants (id, identity_id, resource, permission, effect, granted_at, granted_by) VALUES ('w-sub', 'local:dev/sub-1', ?, 'write', 'allow', '2026-01-01T00:00:00Z', 'local:dev')").run(`file:${s.ws.replaceAll('\\', '/')}/**`);
  const parent = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe', timeoutMs: 60_000 });
  const sub = () => s.runner.start({ identity: 'local:dev/sub-1', workspace: s.ws, command: 'cmd.exe', parentSession: parent.id });
  const one = await sub();
  await assert.rejects(sub(), /at most 1 sub-agents at once/);
  await one.stop();
  await (await sub()).stop();
  await assert.rejects(sub(), /at most 2 sub-agents an hour/);
  const tops = await Promise.allSettled([1, 2, 3].map(() => s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' })));
  assert.deepEqual(tops.map((r) => r.status).sort(), ['fulfilled', 'fulfilled', 'rejected'], 'three at once with the parent running: two fit');
  assert.match(String(/** @type {PromiseRejectedResult} */ (tops.find((r) => r.status === 'rejected')).reason), /at most 3 sessions run at once/);
  assert.equal(s.runner.limits.sessions, 3);
  const denied = s.events().filter((e) => e.type === 'session.start' && e.decision.result === 'deny').map((e) => e.decision.reasons[0]);
  assert.equal(denied.length, 3);
  for (const x of s.runner.list()) await s.runner.get(x.id)?.stop();
});

test('a workspace\'s .houston/policy.json narrows the session: its deny wins over a grant, its hash is in session.start, and a file that widens refuses the start (HOU-PRODUCT-007)', { skip: !WIN && 'the Core is Windows only' }, async (t) => {
  const s = setup(t, { grants: [['npm', 'net:registry.npmjs.org:443', 'connect'], ['ex', 'net:example.com:443', 'connect']] });
  fs.mkdirSync(path.join(s.ws, '.houston'));
  fs.writeFileSync(path.join(s.ws, '.houston', 'policy.json'), JSON.stringify({ deny: ['net:example.com:443'] }));
  const session = await s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' });
  t.after(() => session.stop());
  const start = s.events()[0];
  assert.match(start.launch.repoPolicy.sha256, /^[0-9a-f]{64}$/);
  assert.equal(start.launch.repoPolicy.denies, 1);
  const port = Number(/:(\d+)$/.exec(s.sdk.calls[0].request.network.runtimeConfig.networkProxy)[1]);
  const connect = (/** @type {string} */ host) => new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => c.write(`CONNECT ${host} HTTP/1.1\r\nHost: ${host}\r\n\r\n`));
    c.once('data', (d) => { resolve(Number(String(d).slice(9, 12))); c.destroy(); });
  });
  assert.equal(await connect('example.com:443'), 403, 'the repo denies a host the profile grants');
  const ev = s.events().find((e) => e.type === 'egress.connect' && e.resource.id === 'example.com:443');
  assert.deepEqual([ev.decision.result, ev.decision.policy_ids ?? ev.decision.determining_policies], ['deny', ['repo-policy:1:connect']]);
  await session.stop();

  fs.writeFileSync(path.join(s.ws, '.houston', 'policy.json'), JSON.stringify({ allow: ['net:pastebin.com:443'] }));
  await assert.rejects(s.runner.start({ identity: 'local:dev', workspace: s.ws, command: 'cmd.exe' }), /policy\.json only narrows/);
  assert.match(s.events().at(-1).decision.reasons[0], /only narrows/);
});

test('processInfo reads a running process\'s name and parent, and null for one that isn\'t running', { skip: !WIN && 'the Core is Windows only' }, async () => {
  const { processInfo } = await import('../../core/runner.js');
  const me = processInfo(process.pid);
  assert.equal(me.ppid, process.ppid);
  assert.match(me.name, /\.exe$/i);
  assert.equal(processInfo(2 ** 31 - 1), null);
});
