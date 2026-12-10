import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAudit } from '../../core/audit.js';
import { migrate, openDb } from '../../core/db.js';
import { ensureOperator } from '../../core/identities.js';
import { VaultError, openVault } from '../../core/vault.js';
import { createProfiles } from '../../core/profiles.js';

/** @param {import('node:test').TestContext} t */
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-vault-'));
  const db = openDb(':memory:');
  migrate(db);
  const audit = openAudit(path.join(dir, 'audit'));
  ensureOperator(db, audit);
  t.after(() => { audit.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { dir, db, audit };
}

const VALUE = ['ghp', 'vaulttest', 'Q8w2Zr7KpL0x'].join('_');

test('the vault stores a value sealed, lists names only, and never writes the value anywhere else', async (t) => {
  const { dir, db, audit } = setup(t);
  const vault = await openVault({ db, dir, audit });
  const row = vault.set('github-token', VALUE);
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'last_used_at', 'name', 'profile', 'updated_at']);
  assert.deepEqual(vault.list().map((s) => s.name), ['github-token']);
  // Sealed in the database: the bytes don't hold the value.
  const blob = Buffer.from(/** @type {any} */ (db.prepare('SELECT blob FROM secrets').get()).blob);
  assert.ok(!blob.includes(Buffer.from(VALUE)));
  // The audit log names the secret and never holds its value.
  const log = fs.readdirSync(path.join(dir, 'audit')).map((f) => fs.readFileSync(path.join(dir, 'audit', f), 'utf8')).join('');
  assert.match(log, /"secret\.change"/);
  assert.ok(!log.includes(VALUE));
  assert.equal(fs.statSync(path.join(dir, 'vault.key')).size, 32);

  assert.equal(vault.reveal('github-token'), VALUE);
  assert.ok(vault.list()[0].last_used_at);
  // Replacing keeps one row.
  vault.set('github-token', `${VALUE}2`);
  assert.equal(vault.reveal('github-token'), `${VALUE}2`);
  assert.equal(vault.list().length, 1);
});

test('a reopened vault reads its values with the same key; another data folder, other entropy, does not (S5)', async (t) => {
  const { dir, db, audit } = setup(t);
  (await openVault({ db, dir, audit })).set('k', VALUE);
  assert.equal((await openVault({ db, dir, audit })).reveal('k'), VALUE);
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-vault-other-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  const v2 = await openVault({ db, dir: other, audit });
  assert.throws(() => v2.reveal('k'), (e) => e instanceof VaultError && e.code === 'sealed');
});

test('the vault refuses bad names and values, and deletes', async (t) => {
  const { dir, db, audit } = setup(t);
  const vault = await openVault({ db, dir, audit });
  for (const name of ['', 'Upper', 'has space', 'a/b', 'x'.repeat(64), 42]) assert.throws(() => vault.set(name, VALUE), (e) => e instanceof VaultError && e.code === 'bad_request');
  for (const value of ['', 'two\nlines', 7, 'x'.repeat(16 * 1024 + 1)]) assert.throws(() => vault.set('ok', value), (e) => e instanceof VaultError && e.code === 'bad_request');
  assert.throws(() => vault.reveal('nope'), (e) => e instanceof VaultError && e.code === 'not_found');
  vault.set('gone', VALUE);
  assert.deepEqual(vault.remove('gone'), { name: 'gone', deleted: true });
  assert.throws(() => vault.remove('gone'), (e) => e instanceof VaultError && e.code === 'not_found');
});

test('redact replaces every stored value, longest first; a value too short to redact is refused', async (t) => {
  const { dir, db, audit } = setup(t);
  const vault = await openVault({ db, dir, audit });
  vault.set('long', `${VALUE}-extended`);
  vault.set('short', VALUE);
  assert.throws(() => vault.set('pin', '1234567'), (e) => e instanceof VaultError && e.code === 'bad_request' && /at least 8/.test(e.message));
  assert.equal(vault.redact(`a ${VALUE}-extended b ${VALUE} c 1234`), 'a [REDACTED:secret:long] b [REDACTED:secret:short] c 1234');
  // A change is seen at once.
  vault.remove('short');
  assert.equal(vault.redact(VALUE), VALUE);
  // With edges, a piece of a value at either end goes too: a terminal row that wrapped mid-value.
  assert.equal(vault.redact(`set X=${VALUE.slice(0, 10)}`, { edges: true }), 'set X=[REDACTED:secret:long]');
  assert.equal(vault.redact(`${`${VALUE}-extended`.slice(-12)} done`, { edges: true }), '[REDACTED:secret:long] done');
  assert.equal(vault.redact(`set X=${VALUE.slice(0, 10)}`), `set X=${VALUE.slice(0, 10)}`, 'only with edges');
});

test('redact finds a value JSON-escaped, base64, hex or URL-encoded too (HOU-SEC-013)', async (t) => {
  const { dir, db, audit } = setup(t);
  const vault = await openVault({ db, dir, audit });
  const odd = 'pa"ss\\word/+?=&1';
  vault.set('odd', odd);
  const b = Buffer.from(odd);
  for (const form of [JSON.stringify(odd).slice(1, -1), b.toString('base64'), b.toString('base64').replace(/=+$/, ''), b.toString('base64url'), b.toString('hex'), b.toString('hex').toUpperCase(), encodeURIComponent(odd)]) {
    assert.equal(vault.redact(`x ${form} y`), 'x [REDACTED:secret:odd] y', form);
  }
  // In JSON text, the escaped form is the one there.
  assert.equal(vault.redact(JSON.stringify({ v: odd })), '{"v":"[REDACTED:secret:odd]"}');
});

test('a secret belongs to one profile: listed there, revealed only to a server there, and its name not reused in another', async (t) => {
  const { dir, db, audit } = setup(t);
  createProfiles({ db, audit }).create({ id: 'lab', displayName: 'Lab' });
  const vault = await openVault({ db, dir, audit });
  vault.set('lab-token', VALUE, undefined, 'lab');
  assert.deepEqual(vault.list('lab').map((s) => [s.name, s.profile]), [['lab-token', 'lab']]);
  assert.deepEqual(vault.list('default'), []);
  assert.equal(vault.reveal('lab-token', 'lab'), VALUE);
  assert.throws(() => vault.reveal('lab-token'), (e) => e instanceof VaultError && e.code === 'not_found' && /in profile default/.test(e.message));
  assert.throws(() => vault.set('lab-token', 'other-value-x'), (e) => e instanceof VaultError && e.code === 'conflict');
  assert.throws(() => vault.set('x-token', VALUE, undefined, 'nope'), (e) => e instanceof VaultError && e.code === 'bad_request');
});
