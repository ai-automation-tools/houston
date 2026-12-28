import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BACKENDS, BackendError, findProgram, gatewayArgs, listBackends, quote, resolveBackend, sessionProfile } from '../../core/backends.js';

const where = { home: 'C:\\Users\\op', appData: 'C:\\Users\\op\\AppData\\Roaming', PATH: 'relative\\git;C:\\Program Files\\Git\\cmd;C:\\Windows\\System32' };
const CLAUDE = 'C:\\Users\\op\\.local\\bin\\claude.exe';
const CODEX = 'C:\\Users\\op\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';
const GIT = ['C:\\Program Files\\Git\\cmd\\git.exe', 'C:\\Program Files\\Git\\bin\\bash.exe'];
const on = (...files) => (p) => files.includes(p);
const opts = (isFile, identity = 'local:dev-claude') => ({ identity, agentsRoot: 'C:\\Users\\op\\AppData\\Local\\houston-agents', where, isFile });

test('claude-code: its own home, the program file read-only, Git Bash, no MCP servers', () => {
  const b = resolveBackend('claude-code', opts(on(CLAUDE, ...GIT)));
  const home = 'C:\\Users\\op\\AppData\\Local\\houston-agents\\dev-claude\\claude-code';
  assert.equal(b.command, `${CLAUDE} --strict-mcp-config`);
  assert.deepEqual(b.readwrite, [home]);
  assert.deepEqual(b.readonly, [CLAUDE, 'C:\\Program Files\\Git']);
  assert.deepEqual(b.pathDirs, ['C:\\Users\\op\\.local\\bin', 'C:\\Program Files\\Git\\cmd']);
  assert.equal(b.env.CLAUDE_CONFIG_DIR, home);
  assert.equal(b.env.CLAUDE_CODE_GIT_BASH_PATH, GIT[1]);
  assert.equal(b.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
  assert.deepEqual(b.hosts, ['api.anthropic.com:443', 'platform.claude.com:443']);
  // Never the operator's own config folder, which holds their MCP list and its tokens.
  assert.ok(![...b.readwrite, ...b.readonly].some((p) => /\\\.claude$/i.test(p)));
});

test('codex: the native program\'s folder, CODEX_HOME per identity, its own sandbox off', () => {
  const b = resolveBackend('codex', opts(on(CODEX), 'local:team/dev-codex'));
  const home = 'C:\\Users\\op\\AppData\\Local\\houston-agents\\team+dev-codex\\codex';
  assert.equal(b.command, `${CODEX} --sandbox danger-full-access`, 'no -c: its settings are the session profile');
  assert.deepEqual(b.readonly, [CODEX.replace(/\\codex\.exe$/, '')]);
  assert.deepEqual(b.env, { CODEX_HOME: home });
  assert.ok(b.hosts.includes('chatgpt.com:443'));
});

test('a program path with spaces is quoted', () => {
  const b = resolveBackend('codex', { ...opts(() => true), where: { ...where, appData: 'D:\\App Data' } });
  assert.match(b.command, /^"D:\\App Data\\npm\\.+\\codex\.exe" --sandbox/);
});

test('refusals: unknown backend, inherited names, not installed, no Git', () => {
  for (const name of ['gemini', 'constructor', '__proto__']) assert.throws(() => resolveBackend(name, opts(() => true)), (e) => e instanceof BackendError && /unknown backend/.test(e.message));
  assert.throws(() => resolveBackend('codex', opts(on())), /Codex is not installed/);
  assert.throws(() => resolveBackend('claude-code', opts(on(CLAUDE))), /needs Git for Windows/);
  // git.exe found but no bash.exe beside it.
  assert.throws(() => resolveBackend('claude-code', opts(on(CLAUDE, GIT[0]))), /needs Git for Windows/);
});

test('listBackends says which are installed', () => {
  assert.deepEqual(listBackends(where, on(CODEX)).map((b) => [b.name, b.installed]), [['claude-code', false], ['codex', true]]);
  assert.deepEqual(Object.keys(BACKENDS), ['claude-code', 'codex']);
});

test('gatewayArgs points each CLI at the session gateway, with the token left in the environment', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-gwargs-'));
  // Windows paths, as the Core builds them; on Linux CI this is a file named with a backslash.
  const file = path.win32.join(dir, 'houston-mcp.json');
  const settings = path.win32.join(dir, 'houston-settings.json');
  try {
    const url = 'http://127.0.0.1:50123/mcp';
    const claude = gatewayArgs('claude-code', url, dir);
    assert.ok(claude.startsWith('--mcp-config '));
    assert.ok(claude.includes(' --settings '), claude);
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(cfg, { mcpServers: { houston: { type: 'http', url, headers: { Authorization: 'Bearer ${HOUSTON_MCP_TOKEN}' } } } });
    // The command hook (D-09): every Bash or PowerShell command goes to the gateway's hook path first, the token from the environment.
    const hook = JSON.parse(fs.readFileSync(settings, 'utf8')).hooks.PreToolUse;
    assert.equal(hook.length, 1);
    assert.equal(hook[0].matcher, 'Bash|PowerShell');
    const run = hook[0].hooks[0];
    assert.equal(run.type, 'command');
    assert.ok(run.command.includes("'http://127.0.0.1:50123/hook/command'"), run.command);
    assert.ok(run.command.includes('Bearer $HOUSTON_MCP_TOKEN'), 'the token stays in the environment');
    assert.match(run.command, /--fail-with-body .*\|\| \{ .*exit 2; \}$/, 'no answer or an HTTP error refuses the command');
    assert.ok(run.timeout * 1000 > 120_000, 'the hook outlasts an approval card');
    assert.equal(gatewayArgs('codex', url, dir), '', 'Codex comes in through its session profile');
    assert.equal(gatewayArgs('other', url, dir), '');
  } finally { fs.rmSync(file, { force: true }); fs.rmSync(settings, { force: true }); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sessionProfile writes Codex\'s settings for one session to its home, chosen with -p: no -c, no secret', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-profile-'));
  const id = '0b5e7c1a-1d2e-4f3a-9b8c-7d6e5f4a3b2c';
  const file = path.win32.join(home, `houston-${id}.config.toml`);
  try {
    const both = sessionProfile('codex', home, id, { mcpUrl: 'http://127.0.0.1:50123/mcp', runtimeUrl: 'http://127.0.0.1:50123/runtime/v1' });
    assert.deepEqual(both, { file, args: `-p houston-${id}` });
    assert.equal(fs.readFileSync(file, 'utf8'), [
      'check_for_update_on_startup = false',
      'model_provider = "houston-local"',
      '',
      '[analytics]',
      'enabled = false',
      '',
      '[mcp_servers.houston]',
      'url = "http://127.0.0.1:50123/mcp"',
      'bearer_token_env_var = "HOUSTON_MCP_TOKEN"',
      'tool_timeout_sec = 300',
      '',
      '[model_providers.houston-local]',
      'name = "Houston local runtime"',
      'base_url = "http://127.0.0.1:50123/runtime/v1"',
      'env_key = "HOUSTON_MCP_TOKEN"',
      'wire_api = "responses"',
      '',
    ].join('\n'));
    // No gateway and no runtime: only the update check and analytics, off.
    sessionProfile('codex', home, id, { mcpUrl: null, runtimeUrl: null });
    assert.equal(fs.readFileSync(file, 'utf8'), 'check_for_update_on_startup = false\n\n[analytics]\nenabled = false\n');
    // Its whole command line with a gateway and a local model: dedicated flags, never -c or --config.
    const b = resolveBackend('codex', { ...opts(on(CODEX)), prompt: 'go' });
    const line = [b.command, both?.args, BACKENDS.codex.localModel?.args('u', 'tiny:1b').map(quote).join(' '), b.tail].join(' ');
    assert.equal(line, `${CODEX} --sandbox danger-full-access -p houston-${id} -m tiny:1b exec --skip-git-repo-check -- go`);
    assert.doesNotMatch(line, / (-c|--config) /);
    assert.equal(sessionProfile('claude-code', home, id, { mcpUrl: 'http://127.0.0.1:1/mcp', runtimeUrl: null }), null, 'Claude Code has none');
    assert.equal(sessionProfile('other', home, id, { mcpUrl: null, runtimeUrl: null }), null);
    // Codex takes a plain name only; a session id is a UUID, and anything else is refused rather than written.
    for (const bad of ['../x', 'a b', '', 'a\\b']) assert.throws(() => sessionProfile('codex', home, bad, { mcpUrl: null, runtimeUrl: null }), BackendError);
  } finally { fs.rmSync(file, { force: true }); fs.rmSync(home, { recursive: true, force: true }); }
});

test('a prompt runs Claude Code and Codex unattended, their prompts off; interactive has no tail', () => {
  const b = resolveBackend('claude-code', { ...opts(on(CLAUDE, ...GIT)), prompt: 'Fix the "flaky" test in C:\\work\\' });
  assert.ok(b.command.endsWith(' --strict-mcp-config'), b.command);
  assert.equal(b.tail, '-p "Fix the \\"flaky\\" test in C:\\work\\\\" --dangerously-skip-permissions');
  const c = resolveBackend('codex', { ...opts(on(CODEX)), prompt: '-v is a flag' });
  assert.match(c.command, / --sandbox danger-full-access$/);
  assert.equal(c.tail, 'exec --skip-git-repo-check -- "-v is a flag"');
  assert.equal(resolveBackend('claude-code', opts(on(CLAUDE, ...GIT))).tail, '', 'interactive without one');
  const saved = BACKENDS.codex.headless;
  try {
    delete BACKENDS.codex.headless;
    assert.throws(() => resolveBackend('codex', { ...opts(on(CODEX)), prompt: 'x' }), /Codex has no unattended start yet/);
  } finally { BACKENDS.codex.headless = saved; }
});

test('quote: every argument comes back as it went in, through a real Windows program\'s argv', { skip: process.platform !== 'win32' && 'Windows command lines' }, () => {
  const cases = ['plain', 'two words', 'say "hi"', 'ends with \\', 'C:\\x\\ "q"', '', 'a\\\\"b', 'tab\there', '\\\\server\\share\\'];
  for (const c of cases) {
    // Verbatim: the arguments go on the command line exactly as quote() wrote them.
    const r = spawnSync(process.execPath, ['-e', '"console.log(JSON.stringify(process.argv[1]))"', quote(c)], { argv0: 'node', windowsVerbatimArguments: true, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), JSON.stringify(c), `${JSON.stringify(c)} quoted as ${quote(c)}`);
  }
});

test('a backend check reads the version and names a contract flag the help no longer lists, once per program file (HOU-AIMCP-003)', async () => {
  const { checkBackend, contractMissing, parseVersion, BACKENDS } = await import('../../core/backends.js');
  const where = { home: 'C:\\Users\\me', appData: 'C:\\Users\\me\\AppData\\Roaming', PATH: '' };
  const help = '  -p, --print  one prompt\n  --mcp-config <configs...>\n  --settings <file-or-json>\n  --strict-mcp-config\n';
  /** @type {string[][]} */
  const ran = [];
  const run = async (/** @type {string} */ _f, /** @type {string[]} */ args) => { ran.push(args); return args[0] === '--version' ? '2.1.341 (Claude Code)\n' : help; };
  const c = await checkBackend('claude-code', where, { isFile: () => true, run, stamp: () => 'v1' });
  assert.deepEqual([c.ok, c.version, c.missing], [false, '2.1.341', ['--dangerously-skip-permissions']]);
  await checkBackend('claude-code', where, { isFile: () => true, run, stamp: () => 'v1' });
  assert.equal(ran.length, 2, 'the same program file is not read again');
  const fixed = await checkBackend('claude-code', where, { isFile: () => true, run: async (_f, a) => (a[0] === '--version' ? '2.2.0' : `${help}  --dangerously-skip-permissions\n`), stamp: () => 'v2' });
  assert.deepEqual([fixed.ok, fixed.version], [true, '2.2.0'], 'an update is a new check');
  const none = await checkBackend('codex', where, { isFile: () => false });
  assert.deepEqual([none.ok, none.error], [false, 'Codex is not installed']);
  const broken = await checkBackend('codex', where, { isFile: () => true, run: async () => { throw new Error('spawn EPERM'); }, stamp: () => 'x' });
  assert.deepEqual([broken.ok, broken.missing], [true, []], 'a check that could not run is not a known break');
  assert.match(broken.error ?? '', /EPERM/);
  assert.deepEqual(contractMissing(BACKENDS.codex.contract, ['--sandbox <MODE>\n-p, --profile <CONFIG_PROFILE_V2>\n-m, --model <MODEL>', 'no flags here']), ['--skip-git-repo-check']);
  assert.equal(parseVersion('codex-cli 0.174.0'), '0.174.0');
  assert.equal(parseVersion('nothing'), null);
});

test('docs/INTEROP.md has a matrix row for every backend manifest, and none for one that is gone (HOU-AIMCP-010)', () => {
  const doc = fs.readFileSync(new URL('../../docs/INTEROP.md', import.meta.url), 'utf8');
  const matrix = doc.slice(doc.indexOf('## Compatibility matrix'), doc.indexOf('## Not yet'));
  const rows = [...matrix.matchAll(/^\| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
  assert.deepEqual(rows.sort(), Object.keys(BACKENDS).sort());
  for (const [id, b] of Object.entries(BACKENDS)) {
    const row = matrix.split('\n').find((l) => l.startsWith(`| \`${id}\``)) ?? '';
    assert.ok(row.includes(b.homeVar), `${id}: its config home`);
    for (const h of b.hosts) assert.ok(row.includes(h), `${id}: host ${h}`);
    for (const f of b.contract.flatMap((c) => c.flags)) assert.ok(row.includes(f), `${id}: contract flag ${f}`);
  }
});

test('a CLI installed by npm or winget is found: npm\'s global folder, then PATH, a link followed to its file (HOU-AIMCP-003)', () => {
  const w = { home: 'C:\\Users\\op', appData: 'C:\\Users\\op\\AppData\\Roaming', PATH: 'relative;"C:\\Users\\op\\AppData\\Local\\Microsoft\\WinGet\\Links";D:\\nvm\\node' };
  const only = (/** @type {string} */ want) => (/** @type {string} */ p) => p === want;
  const npmClaude = 'C:\\Users\\op\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe';
  assert.equal(findProgram(BACKENDS['claude-code'], w, only(npmClaude), (p) => p), npmClaude);
  // winget's link on PATH, followed to the package's file.
  const link = 'C:\\Users\\op\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe';
  const target = 'C:\\Users\\op\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_x\\claude.exe';
  assert.equal(findProgram(BACKENDS['claude-code'], w, only(link), (p) => (p === link ? target : p)), target);
  // An npm prefix of its own (nvm) on PATH.
  const nvmCodex = 'D:\\nvm\\node\\node_modules\\@openai\\codex\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe';
  assert.equal(findProgram(BACKENDS.codex, w, only(nvmCodex), (p) => p), nvmCodex);
  // The native installer's place wins over PATH, and a relative PATH entry is never looked in.
  const native = 'C:\\Users\\op\\.local\\bin\\claude.exe';
  assert.equal(findProgram(BACKENDS['claude-code'], w, (p) => p === native || p.endsWith('claude.exe'), (p) => p), native);
  assert.ok(!BACKENDS['claude-code'].programs(w).some((p) => p.startsWith('relative')));
  assert.equal(findProgram(BACKENDS.codex, w, () => false), null);
  // The runner is given the real file to read in the container.
  const r = resolveBackend('codex', { identity: 'local:dev-codex', agentsRoot: 'C:\\a', where: w, isFile: only(nvmCodex) });
  assert.equal(r.program, nvmCodex);
  assert.ok(r.pathDirs.includes(path.win32.dirname(nvmCodex)));
  assert.throws(() => resolveBackend('codex', { identity: 'local:x', agentsRoot: 'C:\\a', where: w, isFile: () => false }), /then on PATH/);
});
