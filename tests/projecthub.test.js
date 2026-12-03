import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WARMING_MS, engineHealth, scanGap } from '../src/shared/projecthub.js';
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
    fs.rmSync(root, { recursive: true, force: true });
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
  assert.match(hubRow('built in', { ok: true, state: 'ready' }).detail, /^built in · ready/);
  const bad = hubRow('built in', { ok: false, state: 'stalled' });
  assert.equal(bad.state, 'bad');
  assert.match(bad.fix ?? '', /Settings › Sources/);
});
