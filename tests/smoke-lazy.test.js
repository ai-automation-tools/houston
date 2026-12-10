import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('nothing in src/main imports the smoke harness statically; main.js loads it only for a smoke run (HOU-ARCH-002)', () => {
  const dir = path.join(import.meta.dirname, '..', 'src', 'main');
  const files = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(m?js|cjs)$/.test(String(f)));
  const offenders = files.filter((f) => /^\s*import\s[^;]*from\s+['"]\.\/smoke\.js['"]/m.test(fs.readFileSync(path.join(dir, String(f)), 'utf8')));
  assert.deepEqual(offenders, []);
});
