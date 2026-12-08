import test from 'node:test';
import assert from 'node:assert/strict';
import { draftGrants, grantFolder } from '../../core/learn.js';
import { globalDenies } from '../../core/policy.js';

const globals = globalDenies({ home: 'C:/Users/dev', coreDir: 'C:/Users/dev/AppData/Local/houston-core' });
const policy = (grants = []) => ({ grants, globals, denied: ['C:/Users'] });
const file = (resource, accessType = 'read') => ({ resource, resourceType: 'file', accessType, pid: 1, filetime: 0 });
const g = (id, resource, permission, effect = 'allow') => ({ id, resource, permission, effect, expires_at: null });

test('grantFolder: a program\'s top folder under Program Files, else the file\'s own folder, never a drive', () => {
  assert.equal(grantFolder('C:/Program Files/Git/mingw64/bin/libcurl-4.dll'), 'C:/Program Files/Git');
  assert.equal(grantFolder('C:/Program Files (x86)/Tool/x.exe'), 'C:/Program Files (x86)/Tool');
  assert.equal(grantFolder('C:/Python312/python.exe'), 'C:/Python312');
  assert.equal(grantFolder('D:/data/sets/a.csv'), 'D:/data/sets');
  assert.equal(grantFolder('D:/a.csv'), null);
  // A file straight in Program Files is not a program folder.
  assert.equal(grantFolder('C:/Program Files/desktop.ini'), 'C:/Program Files');
});

test('draftGrants: each refused file becomes a canonical folder grant, merged, with what was refused as evidence', () => {
  const report = {
    denials: [
      file('C:\\Python312\\python.exe', 'execute'),
      file('C:\\Python312\\python.exe'),
      file('C:\\Python312\\python312.dll'),
      file('d:\\data\\out\\result.csv', 'write'),
      file('D:\\data\\out\\log.txt'),
      file('D:\\notes.txt'),
    ],
    summary: { exitCode: 1, totalDenials: 6 },
  };
  const { proposals, ignored } = draftGrants(report, [], policy());
  assert.deepEqual(proposals, [
    { resource: 'file:C:/Python312/**', permission: 'read', effect: 'allow', evidence: ['C:/Python312/python.exe', 'C:/Python312/python312.dll'] },
    // A write anywhere in the folder makes it a write grant.
    { resource: 'file:D:/data/out/**', permission: 'write', effect: 'allow', evidence: ['D:/data/out/result.csv', 'D:/data/out/log.txt'] },
    // At a drive's root, the file itself.
    { resource: 'file:D:/notes.txt', permission: 'read', effect: 'allow', evidence: ['D:/notes.txt'] },
  ]);
  assert.deepEqual(ignored, {});
});

test('draftGrants: nothing under a global deny, a profile folder or the users folder, and nothing a grant already decides', () => {
  const report = {
    denials: [
      file('C:\\Users\\dev\\.ssh\\id_ed25519'),
      file('C:\\Users\\dev\\.gitconfig'),
      file('C:\\Users\\dev\\AppData\\Local\\houston-profiles\\lab\\notes.md'),
      file('C:\\Users\\dev\\AppData\\Local\\houston-core\\core.db', 'write'),
      // Its folder holds a global deny (AppData/Roaming/Microsoft/Protect): launch.js would refuse that grant.
      file('C:\\Users\\dev\\AppData\\Roaming\\Microsoft\\x.dat'),
      file('D:\\work\\secrets\\key.txt'),
      file('D:\\shared\\ask\\a.txt'),
      file('D:\\tools\\bin\\t.exe'),
      // A read in a write grant's folder: a container grants read with write.
      file('D:\\work\\app\\main.py'),
      // The folders above a granted one: enumerate gives their names.
      file('D:\\work'),
      file('D:\\'),
    ],
  };
  const grants = [g('s', 'file:D:/work/secrets/**', 'read', 'deny'), g('a', 'file:D:/shared/ask/**', 'read', 'ask'), g('t', 'file:D:/tools/**', 'read'), g('w', 'file:D:/work/app/**', 'write')];
  const { proposals, ignored } = draftGrants(report, [], policy(grants));
  assert.deepEqual(proposals, []);
  assert.deepEqual(ignored, { 'under a global deny or the users folder': 5, 'decided by one of its grants': 2, 'already granted': 2, 'folders above a granted one': 2 });
});

test('draftGrants: a global deny outside the users folder holds too', () => {
  const outside = globalDenies({ home: 'C:/Users/dev', coreDir: 'D:/houston/core' });
  const { proposals, ignored } = draftGrants({
    // The last one's folder holds both global denies.
    denials: [file('D:\\houston\\core\\core.db'), file('D:\\houston\\houston-profiles\\x\\a.md'), file('D:\\houston\\readme.txt')],
  }, [], { grants: [], globals: outside });
  assert.deepEqual([proposals, ignored], [[], { 'under a global deny or the users folder': 3 }]);
});

test('draftGrants: refused hosts become connect grants unless a grant decides them; other denials are counted, not proposed', () => {
  const report = {
    denials: [
      { resource: '\\REGISTRY\\USER\\S-1-5-21-1\\Console', resourceType: 'other', accessType: 'read' },
      { resource: 'Handles', resourceType: 'ui', accessType: 'unknown' },
      { resource: 'smbios', resourceType: 'capability', accessType: 'unknown' },
      { resource: 'C:\\PROGRA~1\\x.exe', resourceType: 'file', accessType: 'read' },
      { resource: 42, resourceType: 'file' },
      null,
      { resourceType: 7 },
    ],
  };
  const grants = [g('d', 'net:evil.example.com:443', 'connect', 'deny'), g('ok', 'net:registry.example.com:443', 'connect')];
  const hosts = ['API.Example.com:443', 'api.example.com:443', 'evil.example.com:443', 'registry.example.com:443', '[::1]:80'];
  const { proposals, ignored } = draftGrants(report, hosts, policy(grants));
  assert.deepEqual(proposals, [{ resource: 'net:api.example.com:443', permission: 'connect', effect: 'allow', evidence: ['API.Example.com:443'] }]);
  assert.deepEqual(ignored, {
    'other denials': 1, 'ui denials': 1, 'capability denials': 1, 'paths refused by the path rules': 2, 'unknown denials': 2,
    'decided by one of its grants': 1, 'already granted': 1, 'hosts no grant can name': 1,
  });
});

test('draftGrants: no report, or a malformed one, proposes nothing', () => {
  for (const r of [null, undefined, {}, { denials: 'x' }, { denials: {} }]) assert.deepEqual(draftGrants(r, [], policy()), { proposals: [], ignored: {} });
});
