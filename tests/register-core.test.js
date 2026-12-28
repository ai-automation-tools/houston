// Register-HoustonCore.ps1's backup before an update and its way back (HOU-RELEASE-004), run for real
// under Windows PowerShell on throwaway folders, with a task name nothing has, so no Core is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { start } from '../core/main.js';

const SCRIPT = fileURLToPath(new URL('../scripts/Register-HoustonCore.ps1', import.meta.url));
const win = process.platform === 'win32';

/** @param {import('node:test').TestContext} t */
function rig(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-backup-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const core = path.join(root, 'core');
  const window = path.join(root, 'window');
  /** @param {string} dir @param {Record<string, string>} files */
  const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
  /** @param {string} file */
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  /** @param {string[]} args */
  const run = (...args) => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-TaskPath', '\\HoustonTestNoSuchTask\\', ...args],
      { encoding: 'utf8', env: { ...process.env, HOUSTON_CORE_DATA: core, HOUSTON_USER_DATA: window } });
    return { code: r.status, out: `${r.stdout}${r.stderr}`.trim() };
  };
  const backups = () => (fs.existsSync(path.join(core, 'backups')) ? fs.readdirSync(path.join(core, 'backups')).sort() : []);
  return { core, window, put, read, run, backups };
}

test('a backup before an update holds the database and the window\'s own files, and never the paired devices', { skip: !win }, (t) => {
  const r = rig(t);
  assert.match(r.run('-BackupForUpdate').out, /Nothing to back up yet/);
  assert.deepEqual(r.backups(), []);

  r.put(r.core, { 'core.db': 'db-v1', 'vault.key': 'key', 'audit/audit-000001.jsonl': '{}' });
  r.put(r.window, {
    'settings.json': 'settings-v1', 'remote.json': 'devices', 'workspaces.json.bak-2026-12-03': 'old', 'Cache/data_0': 'cache',
    'chats/default/index.json': 'chats-v1', 'projecthub/hub.config.json': 'hub-v1', 'projecthub/scan.json.gz': 'scan',
    'profiles/work/layout.json': 'layout-v1', 'profiles/work/remote.json': 'devices',
  });
  const made = r.run('-BackupForUpdate');
  assert.equal(made.code, 0, made.out);
  const [name] = r.backups();
  assert.match(name, /^pre-update-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/);
  const dir = path.join(r.core, 'backups', name);
  /** @param {string} d @returns {string[]} */
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name)).replaceAll('\\', '/')]));
  assert.deepEqual(walk(dir).sort(), ['backup.json', 'core.db', 'window/chats/default/index.json', 'window/profiles/work/layout.json', 'window/projecthub/hub.config.json', 'window/settings.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8')).kind, 'pre-update');

  // The newest three are kept.
  for (let i = 0; i < 3; i++) r.run('-BackupForUpdate');
  assert.equal(r.backups().length, 3);
  assert.ok(!r.backups().includes(name), 'the oldest went');
});

