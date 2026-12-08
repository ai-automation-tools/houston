// A learning run's findings as draft grants (`identity.learn`). The runner starts the identity's
// command in its container as usual, enforced the whole time, with Execution Containers'
// denial capture in `block` mode; its egress proxy refuses hosts as usual. This turns what was
// refused into proposals. Pure, and it grants nothing: the operator adds each one they accept
// through `grant.add`, where every check applies.
//
// What is never proposed: anything a global deny or the users folder covers (a grant can't
// open it, and launch.js refuses a folder that overlaps a global deny), anything one of the
// identity's own grants already decides (an explicit deny, an ask, or an allow; a write allow
// covers reads), a folder above a granted one, and denials that aren't a file or a host
// (registry keys, UI handles, capabilities).

import path from 'node:path';
import { PathError, canonicalPath, pathKey } from './paths.js';
import { decide } from './policy.js';

/** How many refused files a proposal names as its evidence. */
const EVIDENCE = 5;

/**
 * @typedef {{ resource: string, permission: 'read' | 'write' | 'connect', effect: 'allow', evidence: string[] }} Proposal
 * @typedef {{ resource?: unknown, resourceType?: unknown, accessType?: unknown }} Denial  one entry of MXC's report
 */

/**
 * The folder a grant for one refused file opens. A program under Program Files gets its own
 * top folder, since it reads the rest of its files next and a run in block mode stops at the
 * first refusal; any other file gets its own folder. A file at a drive's root gets none: the
 * file itself is proposed, never a whole drive.
 * ponytail: two rules from S1's hand-found list; add one when a learning run keeps proposing
 * the subfolders of one program elsewhere (a `C:\Python312\Lib` after `C:\Python312`).
 * @param {string} file canonical
 * @returns {string | null}
 */
export function grantFolder(file) {
  const program = /^([A-Z]:\/Program Files(?: \(x86\))?\/[^/]+)\//i.exec(file);
  if (program) return program[1];
  const dir = path.posix.dirname(file);
  return dir.length <= 3 ? null : dir;
}

/** @param {string} key @param {string} parent pathKey of a folder */
const within = (key, parent) => key === parent || key.startsWith(parent.endsWith('/') ? parent : `${parent}/`);

/**
 * @param {{ denials?: Denial[] } | null | undefined} report  the captureDenials document, or null when there is none
 * @param {string[]} hosts  `host:port` the egress proxy refused
 * @param {{ grants: import('./policy.js').Grant[], globals?: import('./policy.js').GlobalDeny[], denied?: string[], policyVersion?: string }} policy
 *   the identity's grants as the run started, the global denies, and folders every container denies (the users folder)
 * @returns {{ proposals: Proposal[], ignored: Record<string, number> }} ignored: how many denials were left out, by why
 */
export function draftGrants(report, hosts, { grants, globals = [], denied = [], policyVersion = 'learn' }) {
  /** @type {Record<string, number>} */
  const ignored = {};
  const skip = (/** @type {string} */ why) => { ignored[why] = (ignored[why] ?? 0) + 1; };
  /** @param {string} action @param {string} type @param {string} id */
  const now = (action, type, id) => decide({ principal: { type: 'Identity', id: 'learning' }, action, resource: { type, id }, context: { attended: false } }, { grants, globals, policyVersion });
  const closed = [
    ...globals.flatMap((g) => { const m = /^file:(.+)\/\*\*$/.exec(g.resource); return m ? [pathKey(m[1])] : []; }),
    ...denied.flatMap((d) => { try { return [pathKey(canonicalPath(d))]; } catch { return []; } }),
  ];
  // The folders the identity's file allows open, as `dir/**` or an exact path compiles (runner.js).
  const opened = grants.flatMap((g) => {
    if (g.effect !== 'allow' || !g.resource.startsWith('file:')) return [];
    const p = g.resource.slice(5).replace(/\/\*\*$/, '');
    try { return p.includes('*') ? [] : [pathKey(p)]; } catch { return []; }
  });
  /** @type {Map<string, Proposal>} */
  const drafts = new Map();

  for (const d of Array.isArray(report?.denials) ? report.denials : []) {
    if (d?.resourceType !== 'file') { skip(`${typeof d?.resourceType === 'string' ? d.resourceType : 'unknown'} denials`); continue; }
    let file;
    try { file = canonicalPath(String(d.resource)); } catch (e) {
      if (!(e instanceof PathError)) throw e;
      skip('paths refused by the path rules'); continue;
    }
    const permission = /write|delete|create|append/i.test(String(d.accessType)) ? 'write' : 'read';
    // A program reads the folders above its own (Node and Git lstat each one); the launch's enumerate gives their names.
    const fileKey = pathKey(file);
    if (opened.some((o) => o !== fileKey && within(o, fileKey))) { skip('folders above a granted one'); continue; }
    const folder = grantFolder(file) ?? file;
    const key = pathKey(folder);
    if (closed.some((c) => within(key, c) || within(c, key))) { skip('under a global deny or the users folder'); continue; }
    const decided = now(`file.${permission}`, 'File', file);
    // The capture also reports refusals inside a granted folder (S1's commands pass with them), and a container grants
    // read with write, so either allow counts as granted.
    if (decided.decision === 'allow' || (permission === 'read' && now('file.write', 'File', file).decision === 'allow')) { skip('already granted'); continue; }
    if (decided.determining_policies.length) { skip('decided by one of its grants'); continue; }
    const resource = `file:${folder === file ? file : `${folder}/**`}`;
    const had = drafts.get(key);
    if (had) {
      if (permission === 'write') had.permission = 'write';
      if (had.evidence.length < EVIDENCE && !had.evidence.includes(file)) had.evidence.push(file);
    } else drafts.set(key, { resource, permission, effect: 'allow', evidence: [file] });
  }

  for (const h of new Set(hosts)) {
    if (!/^[^:\s]+:[0-9]{1,5}$/.test(h)) { skip('hosts no grant can name'); continue; }
    const decided = now('net.connect', 'Host', h);
    // Allowed and still refused: the proxy sends nowhere but public addresses, whatever the grants.
    if (decided.decision === 'allow') { skip('already granted'); continue; }
    if (decided.determining_policies.length) { skip('decided by one of its grants'); continue; }
    const resource = `net:${h.toLowerCase()}`;
    if (!drafts.has(resource)) drafts.set(resource, { resource, permission: 'connect', effect: 'allow', evidence: [h] });
  }
  return { proposals: [...drafts.values()], ignored };
}
