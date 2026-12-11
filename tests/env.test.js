import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { childEnv, loadEnv } from '../src/main/env.js';

test('loadEnv reads .env and lets the real environment win', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'acc-env-')), '.env');
  fs.writeFileSync(file, '# comment\nACC_CHAT_MODEL=from-file\nACC_CHAT_API_KEY="k"\n');
  assert.deepEqual(loadEnv(file, { ACC_CHAT_MODEL: 'from-env' }), { ACC_CHAT_MODEL: 'from-env', ACC_CHAT_API_KEY: 'k' });
});

test('loadEnv without a .env is just the environment', () => {
  assert.deepEqual(loadEnv(path.join(os.tmpdir(), 'acc-env-missing', '.env'), { A: '1' }), { A: '1' });
});

test('childEnv drops the chat key under either name and any casing, keeps the rest, and adds extra', () => {
  const base = { Path: 'C:/Windows', SystemRoot: 'C:/Windows', ACC_CHAT_API_KEY: 'sentinel-1', ANTHROPIC_API_KEY: 'sentinel-2', anthropic_api_key: 'sentinel-3', ACC_CHAT_MODEL: 'm' };
  const out = childEnv(base, { ACC_MCP_TOKEN: 't' });
  assert.deepEqual(out, { Path: 'C:/Windows', SystemRoot: 'C:/Windows', ACC_CHAT_MODEL: 'm', ACC_MCP_TOKEN: 't' });
  assert.equal(JSON.stringify(out).includes('sentinel'), false);
  assert.equal('ACC_CHAT_API_KEY' in base, true, 'base untouched');
});

test('each renamed variable is read under its old ACC_ name too, with a warning, and the new name wins (HOU-DEVEX-002)', async () => {
  const { RENAMED, withAliases } = await import('../src/main/env.js');
  for (const n of RENAMED) {
    const warned = [];
    assert.equal(withAliases({ [`ACC_${n}`]: 'old' }, (m) => warned.push(m))[`HOUSTON_${n}`], 'old', n);
    assert.match(warned[0], new RegExp(`ACC_${n} is now HOUSTON_${n}`));
    assert.equal(withAliases({ [`ACC_${n}`]: 'old', [`HOUSTON_${n}`]: 'new' })[`HOUSTON_${n}`], 'new', n);
    assert.deepEqual(withAliases({ [`HOUSTON_${n}`]: 'new' }, () => assert.fail('no warning for the new name')), { [`HOUSTON_${n}`]: 'new' });
  }
});

test('the chat key is kept from children under its new name as well as its old one', () => {
  assert.deepEqual(childEnv({ HOUSTON_CHAT_API_KEY: 'a', acc_chat_api_key: 'b', X: '1' }), { X: '1' });
});
