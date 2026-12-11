import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WARMING_MS, engineHealth, scanDeadline, scanGap } from '../src/shared/projecthub.js';
import { ignoreWatchEvent } from '../src/main/projecthub/worker.js';
import { createEngine } from '../src/main/projecthub/engine.js';
import { hubRow } from '../src/shared/connections.js';

test('the next scan waits four times the last one, between 30 s and 10 min', () => {
  assert.equal(scanGap(undefined), 30_000);
  assert.equal(scanGap(2_000), 30_000);
  assert.equal(scanGap(20_000), 80_000);
  assert.equal(scanGap(60 * 60_000), 600_000);
  assert.equal(scanGap(-5), 30_000);
});

test("the built-in Hub is warming, then stalled, until a scan is in; read failures and a failed scan aren't ok", () => {
  const s = { scanned: false, startedAt: 0, recentErrors: 0, lastError: '' };
  assert.deepEqual(engineHealth(s, 1_000), { ok: true, state: 'warming' });
  assert.deepEqual(engineHealth(s, WARMING_MS + 1), { ok: false, state: 'stalled' });
  assert.deepEqual(engineHealth({ ...s, scanned: true }, WARMING_MS + 1), { ok: true, state: 'ready' });
  assert.equal(engineHealth({ ...s, scanned: true, recentErrors: 300 }, 1).ok, false);
  assert.deepEqual(engineHealth({ ...s, lastError: "Project Hub's scanner stopped: boom" }, 1), { ok: false, state: "Project Hub's scanner stopped: boom" });
  assert.equal(engineHealth({ ...s, scanned: true, lastError: 'a later scan failed' }, 1).state, 'ready', 'a failed rescan keeps the last tree');
});

test('the watcher ignores build output, git internals, hidden folders, logs and bare folder events', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-watch-'));
  fs.mkdirSync(path.join(dir, 'docs'));
  try {
    assert.equal(ignoreWatchEvent(dir, 'node_modules/x/index.js'), true);
    assert.equal(ignoreWatchEvent(dir, '.git/index'), true);
    assert.equal(ignoreWatchEvent(dir, '.cache/x.md'), true);
    assert.equal(ignoreWatchEvent(dir, 'hub.log'), true);
    assert.equal(ignoreWatchEvent(dir, 'docs'), true, 'a folder event');
    assert.equal(ignoreWatchEvent(dir, null), true);
    assert.equal(ignoreWatchEvent(dir, 'docs/notes.md'), false, 'a file, even one already gone');
    assert.equal(ignoreWatchEvent(dir, '.claude/skills/x.md'), false, 'agent config folders are kept');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the built-in Hub scans its config's folders on a worker thread, with no Hub server and no git", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-hub-'));
  const notes = path.join(root, 'Notes');
  fs.mkdirSync(path.join(notes, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(notes, 'plans', 'README.md'), '# Plans\n');
  const configDir = path.join(root, 'projecthub', 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const configFile = path.join(configDir, 'hub.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ name: 'Test', port: 4273, base: root.replaceAll('\\', '/'), sharedRoots: [{ name: 'Notes', dir: notes.replaceAll('\\', '/') }] }));
  const engine = createEngine({ configFile, git: { file: null, env: {} } });
  try {
    assert.equal(engine.health().state, 'warming');
    const scan = await engine.scan();
    const ids = [];
    const walk = (/** @type {any[]} */ nodes) => { for (const n of nodes) { ids.push(n.id); walk(n.children || []); } };
    walk(scan.tree);
    // Under the home folder (the temp folder usually is) ids start ~/, otherwise they're relative to base.
    assert.ok(ids.some((id) => id.endsWith('Notes/plans/README.md')), `${ids.length} ids, none for the README`);
    assert.deepEqual(scan.sharedRoots.map((/** @type {any} */ r) => r.name), ['Notes']);
    assert.deepEqual(engine.health(), { ok: true, state: 'ready' });
    assert.equal(await engine.scan(), scan, 'the next ask reuses the last scan');
  } finally {
    engine.stop();
    // The scan cache's save may still be writing into root: rmSync retries ENOTEMPTY.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
  // The deletes above reach the dying worker's watcher; none of that may start a scan, or a new worker.
  await assert.rejects(engine.scan(true), /stopped/);
});

test('a restart shows the last saved tree until its own first scan is in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-saved-'));
  const configFile = path.join(dir, 'hub.config.json');
  const zlib = await import('node:zlib');
  fs.writeFileSync(path.join(dir, 'scan.json.gz'), zlib.gzipSync(JSON.stringify({ tree: [{ id: 'saved' }] })));
  // No config file, so the worker can't scan: the saved tree is all there is.
  const engine = createEngine({ configFile, git: { file: null, env: {} } });
  try {
    assert.deepEqual((await engine.scan()).tree, [{ id: 'saved' }]);
  } finally {
    engine.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Connections names the built-in Hub, and points at Settings when it fails', () => {
  assert.match(hubRow({ ok: true, state: 'ready' }).detail, /^built in · ready/);
  const bad = hubRow({ ok: false, state: 'stalled' });
  assert.equal(bad.state, 'bad');
  assert.match(bad.fix ?? '', /Settings › Sources/);
});

