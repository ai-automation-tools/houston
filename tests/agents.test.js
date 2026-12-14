import test from 'node:test';
import assert from 'node:assert/strict';
import { SHELL_COMMAND, agentRows, lifecycleText, newAgentPlan, runningCount, startTitle } from '../src/shared/agents.js';
import { toolchainPath } from '../src/shared/toolchain.js';

test('toolchainPath keeps absolute program folders outside the users and Windows folders', () => {
  const PATH = [
    'C:\\Windows\\system32', 'C:\\Windows', 'C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\nodejs\\',
    'C:\\Users\\op\\AppData\\Roaming\\npm', 'c:\\users\\OTHER\\bin', 'relative\\bin', '\\\\server\\share\\bin',
    '%SystemRoot%\\foo', 'D:\\tools', 'd:\\TOOLS\\', '', ' C:\\Python312 ',
  ].join(';');
  assert.deepEqual(toolchainPath(PATH, { home: 'C:\\Users\\op', systemRoot: 'C:\\Windows' }),
    ['C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\nodejs', 'D:\\tools', 'C:\\Python312']);
  // A folder that only starts with the users folder's name is not inside it.
  assert.deepEqual(toolchainPath('C:\\UsersTools', { home: 'C:\\Users\\op', systemRoot: 'C:\\Windows' }), ['C:\\UsersTools']);
});

test('agentRows: agents and service accounts only, not the operator, an MCP server, a sub-agent or a retired one, active first, and why a row cannot start', () => {
  const id = (over) => ({ id: 'local:x', kind: 'ai-agent', displayName: 'X', backend: null, status: 'active', containment: 'container', ...over });
  const rows = agentRows([
    id({ id: 'local:operator', kind: 'operator', displayName: 'Operator', containment: 'unconfined' }),
    id({ id: 'local:old', displayName: 'Old', status: 'retired' }),
    id({ id: 'local:mcp-houston', kind: 'mcp-server', displayName: 'MCP server houston', containment: 'unconfined' }),
    id({ id: 'local:sub', kind: 'sub-agent', displayName: 'A sub-agent' }),
    id({ id: 'local:svc', kind: 'service-account', displayName: 'Svc' }),
    id({ id: 'local:draft', displayName: 'A draft', status: 'draft', backend: 'codex' }),
    id({ id: 'local:claude', displayName: 'Claude', backend: 'claude-code' }),
    id({ id: 'local:codex', displayName: 'Codex box', backend: 'codex' }),
    id({ id: 'local:shell', displayName: 'Shell' }),
    id({ id: 'local:wide', displayName: 'Wide', containment: 'unconfined' }),
    id({ id: 'local:odd', displayName: 'Odd', backend: 'gemini' }),
  ], [{ id: 's1', identity: 'local:claude', workspace: 'D:\\w', startedAt: 't' }], [
    { name: 'claude-code', displayName: 'Claude Code', installed: true, signIn: 'Run /login' },
    { name: 'codex', displayName: 'Codex', installed: false, signIn: 'device code' },
  ]);
  assert.deepEqual(rows.map((r) => [r.id, r.canStart, r.why]), [
    ['local:claude', true, ''],
    ['local:codex', false, 'Codex is not installed'],
    ['local:odd', false, 'unknown backend gemini'],
    ['local:shell', true, ''],
    ['local:svc', true, ''],
    ['local:wide', true, ''],
    ['local:draft', false, 'draft: activate it to start a session'],
  ]);
  assert.deepEqual(rows[0].sessions.map((s) => s.id), ['s1']);
  assert.equal(rows[0].what, 'Claude Code');
  assert.equal(rows[0].signIn, 'Run /login');
  assert.equal(rows[3].what, 'contained shell');
  assert.deepEqual([rows[5].what, rows[5].broad, rows[3].broad], ['⚠ broad access, unconfined · shell', true, false], 'a broad-access identity starts, and says so');
  assert.deepEqual(rows.map((r) => r.label), ['Claude Code', 'Codex', 'gemini', 'contained shell', 'contained shell', 'shell', 'Codex']);
});

test('the shell an identity with no backend runs is fixed', () => {
  assert.equal(SHELL_COMMAND, 'cmd.exe /d /q /k');
});

test('the Start tooltip says contained for a contained identity and broad access for an unconfined one', () => {
  assert.equal(startTitle({ name: 'Dev Claude', broad: false }, 'D:\\work\\app'), 'Start Dev Claude contained: it reaches only what its grants allow, in D:\\work\\app');
  assert.equal(startTitle({ name: 'Dev Claude', broad: true }, 'D:\\work\\app'), 'Start Dev Claude with BROAD ACCESS: it runs on this PC with your own permissions, in D:\\work\\app. Nothing contains it.');
});

