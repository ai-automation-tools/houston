// The Agents tab's logic: which identities it lists and what each row offers. The Core decides
// what a session may do; this only shapes what the window shows and asks for. No Node imports:
// the browser demo loads it too. The toolchain PATH rule is main's, in toolchain.js.

import { reviewState } from './identities.js';

/**
 * What an identity with no backend runs: a plain contained shell. Fixed here, so no IPC message
 * names a command (the same rule as shells.js).
 */
export const SHELL_COMMAND = 'cmd.exe /d /q /k';

/**
 * @typedef {{ id: string, kind: string, displayName: string, backend: string | null, status: string, containment: string, reviewBy?: string | null }} Identity
 * @typedef {{ id: string, identity: string, workspace: string, startedAt: string, parent?: string | null, endsAt?: string }} Session
 * @typedef {Session & { depth: number }} SubSession a sub-agent's session, depth 1 under the row's own
 * @typedef {Session & { children: SubSession[] }} RowSession
 * @typedef {{ name: string, displayName: string, installed: boolean, signIn: string }} Backend
 * label: what it runs, without the broad-access warning, which the row shows as its own badge (HOU-UX-005)
 * @typedef {{ id: string, name: string, status: string, what: string, label: string, canStart: boolean, why: string, signIn: string, sessions: RowSession[], review: string, overdue: boolean, broad: boolean }} AgentRow
 */

/**
 * The Start button's tooltip: what starting it means, which for a broad-access identity is no container at all.
 * @param {{ name: string, broad: boolean }} r an agentRows row
 * @param {string} folder where the session starts
 */
export function startTitle(r, folder) {
  return r.broad ? `Start ${r.name} with BROAD ACCESS: it runs on this PC with your own permissions, in ${folder}. Nothing contains it.`
    : `Start ${r.name} contained: it reaches only what its grants allow, in ${folder}`;
}

/** "1 running session", "2 running sessions". @param {number} n */
const runningSessions = (n) => `${n} running session${n === 1 ? '' : 's'}`;

/**
 * What Suspend and Retire do to this row, said before the click: how many sessions end (HOU-UX-005).
 * @param {{ name: string, sessions: unknown[] }} r an agentRows row
 * @returns {{ suspend: string, retire: string, retireAsk: string }} the tooltips, and the sentence Retire asks in
 */
export function lifecycleText(r) {
  const n = r.sessions.length;
  return {
    suspend: n ? `Refuse new sessions and end its ${runningSessions(n)}; Activate undoes it` : 'Refuse new sessions; Activate undoes it',
    retire: n ? `Final: ends its ${runningSessions(n)}, and it can never start again` : 'Final: it can never start again, and its id is never reused',
    retireAsk: n ? `Retire ${r.name}? Final: ends ${runningSessions(n)} and the id is never reused.`
      : `Retire ${r.name}? Final: it can never start again and its id is never reused.`,
  };
}

/** How many sessions run across these rows, sub-agents' included. @param {AgentRow[]} rows */
export const runningCount = (rows) => rows.reduce((n, r) => n + r.sessions.reduce((m, s) => m + 1 + s.children.length, 0), 0);

/** Deeper than the runner lets sub-agents nest, so a loop in the data can't hang the tab. */
const MAX_NEST = 8;

/**
 * Every session started under one, depth first, each with how deep it sits (1: started by it).
 * @param {Session[]} sessions @param {string} id @param {number} [depth]
 * @returns {SubSession[]}
 */
function descendants(sessions, id, depth = 1) {
  if (depth > MAX_NEST) return [];
  return sessions.filter((s) => s.parent === id).flatMap((c) => [{ ...c, depth }, ...descendants(sessions, c.id, depth + 1)]);
}

/** The kinds a person starts from the Agents tab; an MCP server's or a sub-agent's identity isn't one (HOU-SEC-022, the display part). */
export const STARTABLE_KINDS = Object.freeze(['ai-agent', 'service-account']);

/**
 * One row per identity that could run: an agent or service account, not retired. Active ones first, then
 * by name. A row can start a session when the identity is active, contained, and its backend
 * (if any) is installed; otherwise `why` says what's missing. A broad-access (unconfined) identity starts
 * too, on the host, and its row says so (`broad`).
 *
 * @param {Identity[]} identities
 * @param {Session[]} sessions running now
 * @param {Backend[]} backends
 * @param {number} [now]
 * @returns {AgentRow[]}
 */
