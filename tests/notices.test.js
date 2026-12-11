// THIRD_PARTY_NOTICES.txt lists every production package with its licence (HOU-RELEASE-008).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { notices } from '../scripts/third-party-notices.mjs';

const lock = createRequire(import.meta.url)('../package-lock.json');

test('the notices name every production package and carry a licence for each', () => {
  const text = notices();
  const prod = Object.entries(lock.packages).filter(([k, p]) => k && !p.dev && !p.optional);
  assert.ok(prod.length > 0);
  assert.match(text, new RegExp(`the ${prod.length} packages below`));
  for (const [key, p] of prod) {
    const name = key.split('node_modules/').pop();
    assert.ok(text.includes(`${name} ${p.version} (`), `${name} ${p.version} is listed`);
  }
  // node-pty is MIT and ships its licence file: its text is in, not just its name.
  assert.match(text, /Permission is hereby granted, free of charge/);
});
