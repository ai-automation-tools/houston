import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasInherited, secureDirOnce } from '../../core/acl.js';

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