/** A throwaway library: a Notes folder with a README and a JSON file, an Extra folder, and an acme workspace, under a profile-like projecthub folder. */
function library() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-hubcalls-'));
  const fwd = (/** @type {string} */ p) => p.replaceAll('\\', '/');
  const notes = path.join(root, 'Notes');
  const extra = path.join(root, 'Extra');
  const acme = path.join(root, 'acme');
  for (const d of [notes, extra, acme]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(notes, 'README.md'), '# Notes\n\nHello <b>there</b>.\n');
  fs.writeFileSync(path.join(notes, 'data.json'), '{ "a": "<x>" }\n');
  const configDir = path.join(root, 'projecthub', 'config');
  fs.mkdirSync(configDir, { recursive: true });
  const configFile = path.join(configDir, 'hub.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ name: 'Test', base: fwd(root), sharedRoots: [{ name: 'Notes', dir: fwd(notes) }] }));
  const projectFile = path.join(root, 'projecthub', 'projects', 'acme', 'hub.config.json');
  fs.mkdirSync(path.dirname(projectFile), { recursive: true });
  fs.writeFileSync(projectFile, JSON.stringify({ name: 'acme', dir: fwd(acme) }));
  return { root, notes, extra, configFile, projectFile };
}

/** @param {any[]} nodes @param {(n: any) => boolean} test @returns {any} */
const findNode = (nodes, test) => {
  for (const n of nodes) {
    if (test(n)) return n;
    const hit = findNode(n.children || [], test);
    if (hit) return hit;
  }
  return null;
};

