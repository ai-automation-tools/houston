import test from 'node:test';
import assert from 'node:assert/strict';
import { LaunchError, launchFailure, launchRequest, policyFailures, policyRefusals } from '../../core/launch.js';
import { globalDenies } from '../../core/policy.js';

const HOME = 'C:\\Users\\dev';
const GLOBALS = globalDenies({ home: HOME, coreDir: 'C:\\Users\\dev\\AppData\\Local\\houston-core', otherProfileDirs: ['E:\\profiles\\quarantine'] });
const BASE = {
  command: 'node --test', workspace: 'D:\\work\\app', temp: 'D:\\houston-tmp\\s1', home: HOME, globals: GLOBALS,
  readonly: ['C:\\Program Files\\nodejs', 'C:\\Program Files\\Git'], pathDirs: ['C:\\Program Files\\nodejs'],
  // The Core's environment: Windows' own variables plus user-scope ones, as a real one holds, tokens among them.
  hostEnv: { SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\dev', GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_x', ANTHROPIC_API_KEY: 'sk-x', Path: 'C:\\Users\\dev\\bin' },
};

test('launchRequest: the spike defaults, in the shape the SDK takes', () => {
  const r = launchRequest(BASE);
  assert.equal(r.command, 'node --test');
  assert.equal(r.workingDirectory, 'D:\\work\\app');
  assert.deepEqual(r.ui, { disable: false });
  assert.deepEqual(r.filesystem, {
    readwritePaths: ['D:\\work\\app', 'D:\\houston-tmp\\s1'],
    readonlyPaths: ['C:\\Program Files\\nodejs', 'C:\\Program Files\\Git'],
    // The users folder covers every global deny under the profile; the one outside it is added.
    deniedPaths: ['C:\\Users', 'E:\\profiles\\quarantine'],
  });
  assert.deepEqual(r.containment, { type: 'processcontainer', config: { filesystem: { enumeratePaths: ['D:\\', 'C:\\'] } } });
  // Windows' own variables only: the tokens and the user's Path are left behind.
  assert.deepEqual(r.environment, {
    SystemRoot: 'C:\\Windows', USERPROFILE: 'C:\\Users\\dev',
    PATH: 'C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\Wbem;C:\\Program Files\\nodejs',
    TEMP: 'D:\\houston-tmp\\s1', TMP: 'D:\\houston-tmp\\s1', PYTHONNOUSERSITE: '1',
  });
  assert.deepEqual(r.network, { egress: { default: 'deny' } });
  assert.equal(r.inheritDefaultEnvironment, false, 'never the user\'s environment: it holds their secrets');
});

test('launchRequest: a proxy port gives the one combination that leaves only that port reachable (S2)', () => {
  assert.equal(launchRequest({ ...BASE, proxyPort: 18080 }).environment.NODE_USE_ENV_PROXY, '1');
  assert.equal(launchRequest(BASE).environment.NODE_USE_ENV_PROXY, undefined);
  assert.deepEqual(launchRequest({ ...BASE, proxyPort: 18080 }).network, {
    egress: { default: 'deny' }, ingress: { default: 'allow', hostLoopback: 'allow' }, runtimeConfig: { networkProxy: 'http://127.0.0.1:18080' },
  });
  for (const bad of [0, 70000, 1.5, '8080']) assert.throws(() => launchRequest({ ...BASE, proxyPort: bad }), /port/);
});

test('launchRequest: paths are canonical and listed once, read-write winning over read-only', () => {
  const r = launchRequest({
    ...BASE, workspace: 'd:/work/./app/', readwrite: ['C:\\Users\\dev\\.claude', 'D:\\WORK\\APP'],
    readonly: ['C:\\Program Files\\nodejs\\', 'c:\\program files\\NODEJS', 'C:\\Users\\dev\\.claude'], denied: ['F:\\private', 'C:\\users'],
  });
  assert.deepEqual(r.filesystem.readwritePaths, ['D:\\work\\app', 'D:\\houston-tmp\\s1', 'C:\\Users\\dev\\.claude']);
  assert.deepEqual(r.filesystem.readonlyPaths, ['C:\\Program Files\\nodejs']);
  assert.deepEqual(r.filesystem.deniedPaths, ['C:\\Users', 'F:\\private', 'E:\\profiles\\quarantine']);
  assert.deepEqual(r.containment.config.filesystem.enumeratePaths, ['D:\\', 'C:\\']);
});

