// A workspace's .houston/policy.json narrows a session, never widens it (HOU-PRODUCT-007).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_BYTES, readRepoPolicy } from '../../core/repopolicy.js';
import { decide } from '../../core/policy.js';

/** @param {import('node:test').TestContext} t @param {string | object | null} body */
function repo(t, body) {
  // The long-name path, as the runner resolves a workspace: a CI temp folder can be an 8.3 name.
  const ws = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'repo-policy-')));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  if (body !== null) {
    fs.mkdirSync(path.join(ws, '.houston'));
    fs.writeFileSync(path.join(ws, '.houston', 'policy.json'), typeof body === 'string' ? body : JSON.stringify(body));
  }
  return ws;
}

test('no file is no policy; a deny list becomes deny grants, each permission, relative files under the workspace', (t) => {
  assert.equal(readRepoPolicy(repo(t, null)), null);
  // A file pattern resolves under the workspace, a drive path: the Core is Windows only.
  const WIN = process.platform === 'win32';
  const ws = repo(t, { deny: ['net:pastebin.com:443', ...(WIN ? ['file:secrets/**'] : []), { resource: 'tool:github/*', permission: 'call' }] });
  const p = readRepoPolicy(ws);
  assert.match(p.hash, /^[0-9a-f]{64}$/);
  const fwd = ws.replaceAll('\\', '/');
  assert.deepEqual(p.denies.map((g) => [g.resource, g.permission, g.effect]), [
    ['net:pastebin.com:443', 'connect', 'deny'],
    ...(WIN ? [[`file:${fwd}/secrets/**`, 'read', 'deny'], [`file:${fwd}/secrets/**`, 'write', 'deny'], [`file:${fwd}/secrets/**`, 'list', 'deny']] : []),
    ['tool:github/*', 'call', 'deny'],
  ]);
});

test('a file that tries to widen, or can\'t be read, is refused whole', (t) => {
  for (const [body, why] of [
    [{ allow: ['net:evil.example:443'] }, /only narrows.*"allow"/],
    [{ deny: ['net:x:443'], grants: [{ resource: 'file:C:/**', permission: 'write' }] }, /only narrows.*"grants"/],
    ['{ not json', /not JSON/],
    [[], /not a JSON object/],
    [{ deny: 'net:x:443' }, /not a list/],
    [{ deny: ['bogus:thing'] }, /not one of/],
    [{ deny: [{ resource: 'net:x:443', permission: 'write' }] }, /permission is one of connect/],
    [{ deny: [{}] }, /no resource/],
    [' '.repeat(MAX_BYTES + 1), /bytes; at most/],
  ]) assert.throws(() => readRepoPolicy(repo(t, /** @type {any} */ (body))), why, JSON.stringify(body).slice(0, 60));
});

test('with the profile\'s grants, a repo deny wins over an allow, and nothing in the file can allow what the profile lacks', (t) => {
  const ws = repo(t, { deny: ['net:registry.npmjs.org:443'] });
  const grants = [{ id: 'npm', resource: 'net:registry.npmjs.org:443', permission: 'connect', effect: /** @type {const} */ ('allow') }, ...readRepoPolicy(ws).denies];
  const ask = (host) => decide({ principal: { type: 'Identity', id: 'local:x' }, action: 'net.connect', resource: { type: 'Host', id: host }, context: { attended: true } }, { grants, policyVersion: 'v' });
  assert.deepEqual([ask('registry.npmjs.org:443').decision, ask('registry.npmjs.org:443').reasons[0]], ['deny', 'explicit deny']);
  assert.equal(ask('pypi.org:443').decision, 'deny', 'a host the profile lacks stays denied');
});
