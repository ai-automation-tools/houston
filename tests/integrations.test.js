import test from 'node:test';
import assert from 'node:assert/strict';
import { backendCheckText, backendRows, confirmText, diffSummary, healthText, memoryDecision, memoryId, memoryRows, pinText, runtimeRows, secretName, secretRows, serverName, serverRows, standingId, standingRows, toolDetail, toolsHashArg, unconfinedInstallWarning } from '../src/shared/integrations.js';

const tools = [{ name: 'echo', description: 'Echo it.\nSecond line.' }, { name: 'env' }];
/** @param {object} o */
const server = (o) => ({
  name: 'stub', identity: 'local:mcp/stub', transport: 'container', command: 'node stub.js', env: { TOKEN: 'secret:t' }, pathDirs: [],
  state: 'pinned', tools, toolsHash: 'a'.repeat(64), pinnedHash: 'a'.repeat(64), ...o,
});
const acts = (/** @type {any} */ r) => r.actions.map((/** @type {any} */ a) => a.act);

test('serverRows: decisions first, the command always shown, tools listed when a pin would serve them', () => {
  const rows = serverRows(/** @type {any} */ ([
    server({ name: 'zed' }),
    server({ name: 'new', state: 'discovered', tools: null, toolsHash: null, pinnedHash: null }),
    server({ name: 'read', state: 'installed', pinnedHash: null }),
    server({ name: 'changed', state: 'needs_review' }),
    server({ name: 'off', state: 'disabled' }),
    server({ name: 'app', transport: 'http', command: null, url: 'http://127.0.0.1:5000/mcp', env: { Authorization: 'Bearer secret:app' } }),
    server({ name: 'cron', transport: 'host', state: 'disabled', toolsHash: null }),
  ]));
  assert.deepEqual(rows.map((r) => r.name), ['changed', 'read', 'new', 'app', 'zed', 'cron', 'off']);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.deepEqual(acts(by.new), ['install', 'remove']);
  assert.equal(by.new.actions[0].label, 'Install');
  assert.equal(by.new.runs, 'node stub.js', 'the full command, before it ever runs');
  assert.deepEqual(acts(by.read), ['pin', 'install', 'disable', 'remove']);
  assert.equal(by.read.actions[0].label, 'Pin 2 tools');
  assert.equal(by.read.showTools, true);
  assert.deepEqual(acts(by.changed), ['pin', 'disable', 'remove']);
  assert.match(by.changed.sub, /refused until then/);
  assert.deepEqual(acts(by.zed), ['install', 'disable', 'remove']);
  assert.equal(by.zed.actions[0].label, 'Read again');
  assert.equal(by.zed.showTools, false);
  assert.deepEqual([acts(by.off), by.off.actions[0].label], [['pin', 'install', 'remove'], 'Enable']);
  assert.deepEqual(acts(by.cron), ['install', 'remove'], 'disabled before it was ever read: nothing to enable');
  assert.deepEqual([by.app.where, by.app.runs, by.app.env], ['http · unconfined', 'http://127.0.0.1:5000/mcp', ['Authorization = Bearer secret:app']]);
  assert.equal(by.cron.where, 'host · unconfined');
  assert.equal(by.zed.where, 'contained');
  assert.equal(by.read.hash, 'a'.repeat(64));
});

test('the window passes only a server name and a tools hash', () => {
  assert.equal(serverName('github'), 'github');
  for (const bad of ['Git', '../x', '', 'a'.repeat(41), 5, null]) assert.throws(() => serverName(bad), /not an MCP server name/);
  assert.equal(toolsHashArg('f'.repeat(64)), 'f'.repeat(64));
  for (const bad of ['F'.repeat(64), 'f'.repeat(63), {}, undefined]) assert.throws(() => toolsHashArg(bad), /not a tool list hash/);
});

