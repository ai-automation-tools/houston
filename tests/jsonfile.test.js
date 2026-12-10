import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonFile } from '../src/main/jsonfile.js';

test('an unreadable JSON file is kept aside, not overwritten later; a missing one is just the fallback (HOU-QUALITY-001)', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-json-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'workspaces.json');
  const bad = [];
  const onBad = (err, keptAs) => bad.push(keptAs);

  assert.deepEqual(readJsonFile(file, { d: 1 }, onBad), { d: 1 });
  assert.deepEqual(bad, [], 'missing is not an error');

  fs.writeFileSync(file, '{"ok":true}');
  assert.deepEqual(readJsonFile(file, {}, onBad), { ok: true });

  fs.writeFileSync(file, '{bad');
  assert.deepEqual(readJsonFile(file, { d: 1 }, onBad), { d: 1 });
  assert.equal(bad.length, 1);
  assert.match(path.basename(bad[0]), /^workspaces\.json\.bad-\d{4}-/);
  assert.equal(fs.readFileSync(bad[0], 'utf8'), '{bad', 'the original bytes');
  assert.equal(fs.existsSync(file), false);
});