test("the built-in Hub answers settings, folders and depths from its worker, and saves them to its config", async () => {
  const { root, extra, configFile, projectFile } = library();
  const engine = createEngine({ configFile, git: { file: null, env: {} } });
  const read = (/** @type {string} */ f) => JSON.parse(fs.readFileSync(f, 'utf8'));
  try {
    const before = /** @type {any} */ (await engine.call('settings'));
    assert.deepEqual(before.folders.map((/** @type {any} */ f) => f.name), ['Notes']);
    assert.equal(before.defaultDepth, 10);
    assert.deepEqual(before.workspaces, [{ name: 'acme', maxDepth: null, effectiveDepth: 10 }]);

    assert.deepEqual(await engine.call('addRoot', { name: 'Extra', dir: extra }), { ok: true });
    assert.deepEqual(read(configFile).sharedRoots.map((/** @type {any} */ r) => r.name), ['Notes', 'Extra'], 'saved to the config');
    let changed = 0;
    engine.onChange(() => { changed++; });
    await engine.refresh();
    assert.equal(changed, 1, 'whoever shows the tree reloads');
    assert.ok((await engine.scan()).sharedRoots.some((/** @type {any} */ r) => r.name === 'Extra'), 'the next scan has it');
    await assert.rejects(engine.call('addRoot', { name: 'Again', dir: extra }), /already in the sidebar/);
    await assert.rejects(engine.call('addRoot', { name: 'Nowhere', dir: path.join(root, 'missing') }), /No folder at/);

    assert.deepEqual(await engine.call('removeRoot', { name: 'Extra' }), { ok: true });
    assert.deepEqual(read(configFile).sharedRoots.map((/** @type {any} */ r) => r.name), ['Notes']);
    await assert.rejects(engine.call('removeRoot', { name: 'Extra' }), /no folder by that name/);

    await engine.call('scanDepth', { maxDepth: 3 });
    await engine.call('scanDepth', { workspace: 'acme', maxDepth: 5 });
    assert.equal(read(configFile).maxDepth, 3);
    assert.equal(read(projectFile).maxDepth, 5);
    const after = /** @type {any} */ (await engine.call('settings'));
    assert.equal(after.defaultDepth, 3);
    assert.deepEqual(after.workspaces, [{ name: 'acme', maxDepth: 5, effectiveDepth: 5 }]);
    await engine.call('scanDepth', { workspace: 'acme', maxDepth: null });
    assert.equal(read(projectFile).maxDepth, undefined, 'null puts the workspace back on the default');
    await assert.rejects(engine.call('scanDepth', { workspace: 'nope', maxDepth: 2 }), /Not a workspace/);
    await assert.rejects(engine.call('scanDepth', { maxDepth: 99 }), /1–32/);
    await assert.rejects(engine.call('format'), /can't format/, 'only the calls worker.js names');
  } finally {
    engine.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the built-in Hub serves a file or a path to open only for an id inside its folders', async () => {
  const { root, configFile } = library();
  const engine = createEngine({ configFile, git: { file: null, env: {} } });
  try {
    const scan = await engine.scan();
    const readme = findNode(scan.tree, (n) => n.name === 'README.md');
    const json = findNode(scan.tree, (n) => n.name === 'data.json');
    assert.ok(readme && json, 'both files are in the tree');
    const doc = /** @type {any} */ (await engine.call('file', { id: readme.id }));
    assert.match(doc.html, /<h1[^>]*>Notes<\/h1>/);
    assert.match(/** @type {any} */ (await engine.call('file', { id: json.id })).html, /^<pre class="code"><code>\{ "a": "&lt;x&gt;" \}/);
    const opened = /** @type {string} */ (await engine.call('open', { id: readme.id }));
    // The real path: a temp folder may be under a short 8.3 name (RUNNER~1) that the scanner resolves.
    assert.equal(opened.toLowerCase(), fs.realpathSync.native(path.join(root, 'Notes', 'README.md')).replaceAll('\\', '/').toLowerCase());
    for (const id of ['../../Windows/win.ini', 'C:/Windows/win.ini', '', 42]) {
      await assert.rejects(engine.call('file', { id }), /isn't in a folder Project Hub shows/, String(id));
      await assert.rejects(engine.call('open', { id }), /isn't in a folder Project Hub shows/, String(id));
    }
  } finally {
    engine.stop();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// HOU-QUALITY-004: the inherited scanner's deny lists, as tables.
const scanMod = await import('../src/main/projecthub/scan.mjs');

test('SECRET_FILE prunes credential files from a repo scan and leaves look-alike docs', () => {
  const { SECRET_FILE } = scanMod;
  for (const name of ['.env', '.env.local', 'id.pem', 'server.KEY', 'cert.pfx', 'store.jks', 'key.ppk', 'client_secret.json', 'my-secrets.yaml', 'credentials', 'aws.credentials', 'api_keys.txt', 'apikey.json', 'API-KEY.md']) {
    assert.ok(SECRET_FILE.test(name), `${name} should be pruned`);
  }
  for (const name of ['README.md', 'secretary-notes.md', 'credentialing.md', 'keyboard.md', 'monkey.md', 'pemberton.txt', 'environment.md', 'apikeyring.md']) {
    assert.ok(!SECRET_FILE.test(name), `${name} should stay`);
  }
});

test('resolveId serves only inside its roots and never a credential, however the path is spelled', (t) => {
  const { createResolveId, SECRET_DIRS } = scanMod;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-resolve-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'docs').replaceAll('\\', '/');
  fs.mkdirSync(path.join(root, 'keys'), { recursive: true });
  fs.writeFileSync(path.join(root, 'notes.md'), 'ok');
  fs.writeFileSync(path.join(root, 'id.pem'), 'KEY');
  const resolveId = createResolveId({ serveDirs: [root], base, home: base });
  assert.ok(SECRET_DIRS.has('.ssh'));
  const served = /** @type {[string, boolean][]} */ ([
    ['docs/notes.md', true],
    ['docs/../docs/notes.md', true],
    ['docs/../../outside.md', false],
    ['docs/../other/notes.md', false],
    ['docs/id.pem', false],
    ['docs/keys/readme.md', false],
    ['docs/KEYS/readme.md', false],
    ['docs/id.pem::$DATA', false],
    ['docs/notes.md:hidden', false],
    ['docs/id.pem.', false],
    ['docs/id.pem. .', false],
    ['docs/keys./readme.md', false],
    ['docs/.ssh/config', false],
  ]);
  if (process.platform === 'win32') {
    served.push(['docs\\notes.md', true], ['DOCS/NOTES.MD', true], ['docs\\..\\..\\outside.md', false], ['\\\\?\\' + base.replaceAll('/', '\\') + '\\docs\\id.pem', false]);
  }
  for (const [id, ok] of served) assert.equal(Boolean(resolveId(id)), ok, id);
});

test('resolveId.real refuses a link inside a root that points out of it', { skip: process.platform !== 'win32' && 'junctions are Windows' }, (t) => {
  const { createResolveId } = scanMod;
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-junction-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'docs');
  fs.mkdirSync(root);
  fs.mkdirSync(path.join(base, 'private'));
  fs.writeFileSync(path.join(base, 'private', 'diary.md'), 'no');
  fs.symlinkSync(path.join(base, 'private'), path.join(root, 'notes'), 'junction');
  const resolveId = createResolveId({ serveDirs: [root.replaceAll('\\', '/')], base, home: base });
  assert.ok(resolveId('docs/notes/diary.md'), 'by name it looks inside');
  assert.equal(resolveId.real('docs/notes/diary.md'), null, 'by target it is outside');
});

test('a scan past its deadline ends the worker, says so, and the next scan starts a fresh one (HOU-PERF-003)', async () => {
  assert.equal(scanDeadline(undefined), 300_000);
  assert.equal(scanDeadline(120_000), 480_000);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-dog-'));
  const configFile = path.join(root, 'hub.config.json');
  fs.writeFileSync(configFile, JSON.stringify({ name: 'Test', port: 4273, base: root.replaceAll('\\', '/'), sharedRoots: [] }));
  let limit = 1;
  const engine = createEngine({ configFile, git: { file: null, env: {} }, deadline: () => limit });
  try {
    await assert.rejects(engine.scan(true), /didn't finish in 0 s; the scanner was restarted/);
    assert.match(engine.health().detail ?? JSON.stringify(engine.health()), /didn't finish/);
    limit = 60_000;
    const scan = await engine.scan(true);
    assert.ok(Array.isArray(scan.tree), 'a fresh worker scans');
  } finally {
    engine.stop();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  }
});