test('launchRequest refuses what would be unsafe or would not start', () => {
  const refused = [
    [{ command: '' }, /one non-empty line/],
    [{ command: 'node\r\ncalc' }, /one non-empty line/],
    [{ workspace: 'work\\app' }, /workspace: the path is not absolute/],
    [{ workspace: '\\\\server\\share\\app' }, /network/],
    [{ workspace: 'C:\\Users\\dev\\src\\app' }, /workspace .* is under the denied folder C:\\Users/],
    [{ temp: 'C:\\Users\\dev\\AppData\\Local\\Temp\\s1' }, /temp folder .* is under the denied folder/],
    [{ workspace: 'F:\\private\\app', denied: ['F:\\private'] }, /under the denied folder F:\\private/],
    [{ readonly: ['C:\\Users\\dev\\.ssh'] }, /overlaps a global deny/],
    [{ readwrite: ['C:\\Users\\dev'] }, /overlaps a global deny/],
    [{ readwrite: ['C:\\Users\\dev\\AppData\\Local\\houston-core\\audit'] }, /overlaps a global deny/],
    [{ readonly: ['E:\\profiles'] }, /overlaps a global deny/],
    [{ readonly: ['D:\\'] }, /whole drive/],
    [{ readonly: ['C:\\PROGRA~1\\nodejs'] }, /8.3/],
    [{ env: { PATH: 'C:\\evil' } }, /set by the launch defaults/],
    [{ env: { tmp: 'C:\\x' } }, /set by the launch defaults/],
    [{ env: { NODE_USE_ENV_PROXY: '0' } }, /set by the launch defaults/],
    [{ env: { 'BAD NAME': 'x' } }, /bad environment name/],
    [{ env: { X: 'a\nb' } }, /one-line string/],
    [{ env: { X: 1 } }, /one-line string/],
    [{ globals: [{ id: 'g', resource: 'net:x:1' }] }, /not a folder pattern/],
  ];
  for (const [change, want] of refused) {
    assert.throws(() => launchRequest({ ...BASE, ...change }), (e) => e instanceof LaunchError && want.test(e.message), JSON.stringify(change));
  }
});

test('launchRequest: a CLI config folder under the profile may be granted; the backend env passes through', () => {
  const r = launchRequest({ ...BASE, readwrite: ['C:\\Users\\dev\\.codex'], env: { CODEX_HOME: 'C:\\Users\\dev\\.codex' } });
  assert.ok(r.filesystem.readwritePaths.includes('C:\\Users\\dev\\.codex'));
  assert.equal(r.environment.CODEX_HOME, 'C:\\Users\\dev\\.codex');
  assert.ok(r.filesystem.deniedPaths.includes('C:\\Users'));
});

test('launchFailure: an MxcError keeps its code, Windows status and fix; anything else its message', () => {
  // The shape MXC 1.1.0's SDK throws from its executor's JSON error.
  const mxc = Object.assign(new Error('the process container could not be created'), {
    code: 'backend_error', nativeCode: '0x80070490', operation: 'IsoSessionOps.RunProcessWithOptionsAsync', remediation: 'Update Windows to a supported build.',
  });
  assert.equal(launchFailure(mxc), 'backend_error: the process container could not be created (0x80070490); fix: Update Windows to a supported build.');
  // Seen on this machine: the code alone, already named in no message, and no status or fix.
  assert.equal(launchFailure(Object.assign(new Error("Containment 'nosuch' is not available"), { code: 'unsupported_containment' })), "unsupported_containment: Containment 'nosuch' is not available");
  assert.equal(launchFailure(Object.assign(new Error('backend_unavailable'), { code: 'backend_unavailable' })), 'backend_unavailable');
  assert.equal(launchFailure(new Error('spawn failed')), 'spawn failed');
  // Hand-made or odd throws: no field that isn't a string is shown, and nothing throws.
  assert.equal(launchFailure(Object.assign(new Error('x'), { code: 42, nativeCode: { a: 1 }, remediation: '  ' })), 'x');
  assert.equal(launchFailure('plain string'), 'plain string');
  assert.equal(launchFailure(null), 'null');
  assert.equal(launchFailure(undefined), 'undefined');
});