test('secretRows shows names and dates only; backendRows says what is installed', () => {
  const day = (/** @type {string} */ iso) => iso.slice(0, 10);
  assert.deepEqual(secretRows([
    { name: 'gh', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-02T00:00:00Z', last_used_at: null },
    { name: 'app', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-03T00:00:00Z', last_used_at: '2026-11-04T00:00:00Z' },
  ], day), [
    { name: 'gh', sub: 'set 2026-11-02 · never given to a server' },
    { name: 'app', sub: 'set 2026-11-03 · last given to a server 2026-11-04' },
  ]);
  const [b] = backendRows([{ name: 'codex', displayName: 'Codex', installed: false, signIn: 'Sign in once.', hosts: ['chatgpt.com:443'] }]);
  assert.deepEqual([b.name, b.installed, b.sub], ['Codex', false, 'not installed on this machine']);
  assert.match(b.title, /chatgpt\.com:443[\s\S]*First time: Sign in once\./);
});

test('standingRows: ones that won\'t run first, Pause or Resume, revoked left out; standingId checks the id', () => {
  const now = Date.parse('2026-11-13T00:00:00Z');
  const g = (/** @type {object} */ o) => ({ id: 'a', identity: 'local:n', workspace: 'D:\\w', command: 'c', maxMinutes: 30, expiresAt: '2026-12-01T00:00:00Z', status: 'active', grantsChanged: false, lastRunAt: null, running: null, ...o });
  const rows = standingRows([g({ id: 'zz' }), g({ id: 'paused', status: 'paused' }), g({ id: 'gone', status: 'revoked' }), g({ id: 'old', expiresAt: '2026-11-01T00:00:00Z' }), g({ id: 'live', running: 's1' }), g({ id: 'moved', grantsChanged: true })], now);
  assert.deepEqual(rows.map((r) => r.id), ['moved', 'old', 'paused', 'live', 'zz']);
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(by.paused.actions.map((a) => a.act), ['resume', 'revoke']);
  assert.deepEqual(by.zz.actions.map((a) => a.act), ['pause', 'revoke']);
  assert.equal(by.zz.sub, 'local:n · up to 30 min');
  assert.match(by.live.sub, /running now/);
  assert.equal(by.old.sub, 'expired');
  assert.match(by.moved.sub, /approve it again/);
  assert.equal(standingRows([g({ id: 'm2', grantsChanged: true, changeReason: "local:n's containment, backend, profile or broad-access switch changed since it was approved" })], now)[0].sub,
    "local:n's containment, backend, profile or broad-access switch changed since it was approved: approve it again (ctl)", 'Integrations says what changed (HOU-SEC-020)');
  assert.match(by.zz.title, /harness run --grant zz/);
  assert.equal(standingId('nightly-docs'), 'nightly-docs');
  for (const bad of ['Night', '', '-x', 'a'.repeat(41), 3]) assert.throws(() => standingId(bad), /not a standing grant id/);
});

test('memoryRows lists the items waiting for review, oldest first, with who wrote them, and counts the approved', () => {
  const at = (/** @type {number} */ h) => new Date(Date.UTC(2026, 10, 13, h)).toISOString();
  const r = memoryRows([
    { id: 'c', text: 'newest', state: 'pending', source: { identity: 'local:b', session: 's2' }, createdAt: at(12) },
    { id: 'b', text: 'x'.repeat(200), state: 'pending', source: { identity: 'local:a', session: 's1' }, createdAt: at(11) },
    { id: 'a', text: 'kept', state: 'approved', source: { identity: 'local:operator', session: null }, createdAt: at(10) },
    { id: 'z', text: 'no', state: 'rejected', source: { identity: 'local:a', session: 's1' }, createdAt: at(9) },
  ]);
  assert.equal(r.approved, 1);
  assert.deepEqual(r.waiting.map((m) => m.id), ['b', 'c']);
  assert.equal(r.waiting[0].text.length, 140);
  assert.match(r.waiting[0].sub, /^from local:a · /);
  assert.match(r.waiting[1].title, /Written by local:b in session s2\./);
  assert.throws(() => memoryId('../x'), /not a memory item id/);
  assert.throws(() => memoryDecision('maybe'), /approved or rejected/);
});

test('runtimeRows says which agent CLI can use each local runtime, and what the others need', () => {
  const [r] = runtimeRows([{ id: 'ollama', name: 'Ollama', port: 11434, models: ['llama3.2:latest'], apis: { chat: true, responses: false, messages: false } }]);
  assert.deepEqual([r.name, r.sub], ['Ollama :11434', '1 model · no agent CLI can use it yet']);
  assert.match(r.title, /Codex needs the responses API; Claude Code needs the messages API: a newer Ollama may serve it\./);
  assert.match(r.title, /net:127\.0\.0\.1:11434 \(connect\)/);
  assert.equal(runtimeRows([{ id: 'x', name: 'X', port: 1, models: ['a', 'b'], apis: { chat: true, responses: true, messages: true } }])[0].sub, '2 models · for Codex and Claude Code');
});

test('a standing grant of a broad-access identity is marked unconfined', () => {
  const [r] = standingRows([{ id: 'wide', identity: 'local:wide', workspace: 'D:\w', command: 'x', maxMinutes: 5, expiresAt: '2099-01-01T00:00:00Z', status: 'active', grantsChanged: false, lastRunAt: null, running: null, containment: 'unconfined' }], Date.parse('2026-11-13T00:00:00Z'));
  assert.match(r.sub, /^⚠ unconfined · local:wide/);
  assert.match(r.title, /broad-access identity, outside any container/);
});

test('secretName takes a vault name and refuses anything else', () => {
  assert.equal(secretName('houston-mcp'), 'houston-mcp');
  for (const bad of ['', 'Has Caps', '../x', 'a'.repeat(64), 5, null]) assert.throws(() => secretName(bad), /secret name/);
});

test('toolDetail shows a tool whole: its full description and its input schema, as text', () => {
  const schema = { type: 'object', required: ['url'], properties: { url: { type: 'string' } } };
  const text = toolDetail({ name: 'open_tab', description: 'Open a URL.\nIt asks first.', inputSchema: schema });
  assert.ok(text.startsWith('Open a URL.\nIt asks first.\n\nInput schema: {'));
  assert.deepEqual(JSON.parse(text.slice(text.indexOf('{'))), schema);
  assert.equal(toolDetail({ name: 'x' }), '(no description)\n\nInput schema: none given');
});

test('a server needing review says what changed since the pin, and a changed tool shows what it said then (HOU-AIMCP-002)', () => {
  const diff = { added: ['c'], removed: ['b'], changed: [{ name: 'a', fields: ['description'], was: 'Old', is: 'New' }], newHints: ['c: destructiveHint'] };
  assert.equal(diffSummary(diff), 'added c; removed b; changed a (description). ⚠ Newly claims: c: destructiveHint');
  assert.equal(diffSummary(undefined), '');
  const [row] = serverRows([{ name: 'x', identity: 'local:mcp/x', transport: 'container', command: 'x', env: {}, pathDirs: [], state: 'needs_review', tools: [{ name: 'a', description: 'New' }], toolsHash: 'h2', pinnedHash: 'h1', diff }]);
  assert.match(row.sub, /since you pinned them: added c; removed b; changed a \(description\)/);
  assert.match(toolDetail(row.tools[0]), /^New\n\nWhen you pinned it, the description was:\nOld\n/);
});

test('a host or http server is confirmed before it first runs as you; a contained one, one already read, and Houston\'s own are not (HOU-SEC-004)', () => {
  const s = { name: 'gh', transport: /** @type {const} */ ('host'), state: 'discovered', command: 'npx gh-mcp', url: undefined };
  assert.match(unconfinedInstallWarning(s)?.detail ?? '', /runs npx gh-mcp on this PC.*answer approval cards/);
  assert.match(unconfinedInstallWarning({ ...s, transport: 'http', url: 'http://127.0.0.1:9/mcp', command: null })?.detail ?? '', /connects to http:\/\/127\.0\.0\.1:9\/mcp/);
  assert.equal(unconfinedInstallWarning({ ...s, transport: 'container' }), null);
  assert.equal(unconfinedInstallWarning({ ...s, state: 'pinned' }), null);
  assert.equal(unconfinedInstallWarning({ ...s, name: 'houston', transport: 'http' }), null);
});

test('an installed backend says its version and whether its flags still hold (HOU-AIMCP-003)', () => {
  const at = '2026-12-10T00:00:00Z';
  assert.equal(backendCheckText({ version: '2.1.341', missing: [], checkedAt: at }), '2.1.341 · flags checked ✓');
  assert.match(backendCheckText({ version: '2.2.0', missing: ['--print'], checkedAt: at }), /^2\.2\.0 · ⚠ no longer lists --print: unattended runs are refused/);
  assert.match(backendCheckText({ version: null, missing: [], error: 'spawn EPERM', checkedAt: at }), /weren't checked \(spawn EPERM\)/);
  assert.equal(backendCheckText(null), 'installed');
  assert.equal(backendRows([{ name: 'codex', displayName: 'Codex', hosts: [], signIn: '', installed: false }])[0].sub, 'not installed on this machine');
});

test('confirmText says what a destructive action does, and who loses a secret (HOU-UX-013)', () => {
  const servers = [{ name: 'gh', env: ['GITHUB_TOKEN = secret:github-token'] }, { name: 'api', env: ['Authorization = Bearer secret:github-token'] }, { name: 'other', env: ['X = secret:github-token-2'] }];
  assert.equal(confirmText({ kind: 'secret', name: 'github-token', servers }), 'Delete the secret "github-token" for good? 2 servers use it (gh, api) and will get nothing until it is set again.');
  assert.equal(confirmText({ kind: 'secret', name: 'lonely', servers }), 'Delete the secret "lonely" for good? No server names it.');
  assert.match(confirmText({ kind: 'server', name: 'gh' }), /^Remove gh\? Calls to it are refused/);
  assert.match(confirmText({ kind: 'standing', id: 'nightly' }), /^Revoke nightly for good\?/);
  assert.equal(pinText(1), "Pin lets this server's 1 tool run for every identity whose grants name it. Read the tools below first.");
  assert.match(pinText(16), /16 tools/);
});

test('a server row says how its last start and call went, and a failed start turns it red (HOU-AIMCP-008)', () => {
  assert.equal(healthText({}), '');
  assert.equal(healthText({ lastStart: { at: 'x', ok: true, ms: 2140 } }), ' · last start 2.1 s ok');
  assert.equal(healthText({ lastStart: { at: 'x', ok: true, ms: 900 }, lastCall: { at: 'x', status: 'error' } }), ' · last start 0.9 s ok · last call failed');
  assert.equal(healthText({ lastStart: { at: 'x', ok: false, ms: 30000, error: 'gh did not start as an MCP server: timeout' } }), ' · ⚠ last start failed: gh did not start as an MCP server: timeout');
  const base = { name: 'gh', identity: 'local:mcp/gh', transport: 'container', command: 'gh-mcp', env: {}, pathDirs: [], state: 'pinned', tools: [], toolsHash: 'h', pinnedHash: 'h' };
  const [ok] = serverRows([{ ...base, lastStart: { at: 'x', ok: true, ms: 1000 } }]);
  assert.deepEqual([ok.tone, ok.sub], ['ready', '0 tools served · last start 1.0 s ok']);
  const [bad] = serverRows([{ ...base, lastStart: { at: 'x', ok: false, ms: 1, error: 'refused' } }]);
  assert.equal(bad.tone, 'exited');
});

test('an installed server row says which tools were flagged before a pin (HOU-AIMCP-002)', async () => {
  const { serverRows } = await import('../src/shared/integrations.js');
  const base = { name: 'x', identity: 'local:mcp/x', transport: 'container', command: 'x', env: {}, pathDirs: [], tools: [{ name: 'a' }], toolsHash: 'h', pinnedHash: null };
  const [row] = serverRows([{ ...base, state: 'installed', flags: [{ name: 'a', flags: ['hidden characters'] }] }]);
  assert.match(row.sub, /read before pinning: a \(hidden characters\)/);
  assert.doesNotMatch(serverRows([{ ...base, state: 'pinned', flags: [{ name: 'a', flags: ['hidden characters'] }] }])[0].sub, /read before/);
});

test("serverRows says what a server declared beyond tools that Houston doesn't serve (HOU-AIMCP-012)", () => {
  const base = { identity: 'local:mcp/s', transport: 'container', command: 'x', env: {}, pathDirs: [], state: 'pinned', tools: [], toolsHash: 'h', pinnedHash: 'h' };
  const [said, quiet, unknown] = serverRows(/** @type {any} */ ([
    { ...base, name: 'a', unserved: ['resources', 'prompts'] },
    { ...base, name: 'b', unserved: [] },
    { ...base, name: 'c', unserved: null },
  ]));
  assert.match(said.sub, /it also offers resources and prompts, which Houston doesn't serve: sessions get its tools only/);
  assert.doesNotMatch(quiet.sub, /also offers/);
  assert.doesNotMatch(unknown.sub, /also offers/);
});
