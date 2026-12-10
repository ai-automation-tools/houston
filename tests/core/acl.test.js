import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasInherited, secureDirOnce, secureRoots, trustedOwner } from '../../core/acl.js';

test('hasInherited spots an inherited entry in icacls output and nothing else', () => {
  assert.equal(hasInherited('C:\\x BUILTIN\\Users:(I)(OI)(CI)(M)\r\n    NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)'), true);
  assert.equal(hasInherited('C:\\x S-1-5-21-1:(OI)(CI)(F)\r\n    NT AUTHORITY\\SYSTEM:(OI)(CI)(F)'), false);
});

test('secureDirOnce restricts a folder only while it inherits access, and leaves nothing inherited', { skip: process.platform !== 'win32' && 'icacls is Windows only' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const acl = () => execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'icacls.exe'), [dir], { encoding: 'utf8' });
  // A dev machine's %TEMP% inherits; a CI runner's may not, so the first answer follows the folder.
  const before = hasInherited(acl());
  assert.equal(secureDirOnce(dir), before);
  assert.equal(hasInherited(acl()), false);
  assert.equal(secureDirOnce(dir), false);
});

test('a Core folder may be owned by the operator, SYSTEM or Administrators, nobody else (HOU-SEC-007)', () => {
  const me = 'S-1-5-21-1-2-3-1001';
  for (const o of [me, 'S-1-5-18', 'S-1-5-32-544']) assert.equal(trustedOwner(o, me), true, o);
  for (const o of ['S-1-5-21-1-2-3-1002', 'S-1-5-32-545', 'S-1-1-0', '']) assert.equal(trustedOwner(o, me), false, o);
});

test('secureRoots makes each folder and leaves it the operator\'s and SYSTEM\'s alone', { skip: process.platform !== 'win32' && 'icacls is Windows only' }, (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-roots-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dirs = [path.join(base, 'core'), path.join(base, 'core', 'sessions')];
  secureRoots(dirs);
  for (const d of dirs) {
    const acl = execFileSync('icacls', [d], { encoding: 'utf8' });
    assert.equal(hasInherited(acl), false, d);
    assert.doesNotMatch(acl, /BUILTIN\\Users|Everyone|Authenticated Users/, d);
  }
});