// The shape MXC 1.2.0's policyFailuresFromError returns for a creation Windows refused by policy.
const detail = (over) => ({ failureClass: 2, failureReason: 0, requiredAction: 0, resourceKind: 0, valueKind: 0, flags: 0, requestedValue: '0', requiredValue: '0', ...over });
const REFUSAL = { formatVersion: 1, results: [{ version: 1, minimumReaderVersion: 1, outcome: 1, details: [
  detail({ failureReason: 2, requiredAction: 2, resourceKind: 1, valueKind: 1, flags: 3, requestedValue: '2', requiredValue: '1', resource: 'D:\\work\\secrets' }),
  detail({ failureReason: 4, requiredAction: 3, valueKind: 2, flags: 1, requestedValue: '300', requiredValue: '256' }),
] }] };

test('launchFailure: a refusal by policy names each failure; an error without them reads as before', () => {
  const mxc = Object.assign(new Error('the process container could not be created'), { code: 'backend_error', nativeCode: '0x800704EC' });
  assert.equal(launchFailure(mxc, REFUSAL), 'backend_error: the process container could not be created (0x800704EC); Windows refused: '
    + 'filesystem D:\\work\\secrets: access above the managed ceiling (asked read-write, allowed read-only), Windows suggests: restrict its file access; '
    + 'filesystem: too many paths (asked 300, allowed 256), Windows suggests: use fewer paths');
  assert.equal(launchFailure(mxc), 'backend_error: the process container could not be created (0x800704EC)');
  assert.equal(launchFailure(mxc, { formatVersion: 1, results: [] }), launchFailure(mxc));
});

test('policyRefusals: network, capability and enforcement failures, unknown codes, and odd input', () => {
  assert.deepEqual(policyRefusals({ formatVersion: 1, results: [{ details: [
    detail({ failureClass: 1, failureReason: 1, requiredAction: 1, resourceKind: 2, resource: 'internetClient' }),
    detail({ failureClass: 3, failureReason: 3 }),
    detail({ failureClass: 9, failureReason: 7, requiredAction: 5, flags: 4 }),
    detail({ valueKind: 1, requestedValue: '7', requiredValue: '0', resource: '' }),
    null, 'x',
  ] }, { details: 'nope' }, null] }), [
    'network internetClient: capability not allowed, Windows suggests: remove the capability',
    'enforcement mode: a deny is required',
    'class 9 (not given): reason 7, Windows suggests: action 5',
    'filesystem: reason 0 (asked 7, allowed none)',
  ]);
  for (const odd of [undefined, null, 'x', {}, { results: {} }, []]) assert.deepEqual(policyRefusals(odd), []);
});

test('policyFailures: loads the SDK only for an error that carries failures, and never throws', async () => {
  let loads = 0;
  const load = async () => { loads++; return { policyFailuresFromError: () => REFUSAL }; };
  assert.equal(await policyFailures(new Error('x'), load), undefined);
  assert.equal(await policyFailures(null, load), undefined);
  assert.equal(loads, 0);
  const e = Object.assign(new Error('x'), { details: { policyFailures: {} } });
  assert.equal(await policyFailures(e, load), REFUSAL);
  // A malformed report (the SDK throws backend_error) or an SDK that won't load leaves the refusal as it was.
  assert.equal(await policyFailures(e, async () => ({ policyFailuresFromError: () => { throw new Error('native policy failures are malformed'); } })), undefined);
  assert.equal(await policyFailures(e, async () => { throw new Error('no SDK'); }), undefined);
});

test('policyFailures: the real SDK copies the failures out of its MxcError', { skip: process.platform !== 'win32' && 'the SDK runs on Windows' }, async () => {
  const { MxcError } = await import('@microsoft/mxc-sdk/v1');
  const e = new MxcError({ code: 'backend_error', message: 'refused', nativeCode: '0x800704EC', details: { policyFailures: REFUSAL } });
  assert.deepEqual(await policyFailures(e), REFUSAL);
  // Not the SDK's own error: nothing, even with the field.
  assert.equal(await policyFailures(Object.assign(new Error('x'), { details: { policyFailures: REFUSAL } })), undefined);
});