test('-RestoreBackup puts a backup back, keeps what it replaced, and leaves the Core a note', { skip: !win }, (t) => {
  const r = rig(t);
  r.put(r.core, { 'core.db': 'db-v1' });
  r.put(r.window, { 'settings.json': 'settings-v1', 'remote.json': 'devices-v1' });
  r.run('-BackupForUpdate');
  const [name] = r.backups();

  // The update: a newer database with a write-ahead log, changed settings, a device revoked.
  r.put(r.core, { 'core.db': 'db-v2', 'core.db-wal': 'wal-v2', 'audit/audit-000001.jsonl': 'log-v2' });
  r.put(r.window, { 'settings.json': 'settings-v2', 'remote.json': 'devices-v2', 'layout.json': 'layout-v2' });

  // Not while the window is open (its lockfile), and not a path for a name: nothing changes.
  r.put(r.window, { lockfile: '' });
  const open = r.run('-RestoreBackup');
  assert.equal(open.code, 2, open.out);
  assert.match(open.out, /Houston is open/);
  fs.rmSync(path.join(r.window, 'lockfile'));
  assert.notEqual(r.run('-RestoreBackup', '-Backup', '..\\..\\window').code, 0);
  const none = r.run('-RestoreBackup', '-Backup', 'pre-update-nope');
  assert.equal(none.code, 1);
  assert.ok(none.out.includes(name), 'the refusal lists what there is');
  assert.equal(r.read(path.join(r.core, 'core.db')), 'db-v2');
  assert.equal(r.read(path.join(r.core, 'restore.json')), null);

  const done = r.run('-RestoreBackup');
  assert.equal(done.code, 0, done.out);
  assert.match(done.out, new RegExp(`Restored ${name}`));
  assert.equal(r.read(path.join(r.core, 'core.db')), 'db-v1');
  assert.equal(r.read(path.join(r.core, 'core.db-wal')), null, "the newer database's log must not replay over the older one");
  assert.equal(r.read(path.join(r.core, 'audit/audit-000001.jsonl')), 'log-v2', 'the audit log is never restored');
  assert.equal(r.read(path.join(r.window, 'settings.json')), 'settings-v1');
  assert.equal(r.read(path.join(r.window, 'remote.json')), 'devices-v2', 'a revoked device stays revoked');
  assert.equal(r.read(path.join(r.window, 'layout.json')), 'layout-v2', 'a file the backup lacks is left alone');
  assert.equal(JSON.parse(String(r.read(path.join(r.core, 'restore.json')))).backup, name);

  // What the restore replaced is itself a backup, and restores by name.
  const kept = r.backups().find((b) => b.startsWith('pre-restore-'));
  assert.ok(kept, r.backups().join());
  assert.equal(r.read(path.join(r.core, 'backups', String(kept), 'core.db')), 'db-v2');
  assert.equal(r.run('-RestoreBackup', '-Backup', String(kept)).code, 0);
  assert.equal(r.read(path.join(r.core, 'core.db')), 'db-v2');
  assert.equal(r.read(path.join(r.core, 'core.db-wal')), 'wal-v2');
  assert.equal(r.read(path.join(r.window, 'settings.json')), 'settings-v2');
});

test('a real Core: backed up, run on, restored, and its next start records db.restored with the backup\'s name', { skip: !win }, (t) => {
  const r = rig(t);
  start(r.core).close();
  r.run('-BackupForUpdate');
  const [name] = r.backups();
  // The newer version runs: a grant the backup doesn't have.
  const newer = start(r.core);
  newer.db.prepare("INSERT INTO grants (id, identity_id, resource, permission, effect, granted_at, granted_by) VALUES ('g-later', 'local:operator', 'net:example.com:443', 'connect', 'allow', '2026-01-01T00:00:00Z', 'local:operator')").run();
  newer.close();

  const done = r.run('-RestoreBackup');
  assert.equal(done.code, 0, done.out);
  const back = start(r.core);
  t.after(() => { try { back.close(); } catch { /* closed below */ } });
  assert.equal(back.db.prepare("SELECT count(*) AS n FROM grants WHERE id = 'g-later'").get()?.n, 0);
  assert.deepEqual(back.audit.breaks, [], 'a restore is not a break in the chain');
  back.close();
  const events = fs.readdirSync(path.join(r.core, 'audit')).sort().flatMap((f) => fs.readFileSync(path.join(r.core, 'audit', f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const restored = events.filter((e) => e.type === 'db.restored');
  assert.equal(restored.length, 1);
  assert.equal(restored[0].decision.result, 'allow');
  assert.equal(restored[0].backup, name);
  assert.ok(restored[0].behind >= 2, 'the newer run\'s start and stop');
  assert.equal(events.filter((e) => e.type === 'db.changed_offline').length, 0, 'said once, as a restore');
});
