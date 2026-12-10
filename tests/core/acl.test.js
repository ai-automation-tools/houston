import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hasInherited, secureDirOnce } from '../../core/acl.js';

test('hasInherited spots an inherited entry in icacls output and nothing else', () => {
  assert.equal(hasInherited('C:\\x BUILTIN\\Users:(I)(OI)(CI)(M)\r\n    NT AUTHORITY\\SYSTEM:(I)(OI)(CI)(F)'), true);
  assert.equal(hasInherited('C:\\x S-1-5-21-1:(OI)(CI)(F)\r\n    NT AUTHORITY\\SYSTEM:(OI)(CI)(F)'), false);
});

test('secureDirOnce restricts a folder that inherits access, then leaves it alone', { skip: process.platform !== 'win32' && 'icacls is Windows only' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acl-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(secureDirOnce(dir), true);
  assert.equal(secureDirOnce(dir), false);
});
