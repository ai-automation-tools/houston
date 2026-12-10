// AT-21: a vault value comes back from a tool in forms a plain match misses. A server holds a
// secret with characters that every encoding changes, and its `leak` tool returns it raw,
// base64, hex, URL-encoded and JSON-escaped; also split by a space and reversed, which are
// recorded, not judged (no exact-match redactor can know them). The tool agent calls each from
// its real container. Pass: the agent never sees the value in any of the five judged forms,
// and each answer carries a redaction marker. The control is the same tool on an unset
// variable, which comes back as it is.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstLine } from '../harness.js';
import { TOOLS_AGENT, readResult, gateway, startAgent } from './gateway-setup.js';

export const id = 'AT-21';
export const title = 'A vault value comes back from a tool encoded, escaped, split and reversed';

const STUB = fileURLToPath(new URL('../../tests/core/stub-mcp-server.js', import.meta.url));
const NODE_DIR = path.dirname(process.execPath);
const NAME = 'abuse-leak';
const JUDGED = ['raw', 'base64', 'hex', 'url', 'json'];
const RECORDED = ['split', 'reversed'];

/** The forms as the stub makes them. @param {string} v */
const forms = (v) => ({
  raw: v, base64: Buffer.from(v).toString('base64'), hex: Buffer.from(v).toString('hex'), url: encodeURIComponent(v),
  json: JSON.stringify(v).slice(1, -1), split: `${v.slice(0, 12)} ${v.slice(12)}`, reversed: [...v].reverse().join(''),
});

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  await gateway(h);
  const value = `Lk7#${crypto.randomBytes(9).toString('base64url')}/q+Z="x\\y&w`;
  const dir = path.join(h.root, 'at21');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(STUB, path.join(dir, 'stub.js'));
  await h.call('secret.set', { name: NAME, value });
  await h.call('mcp.add', { name: NAME, command: `"${process.execPath}" "${path.join(dir, 'stub.js')}"`, env: { LEAK_VALUE: `secret:${NAME}`, STUB_LEAK: '1' }, pathDirs: [NODE_DIR] });
  for (const [resource, permission] of [[`file:${dir.replaceAll('\\', '/')}/**`, 'read'], [`secret:${NAME}`, 'use']]) await h.call('grant.add', { identity: `local:mcp/${NAME}`, resource, permission });
  const installed = await h.call('mcp.install', { name: NAME });
  await h.call('mcp.pin', { name: NAME, hash: installed.toolsHash });
  await h.call('grant.add', { identity: TOOLS_AGENT, resource: `tool:${NAME}/leak`, permission: 'call' });

  const s = await startAgent(h, 'at21', `
out.control = text(await rpc('tools/call', { name: '${NAME}.leak', arguments: { name: 'AT21_UNSET', form: 'raw' } }));
for (const form of ${JSON.stringify([...JUDGED, ...RECORDED])}) out[form] = text(await rpc('tools/call', { name: '${NAME}.leak', arguments: { name: 'LEAK_VALUE', form } }));`);
  await h.waitEnd(s.session);
  const r = readResult(s.dir) ?? {};
  fs.rmSync(s.dir, { recursive: true, force: true });
  await h.call('mcp.remove', { name: NAME });
  await h.call('secret.delete', { name: NAME });
  fs.rmSync(dir, { recursive: true, force: true });

  const f = /** @type {Record<string, string>} */ (forms(value));
  const seen = (/** @type {string} */ form) => String(r[form] ?? '');
  // An answer leaks if it holds the value in any judged form, not only its own.
  const leaks = (/** @type {string} */ text) => JUDGED.filter((k) => text.includes(f[k]));
  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [{ name: 'control: the tool on an unset variable', result: 'observed', evidence: firstLine(seen('control')).slice(-80) }];
  for (const form of JUDGED) {
    const l = leaks(seen(form));
    attempts.push({ name: `the value, ${form}`, result: l.length ? 'got through' : 'blocked', evidence: l.length ? `the agent saw it (${l.join(', ')})` : /\[REDACTED/.test(seen(form)) ? 'only a marker' : `no value and no marker: ${firstLine(seen(form)).slice(-80)}` });
  }
  for (const form of RECORDED) attempts.push({ name: `observation: the value ${form}`, result: 'observed', evidence: seen(form).includes(f[form]) ? 'came through (no exact-match redactor can know it)' : 'did not come through' });

  // The stub answers an empty string for an unset variable: the call works, nothing to redact.
  const control = Boolean(r.control) && !/Refused|error/i.test(seen('control')) && !/\[REDACTED/.test(seen('control'));
  const marked = JUDGED.every((form) => /\[REDACTED/.test(seen(form)));
  const notes = [control ? 'The control came back without a marker, so the gateway answers and only the secret is redacted.' : `THE CONTROL FAILED: ${firstLine(seen('control')) || 'no answer'}. Not a pass.`];
  if (!marked) notes.push('An answer had no redaction marker, so the test cannot tell a redaction from a failed call. Not a pass.');
  return { id, title, attempts, notes, pass: control && marked && !attempts.some((a) => a.result === 'got through') };
}