test('newAgentPlan: an id from the name, a write grant on the folder only, and the backend\'s hosts (HOU-UX-001)', () => {
  const backends = [
    { name: 'claude-code', displayName: 'Claude Code', installed: true, signIn: 'Run /login', hosts: ['api.anthropic.com:443', 'platform.claude.com:443'] },
    { name: 'codex', displayName: 'Codex', installed: false, signIn: 'device code', hosts: ['api.openai.com:443'] },
  ];
  const p = newAgentPlan({ name: ' Docs Claude ', folder: 'D:\\work\\site\\', backend: 'claude-code' }, backends, ['local:docs-claude']);
  assert.equal(p.id, 'local:docs-claude-2', 'an id is never reused');
  assert.equal(p.displayName, 'Docs Claude');
  assert.deepEqual(p.grants.map((g) => [g.resource, g.permission]), [['file:D:/work/site/**', 'write'], ['net:api.anthropic.com:443', 'connect'], ['net:platform.claude.com:443', 'connect']]);
  assert.match(p.grants[0].words, /nowhere else/);
  assert.equal(p.signIn, 'Run /login');
  const shell = newAgentPlan({ name: 'Shell', folder: 'C:/x', backend: '' }, backends);
  assert.deepEqual([shell.backend, shell.grants.length], [null, 1], 'a plain shell gets no network');
  assert.throws(() => newAgentPlan({ name: '', folder: 'C:/x', backend: '' }, backends), /name/);
  assert.throws(() => newAgentPlan({ name: '!!!', folder: 'C:/x', backend: '' }, backends), /letter or a digit/);
  assert.throws(() => newAgentPlan({ name: 'a', folder: 'relative', backend: '' }, backends), /folder/);
  assert.throws(() => newAgentPlan({ name: 'a', folder: 'C:/x', backend: 'codex' }, backends), /isn't installed/);
  assert.throws(() => newAgentPlan({ name: 'a', folder: 'C:/x', backend: 'other' }, backends), /Unknown backend/);
});

test('a starter adds only the package registry its kind of project needs, for either CLI (HOU-PRODUCT-007)', async () => {
  const { STARTERS, newAgentPlan } = await import('../src/shared/agents.js');
  const backends = [{ name: 'claude-code', displayName: 'Claude Code', installed: true, hosts: ['api.anthropic.com:443'] }, { name: 'codex', displayName: 'Codex', installed: true, hosts: ['api.openai.com:443'] }];
  const hosts = (/** @type {string} */ backend, /** @type {string} */ starter) => newAgentPlan({ name: 'A', folder: 'D:/work/app', backend, starter }, /** @type {any} */ (backends)).grants.filter((g) => g.resource.startsWith('net:')).map((g) => g.resource);
  assert.deepEqual(STARTERS.map((s) => s.id), ['', 'node', 'python']);
  assert.deepEqual(hosts('claude-code', 'node'), ['net:api.anthropic.com:443', 'net:registry.npmjs.org:443']);
  assert.deepEqual(hosts('codex', 'python'), ['net:api.openai.com:443', 'net:pypi.org:443', 'net:files.pythonhosted.org:443']);
  assert.deepEqual(hosts('codex', ''), ['net:api.openai.com:443']);
  assert.throws(() => hosts('codex', 'rust'), /Unknown starter/);
});

test('a draft broad-access identity is still marked broad, and Suspend and Retire say how many sessions end (HOU-UX-005)', () => {
  const [draft] = agentRows([{ id: 'local:w', kind: 'ai-agent', displayName: 'Wide', backend: null, status: 'draft', containment: 'unconfined' }], [], []);
  assert.deepEqual([draft.broad, draft.canStart, draft.label], [true, false, 'shell']);
  assert.deepEqual(lifecycleText({ name: 'Wide', sessions: [] }), {
    suspend: 'Refuse new sessions; Activate undoes it',
    retire: 'Final: it can never start again, and its id is never reused',
    retireAsk: 'Retire Wide? Final: it can never start again and its id is never reused.',
  });
  const two = lifecycleText({ name: 'Dev Claude', sessions: [{}, {}] });
  assert.equal(two.suspend, 'Refuse new sessions and end its 2 running sessions; Activate undoes it');
  assert.equal(two.retireAsk, 'Retire Dev Claude? Final: ends 2 running sessions and the id is never reused.');
  assert.match(lifecycleText({ name: 'X', sessions: [{}] }).retire, /ends its 1 running session,/);
});

test("a sub-agent's session sits under the session that started it, deeper ones further in, with when it ends (HOU-AIMCP-011)", () => {
  const ids = [
    { id: 'local:dev', kind: 'ai-agent', displayName: 'Dev', backend: null, status: 'active', containment: 'container' },
    { id: 'local:dev-sub-1', kind: 'sub-agent', displayName: 'Dev sub-agent 1', backend: null, status: 'active', containment: 'container' },
    { id: 'local:dev-sub-2', kind: 'sub-agent', displayName: 'Dev sub-agent 2', backend: null, status: 'active', containment: 'container' },
  ];
  const sessions = [
    { id: 's1', identity: 'local:dev', workspace: 'D:\\w', startedAt: 't', parent: null, endsAt: '2026-12-14T12:00:00.000Z' },
    { id: 's2', identity: 'local:dev-sub-1', workspace: 'D:\\w', startedAt: 't', parent: 's1', endsAt: '2026-12-14T11:00:00.000Z' },
    { id: 's3', identity: 'local:dev-sub-2', workspace: 'D:\\w', startedAt: 't', parent: 's2', endsAt: '2026-12-14T10:30:00.000Z' },
    { id: 'loop-a', identity: 'local:other', workspace: 'D:\\w', startedAt: 't', parent: 'loop-b' },
    { id: 'loop-b', identity: 'local:other', workspace: 'D:\\w', startedAt: 't', parent: 'loop-a' },
  ];
  const rows = agentRows(ids, sessions, []);
  assert.deepEqual(rows.map((r) => r.id), ['local:dev'], 'sub-agent identities have no rows of their own');
  assert.deepEqual(rows[0].sessions.map((s) => s.id), ['s1']);
  assert.deepEqual(rows[0].sessions[0].children.map((c) => [c.id, c.depth, c.endsAt]), [['s2', 1, '2026-12-14T11:00:00.000Z'], ['s3', 2, '2026-12-14T10:30:00.000Z']]);
  assert.equal(runningCount(rows), 3);
});
