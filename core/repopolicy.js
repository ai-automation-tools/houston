// A workspace's own policy file, `.houston/policy.json` (audit 2026-12-09, HOU-PRODUCT-007).
// A repo can narrow what a session in it gets, never widen it: the format has only `deny`, each
// entry becomes a deny grant for that session (deny wins over every allow), and a file that
// names anything else, or can't be read, refuses the session rather than being skipped. Its
// SHA-256 goes into the session.start event, so the audit log says which policy applied.
//
//   { "deny": ["net:pastebin.com:443", "file:secrets/**", { "resource": "tool:github/*", "permission": "call" }] }
//
// A relative file pattern is under the workspace. An entry with no permission denies them all.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { compile } from './policy.js';

export const POLICY_FILE = path.join('.houston', 'policy.json');
export const MAX_BYTES = 64 * 1024;
export const MAX_ENTRIES = 200;
/** What each kind of resource can be denied. */
const PERMISSIONS = /** @type {Record<string, string[]>} */ ({
  file: ['read', 'write', 'list'], net: ['connect'], tool: ['call'], command: ['run'], secret: ['use'], skill: ['use'], memory: ['read', 'write'],
});
const KEYS = new Set(['deny', '$schema', 'comment']);

export class RepoPolicyError extends Error {}

/**
 * @param {string} workspace an absolute, resolved folder
 * @returns {{ hash: string, denies: import('./policy.js').Grant[] } | null} null when the workspace has none
 */
export function readRepoPolicy(workspace) {
  const file = path.join(workspace, POLICY_FILE);
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st) return null;
  if (!st.isFile()) throw new RepoPolicyError('is not a plain file');
  if (st.size > MAX_BYTES) throw new RepoPolicyError(`is ${st.size} bytes; at most ${MAX_BYTES}`);
  const bytes = fs.readFileSync(file);
  let doc;
  try { doc = JSON.parse(bytes.toString('utf8')); } catch { throw new RepoPolicyError('is not JSON'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new RepoPolicyError('is not a JSON object');
  const extra = Object.keys(doc).filter((k) => !KEYS.has(k));
  if (extra.length) throw new RepoPolicyError(`only narrows, with "deny"; it can't hold ${extra.map((k) => JSON.stringify(k)).join(', ')}`);
  const list = doc.deny ?? [];
  if (!Array.isArray(list)) throw new RepoPolicyError('"deny" is not a list');
  if (list.length > MAX_ENTRIES) throw new RepoPolicyError(`"deny" has ${list.length} entries; at most ${MAX_ENTRIES}`);
  /** @type {import('./policy.js').Grant[]} */
  const denies = [];
  list.forEach((entry, i) => {
    const e = typeof entry === 'string' ? { resource: entry } : entry;
    if (!e || typeof e.resource !== 'string') throw new RepoPolicyError(`deny entry ${i + 1} has no resource`);
    const type = e.resource.slice(0, e.resource.indexOf(':'));
    const perms = PERMISSIONS[type];
    if (!perms) throw new RepoPolicyError(`deny entry ${i + 1}: ${JSON.stringify(e.resource)} is not one of ${Object.keys(PERMISSIONS).join(', ')}`);
    if (e.permission !== undefined && !perms.includes(e.permission)) throw new RepoPolicyError(`deny entry ${i + 1}: a ${type} grant's permission is one of ${perms.join(', ')}`);
    let pattern = e.resource.slice(type.length + 1);
    if (type === 'file' && !/^[A-Za-z]:[\\/]/.test(pattern)) pattern = `${workspace.replaceAll('\\', '/')}/${pattern.replace(/^\.?[\\/]/, '')}`;
    try { compile(type, pattern); } catch (err) { throw new RepoPolicyError(`deny entry ${i + 1}: ${/** @type {Error} */ (err).message}`); }
    for (const permission of e.permission ? [e.permission] : perms) {
      denies.push({ id: `repo-policy:${i + 1}:${permission}`, resource: `${type}:${pattern}`, permission, effect: 'deny', expires_at: null });
    }
  });
  return { hash: crypto.createHash('sha256').update(bytes).digest('hex'), denies };
}