export function agentRows(identities, sessions, backends, now = Date.now()) {
  return identities
    .filter((i) => STARTABLE_KINDS.includes(i.kind) && i.status !== 'retired')
    .map((i) => {
      const b = i.backend ? backends.find((x) => x.name === i.backend) : null;
      const why = i.status !== 'active' ? `${i.status}: activate it to start a session`
        : i.containment === 'restricted-token' ? 'runs restricted-token, which this build can\'t start yet'
          : i.backend && !b ? `unknown backend ${i.backend}`
            : b && !b.installed ? `${b.displayName} is not installed`
              : '';
      return {
        id: i.id, name: i.displayName, status: i.status,
        what: i.containment === 'unconfined' ? `⚠ broad access, unconfined · ${b ? b.displayName : i.backend ?? 'shell'}` : b ? b.displayName : i.backend ?? 'contained shell',
        label: b ? b.displayName : i.backend ?? (i.containment === 'unconfined' ? 'shell' : 'contained shell'),
        broad: i.containment === 'unconfined',
        canStart: !why, why, signIn: b?.signIn ?? '',
        // Its sub-agents' sessions sit under the session that started them (HOU-AIMCP-011).
        sessions: sessions.filter((s) => s.identity === i.id).map((s) => ({ ...s, children: descendants(sessions, s.id) })),
        review: reviewState(i, now).text, overdue: reviewState(i, now).state === 'overdue',
      };
    })
    .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || a.name.localeCompare(b.name));
}

/**
 * @typedef {{ resource: string, permission: string, effect: 'allow', words: string }} PlannedGrant
 * @typedef {{ id: string, displayName: string, backend: string | null, grants: PlannedGrant[], signIn: string }} AgentPlan
 */

/**
 * Starting points for New agent (audit 2026-12-09, HOU-PRODUCT-007): what a kind of project needs
 * past its folder and its CLI's own hosts. With the two CLIs, a Node or Python agent for Claude
 * Code or Codex. A repo narrows any of them further with its own .houston/policy.json.
 */
export const STARTERS = /** @type {const} */ ([
  { id: '', label: 'Folder only', hosts: [], why: '' },
  { id: 'node', label: 'Node project (adds the npm registry)', hosts: ['registry.npmjs.org:443'], why: 'npm installs' },
  { id: 'python', label: 'Python project (adds PyPI)', hosts: ['pypi.org:443', 'files.pythonhosted.org:443'], why: 'pip installs' },
]);

/**
 * What the New agent dialog will create (HOU-UX-001): an identity, its grants in plain words, and
 * its first sign-in. A write grant on the folder and nothing else, plus its backend's own hosts so
 * the CLI can reach its model; a plain shell gets no network. Throws the reason a field is wrong.
 * @param {{ name: unknown, folder: unknown, backend: unknown, starter?: unknown }} input  starter: one of STARTERS' ids
 * @param {(Backend & { hosts?: string[] })[]} backends backend.list's answer
 * @param {string[]} [taken] ids already used; an id is never reused
 * @returns {AgentPlan}
 */
export function newAgentPlan({ name, folder, backend, starter = '' }, backends, taken = []) {
  const displayName = typeof name === 'string' ? name.trim() : '';
  if (!displayName || displayName.length > 60) throw new Error('Give it a name, up to 60 characters.');
  const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  if (!slug) throw new Error('The name needs a letter or a digit.');
  let id = `local:${slug}`;
  for (let n = 2; taken.includes(id); n++) id = `local:${slug}-${n}`;
  if (typeof folder !== 'string' || !/^[A-Za-z]:[\\/]/.test(folder)) throw new Error('Choose the folder it may work in.');
  const dir = folder.replaceAll('\\', '/').replace(/\/+$/, '');
  const b = backend ? backends.find((x) => x.name === backend) : null;
  if (backend && !b) throw new Error(`Unknown backend: ${String(backend)}`);
  if (b && !b.installed) throw new Error(`${b.displayName} isn't installed on this PC.`);
  /** @type {PlannedGrant[]} */
  const grants = [{ resource: `file:${dir}/**`, permission: 'write', effect: 'allow', words: `Read and change files in ${dir}, and nowhere else` }];
  for (const h of b?.hosts ?? []) grants.push({ resource: `net:${h}`, permission: 'connect', effect: 'allow', words: `Reach ${h.replace(/:443$/, '')} (${b?.displayName}'s model and sign-in)` });
  const kit = STARTERS.find((x) => x.id === (starter ?? ''));
  if (!kit) throw new Error(`Unknown starter: ${String(starter)}`);
  for (const h of kit.hosts) grants.push({ resource: `net:${h}`, permission: 'connect', effect: 'allow', words: `Reach ${h.replace(/:443$/, '')} (${kit.why})` });
  return { id, displayName, backend: b ? b.name : null, grants, signIn: b?.signIn ?? '' };
}
