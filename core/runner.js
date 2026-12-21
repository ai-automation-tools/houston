// The runner: turns one identity's grants into a container, starts it on a pseudo-terminal,
// and ends it by closing the container. Every start, refusal and end is an audit event.
//
// A session runs on a copy of its grants as they were at start, under the policy version recorded
// in session.start; a grant removed or a deny added since is applied too (decideLive), a grant added
// waits for the next session.

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKENDS, BackendError, checkBackend, gatewayArgs, listBackends, quote, resolveBackend, sessionProfile } from './backends.js';

/** A backend's way to use a local runtime, if it has one. @param {string} name */
const BACKEND_LOCAL = (name) => (Object.hasOwn(BACKENDS, name) ? BACKENDS[/** @type {keyof typeof BACKENDS} */ (name)].localModel ?? null : null);
import { startEgressProxy } from './egress.js';
import { RELAY, relay } from './runtimes.js';
import { spawnHostPty } from './hostpty.js';
import { systemEnv } from './launch.js';
import { LaunchError, launchFailure, launchRequest, policyFailures, policyRefusals } from './launch.js';
import { PathError, canonicalPath, pathKey, resolvePath } from './paths.js';
import { decide, decideLive, globalDenies, policyVersion } from './policy.js';
import { draftGrants } from './learn.js';
import { readRepoPolicy } from './repopolicy.js';

export class RunnerError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'RunnerError';
  }
}

/** @param {string} p canonical @returns {string} */
const win = (p) => p.replaceAll('/', '\\');

/**
 * The container name a session runs under: its id's 32 hex digits, the SDK's own format.
 * A restarted Core finds a dead Core's containers by it.
 * @param {string} sessionId
 */
export const containerName = (sessionId) => sessionId.replaceAll('-', '');
/** How long Stop All waits on one session's terminal before it ends the container's broker (SEC-10 wants all of it under 5 s). */
export const STOP_DEADLINE_MS = 3000;

/**
 * @typedef {import('./policy.js').Grant} Grant
 * @typedef {{ readwrite: string[], readonly: string[], denied: string[], net: Grant[], skipped: { id: string, reason: string }[] }} Compiled
 */

/**
 * Compile file grants to container folders. A container can only grant or deny whole files
 * and folders, so:
 *
 * - `allow` + `write` -> read-write (a container can't separate write from read);
 *   `allow` + `read` -> read-only.
 * - `dir/**` compiles to `dir`, an exact path to itself. Any other wildcard can't be
 *   compiled: an allow is skipped (less access), a deny refuses the launch.
 * - `ask` is skipped: nobody can answer inside a container, so it is not granted.
 * - `list` is skipped: the launch defaults' enumerate already covers names.
 * - `net:` allow grants are kept for the egress proxy. Tool, command, secret and session
 *   grants are the gateway's, not the container's.
 *
 * @param {Grant[]} grants
 * @param {Date} [now]
 * @returns {Compiled}
 * @throws {RunnerError} when a deny can't be compiled, because the container would not enforce it
 */
export function compileGrants(grants, now = new Date()) {
  /** @type {Compiled} */
  const out = { readwrite: [], readonly: [], denied: [], net: [], skipped: [] };
  for (const g of grants) {
    const expired = g.expires_at != null && !(Date.parse(g.expires_at) > now.getTime());
    if (g.effect !== 'deny' && expired) { out.skipped.push({ id: g.id, reason: 'expired' }); continue; }
    if (g.effect === 'deny' && g.expires_at != null && Date.parse(g.expires_at) <= now.getTime()) continue;
    if (g.resource.startsWith('net:')) { if (g.effect === 'allow') out.net.push(g); continue; }
    if (!g.resource.startsWith('file:')) continue;

    const pattern = g.resource.slice(5).replace(/[\\/]\*\*$/, '');
    let folder;
    try {
      if (pattern.includes('*')) throw new PathError('only dir/** or an exact path compiles to a container');
      folder = canonicalPath(pattern);
    } catch (e) {
      const why = /** @type {Error} */ (e).message;
      if (g.effect === 'deny') throw new RunnerError(`deny grant ${g.id} (${g.resource}) can't be enforced by the container: ${why}`);
      out.skipped.push({ id: g.id, reason: why });
      continue;
    }
    if (g.effect === 'deny') out.denied.push(folder);
    else if (g.effect === 'ask') out.skipped.push({ id: g.id, reason: 'ask is not granted inside a container' });
    else if (g.permission === 'write') out.readwrite.push(folder);
    else if (g.permission === 'read') out.readonly.push(folder);
    else out.skipped.push({ id: g.id, reason: `${g.permission} grants are not compiled` });
  }
  return out;
}

/**
 * @typedef {object} RunnerOptions
 * @property {import('node:sqlite').DatabaseSync} db
 * @property {ReturnType<typeof import('./audit.js').openAudit>} audit
 * @property {string} coreDir the Core's data folder, denied to every session
 * @property {string} tempRoot where session temp folders go; outside the user profile
 * @property {string} [agentsRoot] where each identity's CLI home goes (backends.js); required to start a backend identity
 * @property {string} [home]
 * @property {import('./backends.js').Where} [where] the operator's folders, to find backend programs; defaults from the environment
 * @property {(p: string) => boolean} [isFile] for tests
 * @property {ReturnType<typeof import('./approvals.js').createApprovals>} [approvals] where an `ask` waits; without it, `ask` is deny
 * @property {Pick<ReturnType<typeof import('./skills.js').createSkills>, 'forSession' | 'link'> & Partial<Pick<ReturnType<typeof import('./skills.js').createSkills>, 'snapshot'>>} [skills] installed skills (H6); each attached one is mounted read-only
 * @property {{ forSession: ReturnType<typeof import('./gateway.js').createGateway>['forSession'] }} [gateway] the MCP gateway; every session then gets one on its proxy port
 * @property {{ spawnWithPty: Function }} [sdk] defaults to @microsoft/mxc-sdk/v1
 * @property {(o: { command: string, cwd: string, env: Record<string, string>, size?: { rows: number, columns: number } }) => Promise<any>} [hostPty]
 *   a broad-access (unconfined) identity's terminal on the host; defaults to hostpty.js
 * @property {() => Date} [now]
 * @property {(name: string) => Promise<import('./backends.js').BackendCheck>} [backendCheck] a backend's version and flag contract (backends.js checkBackend)
 * @property {{ sessions: number, children: number, childrenPerHour: number }} [limits] the session caps (SESSION_LIMITS, HOU-SEC-017)
 *
 * @typedef {object} StartSpec
 * @property {string} identity  e.g. 'local:dev-codex'
 * @property {string} workspace  the identity must hold an allow write grant on it
 * @property {string} [command] required unless the identity has a backend, whose manifest sets it
 * @property {boolean} [attended]
 * @property {{ readonly?: string[], pathDirs?: string[], env?: Record<string, string> }} [program]  toolchain folders and environment; a backend's manifest adds its own
 * @property {{ rows: number, columns: number }} [size]
 * @property {number} [timeoutMs]  the container is ended after this long (a standing grant's budget); a day by default
 * @property {string} [standingGrant]  the standing grant it runs under (standing.js), recorded on the session
 * @property {string} [prompt]  for a backend identity: run this prompt unattended (the manifest's headless start) instead of the CLI
 * @property {{ id: string, name: string, port: number, model: string, apis: Record<string, boolean> }} [runtime]  a local model runtime (runtimes.js)
 *   for its agent CLI, reached through the session's proxy at /runtime/; the identity needs a net:127.0.0.1:<port> connect grant
 * @property {string} [parentSession]  a sub-agent's parent (delegate.js): it must be running; the child gets the parent's program
 *   folders and its CLI home, ends no later than the parent, and is stopped when the parent ends. Depth is capped at MAX_DEPTH
 * @property {boolean} [learn]  a learning run (`identity.learn`): contained and enforced as any session, with the container's
 *   denial capture on in `block` mode and a proxy that refuses every host no grant allows. Its `done` also gives the draft grants
 *   (learn.js), each written as a `grant.proposed` event. Nothing is granted.
 */

/** How deep sub-agents nest: a child (1) and a grandchild (2), no further (H5). */
export const MAX_DEPTH = 2;

/** The containment rung this runner starts sessions on, and the only one: no fallback rung (ADR-004, amended 2026-11-22). */
export const CONTAINMENT = 'container';

/** How many sessions run at once, and how many sub-agents one session may run at once and start an hour (HOU-SEC-017). */
export const SESSION_LIMITS = Object.freeze({ sessions: 8, children: 4, childrenPerHour: 20 });
const HOUR_MS = 60 * 60_000;

/**
 * Why a start would pass a limit, or null.
 * @param {{ running: number, children: number, childrenLastHour: number, child: boolean }} now
 * @param {{ sessions: number, children: number, childrenPerHour: number }} limits
 */
export function capRefusal({ running, children, childrenLastHour, child }, limits) {
  if (running >= limits.sessions) return `at most ${limits.sessions} sessions run at once; stop one first`;
  if (child && children >= limits.children) return `a session runs at most ${limits.children} sub-agents at once`;
  if (child && childrenLastHour >= limits.childrenPerHour) return `a session starts at most ${limits.childrenPerHour} sub-agents an hour`;
  return null;
}

/**
 * Can this machine run a container? The SDK's probe asks Windows without making one, so the
 * Core can say so at status time instead of at the first session.start (HOU-DOCS-007).
 * @param {() => Promise<{ probe: () => { tier?: string, error?: string } }>} [load]
 * @returns {Promise<{ ok: true, tier: string } | { ok: false, error: string }>}
 */
export async function containmentCheck(load = () => import('@microsoft/mxc-sdk/v1')) {
  if (process.platform !== 'win32') return { ok: false, error: 'Windows only' };
  try {
    const out = (await load()).probe();
    return out.tier ? { ok: true, tier: out.tier } : { ok: false, error: out.error ?? 'no container tier on this machine' };
  } catch (e) {
    return { ok: false, error: /** @type {Error} */ (e).message };
  }
}

/** @param {RunnerOptions} opts */
export function createRunner({
  db, audit, coreDir, tempRoot, agentsRoot, home = os.homedir(), sdk, now = () => new Date(), isFile, approvals, gateway, skills, hostPty = spawnHostPty,
  where = { home, appData: process.env.APPDATA ?? path.win32.join(home, 'AppData', 'Roaming'), PATH: process.env.PATH ?? '' },
  brokers = listBrokers, kill = (/** @type {number} */ pid) => process.kill(pid), stopDeadlineMs = STOP_DEADLINE_MS,
  backendCheck = (name) => checkBackend(name, where, { isFile }), limits = SESSION_LIMITS,
}) {
  const globals = globalDenies({ home, coreDir });
  /** @type {Map<string, Session>} */
  const live = new Map();
  const root = canonicalPath(tempRoot);

  /**
   * @typedef {{ id: string, identity: string, workspace: string, startedAt: string, standingGrant: string | null, parent: string | null, depth: number, endsAt: number, homeIdentity: string, program: { readonly?: string[], pathDirs?: string[], env?: Record<string, string> }, input: import('node:stream').Writable, output: import('node:stream').Readable, resize: (size: { rows: number, columns: number }) => void, stop: () => Promise<{ reason: string }>, done: Promise<{ reason: string, exitCode: number | null }> }} Session
   */

  /** @param {string} id */
  const containmentOf = (id) => /** @type {any} */ (db.prepare('SELECT containment FROM identities WHERE id = ?').get(id))?.containment ?? 'container';
  /** @param {string} type @param {string} identity @param {string} sessionId @param {object} decision @param {object} [extra] */
  const event = (type, identity, sessionId, decision, extra = {}) => audit.append({
    type, action: type, identity: { subject: identity, containment: containmentOf(identity) }, session_id: sessionId,
    resource: { type: 'Session', id: sessionId }, decision, ...extra,
  });

  // Starts under way, each holding a slot until it's live or refused, and when each parent started its sub-agents.
  /** @type {{ parent: string | null }[]} */
  const starting = [];
  /** @type {Map<string, number[]>} */
  const spawned = new Map();

  /**
   * Start a session, within the limits (HOU-SEC-017).
   * @param {StartSpec} spec
   * @returns {Promise<Session>}
   */
  async function start(spec) {
    const parent = spec.parentSession ?? null;
    const t = now().getTime();
    const recent = parent ? (spawned.get(parent) ?? []).filter((x) => t - x < HOUR_MS) : [];
    const reason = capRefusal({
      running: live.size + starting.length,
      children: [...live.values(), ...starting].filter((s) => parent && s.parent === parent).length,
      childrenLastHour: recent.length, child: parent !== null,
    }, limits);
    if (reason) {
      event('session.start', String(spec.identity), crypto.randomUUID(), { result: 'deny', policy_version: policyVersion(db, globals), reasons: [reason] });
      throw new RunnerError(reason);
    }
    const slot = { parent };
    starting.push(slot);
    if (parent) spawned.set(parent, [...recent, t]);
    try {
      return await startSession(spec);
    } finally {
      starting.splice(starting.indexOf(slot), 1);
    }
  }

  /**
   * Start a contained session.
   * @param {StartSpec} spec
   * @returns {Promise<Session>}
   * @throws {RunnerError} with a session.start deny event written first
   */
  async function startSession({ identity, workspace, command, attended = true, program = {}, size, timeoutMs = 24 * 60 * 60_000, standingGrant, prompt, parentSession, runtime, learn = false }) {
    if (typeof identity !== 'string' || !identity) throw new RunnerError('identity is an id like local:dev-codex');
    const id = crypto.randomUUID();
    const version = policyVersion(db, globals);
    const refuse = (/** @type {string} */ reason) => {
      event('session.start', String(identity), id, { result: 'deny', policy_version: version, reasons: [reason] });
      return new RunnerError(reason);
    };
    // A sub-agent: under a running parent, no deeper than MAX_DEPTH, ending no later than it, with its toolchain and CLI home.
    const up = parentSession === undefined ? null : live.get(parentSession);
    if (parentSession !== undefined) {
      if (!up) throw refuse('the parent session is not running');
      if (up.depth + 1 > MAX_DEPTH) throw refuse(`sub-agents nest at most ${MAX_DEPTH} deep`);
      timeoutMs = Math.min(timeoutMs, up.endsAt - now().getTime());
      if (timeoutMs < 1000) throw refuse('the parent session ends too soon to start a sub-agent');
      program = up.program;
    }
    const homeIdentity = up ? up.homeIdentity : identity;

    const who = /** @type {any} */ (db.prepare('SELECT kind, status, containment, expires_at, backend, profile_id FROM identities WHERE id = ?').get(identity));
    if (!who) throw refuse('unknown identity');
    // Only an agent or a service account runs as a session of its own (HOU-AIMCP-011): an MCP server's identity is
    // that server's, run by the gateway, the operator is the person, and a sub-agent starts only under its parent.
    if (who.kind === 'mcp-server') throw refuse('an MCP server\'s identity runs only as that server, through the gateway');
    if (who.kind === 'operator') throw refuse('the operator is you; start an agent identity instead');
    if (who.kind === 'sub-agent' && parentSession === undefined) throw refuse('a sub-agent starts only under its parent session (harness.delegate)');
    if (who.status !== 'active') throw refuse(`the identity is ${who.status}`);
    if (who.expires_at != null && !(Date.parse(who.expires_at) > now().getTime())) throw refuse('the identity has expired');
    if (who.containment === 'restricted-token') throw refuse('the restricted-token rung is not built yet (H7)');
    // A broad-access identity (H5): on the host, unconfined. Its grants don't bind it; the gateway, its token and the audit log still apply.
    const unconfined = who.containment === 'unconfined';
    if (learn && unconfined) throw refuse('a learning run watches a container, and a broad-access identity runs in none');

    // A backend identity runs its manifest's command, with its CLI home; anything else names its command.
    let backend = null;
    /** @type {import('./backends.js').BackendCheck | null} */
    let backendVersion = null;
    if (who.backend != null) {
      if (command !== undefined) throw refuse(`the ${who.backend} backend's manifest sets the command`);
      if (!agentsRoot) throw refuse('this runner has no agents folder for backend homes');
      // A sub-agent uses its root agent's CLI home: the sign-in is there, and the child is that agent's delegate.
      try { backend = resolveBackend(who.backend, { identity: homeIdentity, agentsRoot, where, isFile, prompt }); } catch (e) {
        if (e instanceof BackendError) throw refuse(e.message);
        throw e;
      }
      command = [backend.command, backend.tail].filter(Boolean).join(' ');
      // The CLI's version and whether it still lists the flags this start relies on (HOU-AIMCP-003); read once per program file.
      backendVersion = await backendCheck(who.backend);
      // Nobody watches an unattended run, so a known break stops it here, with the reason, rather than as a usage error in its transcript.
      if (prompt !== undefined && backendVersion.missing.length) throw refuse(`backend contract failed: ${BACKENDS[who.backend].displayName} ${backendVersion.version ?? ''} no longer lists ${backendVersion.missing.join(', ')}`);
    } else if (prompt !== undefined) throw refuse('a prompt is for an identity with a backend; this one names its command');
    else if (typeof command !== 'string' || !command) throw refuse('a command is required for an identity with no backend');

    const grants = /** @type {Grant[]} */ (db.prepare('SELECT id, resource, permission, effect, expires_at FROM grants WHERE identity_id = ?').all(identity));
    let ws;
    try { ws = resolvePath(workspace); } catch (e) { throw refuse(`workspace: ${/** @type {Error} */ (e).message}`); }
    // The workspace's own .houston/policy.json: deny grants for this session only, so a repo can narrow, never widen (HOU-PRODUCT-007).
    let repoPolicy;
    try { repoPolicy = readRepoPolicy(ws); } catch (e) { throw refuse(`the workspace's .houston/policy.json ${/** @type {Error} */ (e).message}`); }
    const repoDenies = repoPolicy?.denies ?? [];
    grants.push(...repoDenies);
    // The table now, for decideLive: a grant removed while the session runs applies to its next request (HOU-SEC-018).
    const current = () => ({ grants: [.../** @type {Grant[]} */ (db.prepare('SELECT id, resource, permission, effect, expires_at FROM grants WHERE identity_id = ?').all(identity)), ...repoDenies], policyVersion: policyVersion(db, globals) });
    const policy = { grants, globals, policyVersion: version, now: now(), current };
    const request = (/** @type {string} */ action, /** @type {string} */ type, /** @type {string} */ rid) =>
      ({ principal: { type: 'Identity', id: identity }, action, resource: { type, id: rid }, context: { session_id: id, attended } });
    const onWs = decide(request('file.write', 'File', ws), policy);
    if (onWs.decision !== 'allow') throw refuse(`the identity has no write grant on the workspace (${onWs.reasons.join('; ')})`);
    // Command grants are checked against the command the Core starts (D-09): a matching deny refuses it, and an
    // identity with any allow or ask command grant may start only what one of them covers. With none, any command
    // starts, as before command grants were enforced. What the agent runs inside its session is out of the Core's
    // sight: file and net grants bound that.
    const cmd = decide(request('command.run', 'Command', command), policy);
    if (cmd.decision === 'deny' && cmd.reasons.includes('explicit deny')) throw refuse(`a command grant denies ${command} (${cmd.determining_policies.join(', ')})`);
    if (cmd.decision === 'deny' && grants.some((g) => g.resource.startsWith('command:') && g.effect !== 'deny' && !(g.expires_at != null && !(Date.parse(g.expires_at) > now().getTime())))) {
      throw refuse(`no command grant allows ${command} (${cmd.reasons.join('; ')})`);
    }
    // A local model runtime: granted by its port, spoken by the CLI, and relayed through the gateway's port.
    const local = runtime ? backend ? BACKEND_LOCAL(/** @type {string} */ (who.backend)) : null : null;
    if (runtime) {
      if (!gateway) throw refuse('a local runtime is reached through the session\'s gateway, and this runner has none');
      if (decide(request('net.connect', 'Host', `127.0.0.1:${runtime.port}`), policy).decision !== 'allow') throw refuse(`using ${runtime.name} needs an allow grant on net:127.0.0.1:${runtime.port} (connect)`);
      if (backend && !local) throw refuse(`${who.backend} has no way to use a local runtime`);
      if (local && !runtime.apis[local.api]) throw refuse(`${runtime.name} here doesn't serve the ${local.api} API ${who.backend} needs; a newer ${runtime.name} may`);
    }

    let compiled;
    try { compiled = compileGrants(grants, now()); } catch (e) { throw refuse(/** @type {Error} */ (e).message); }
    // Its attached skills, read-only; an agent CLI finds them in its home's skills folder (linked below).
    const skillSet = skills?.forSession(who.profile_id, (name) => decide(request('skill.use', 'Skill', name), policy)) ?? { mounted: [], skipped: [] };

    // Hosts an `ask` grant names: the session gets a proxy for them too when someone can answer.
    const askHosts = approvals ? grants.filter((g) => g.resource.startsWith('net:') && g.effect === 'ask').map((g) => g.resource.slice(4)) : [];
    const temp = canonicalPath(path.join(win(root), id, 'tmp'));
    /** @type {Awaited<ReturnType<typeof startEgressProxy>> | null} */
    let proxy = null;
    /** @type {string[]} a learning run's refused hosts */
    const refusedHosts = [];
    // The session's view of the MCP gateway, served on its proxy port; its token dies with it.
    const gw = gateway?.forSession({ id, identity, profile: who.profile_id, workspace: ws, attended, policy });
    /** @type {string | null} the CLI's settings file for this session, in its home (sessionProfile) */
    let profileFile = null;
    const cleanup = async () => {
      await gw?.close();
      if (proxy) await proxy.close();
      if (profileFile) fs.rmSync(profileFile, { force: true });
      // Only ever this session's own folder under tempRoot.
      const mine = path.join(win(root), id);
      if (pathKey(mine).startsWith(`${pathKey(root)}/`)) fs.rmSync(mine, { recursive: true, force: true });
    };

    /** @type {any} */
    let req;
    try {
      fs.mkdirSync(win(temp), { recursive: true });
      // Its skills are copies in its own folder, beside tmp and not in it, so nothing it writes and no later change to the installed files reaches them.
      if (skills?.snapshot && skillSet.mounted.length) {
        const snap = skills.snapshot(skillSet.mounted, path.join(win(root), id, 'skills'));
        skillSet.mounted = snap.mounted;
        skillSet.skipped.push(...snap.skipped);
      }
      // Kept between sessions: the CLI's sign-in, settings and history for this identity.
      if (backend) fs.mkdirSync(backend.home, { recursive: true });
      if (backend && skills) skillSet.skipped.push(...skills.link(backend.home, skillSet.mounted));
      // A learning run always gets a proxy, so a host it tries is refused there and can be proposed.
      if (compiled.net.length || askHosts.length || gw || learn) {
        const toRuntime = runtime && gw ? relay({
          port: runtime.port, token: gw.token,
          onEvent: (e) => audit.append({
            type: 'egress.connect', action: 'net.connect', identity: { subject: identity, containment: who.containment }, session_id: id,
            resource: { type: 'Host', id: `127.0.0.1:${runtime.port}` },
            decision: { result: e.status === 401 || e.status === 403 ? 'deny' : 'allow', policy_version: version, policy_ids: [], reasons: [e.reason] },
            egress: { scheme: 'relay', method: e.method, path: e.path, status: e.status, runtime: runtime.id },
          }),
        }) : null;
        proxy = await startEgressProxy({
          fallback: gw && (toRuntime ? (req, res) => (req.url?.startsWith(`${RELAY}/`) ? toRuntime(req, res) : gw.handle(req, res)) : gw.handle),
          // An `ask` waits in the approval inbox, holding the request, until the operator answers or it times out.
          check: async ({ host, port }) => {
            const d = decideLive(request('net.connect', 'Host', `${host}:${port}`), { ...policy, now: now() });
            if (d.decision !== 'ask' || !approvals) return d;
            const o = await approvals.ask({
              identity, containment: who.containment, session_id: id, workspace: win(ws), action: 'net.connect', resource: { type: 'Host', id: `${host}:${port}` },
              policy_version: version, policy_ids: d.determining_policies,
            });
            return { ...d, decision: o.result, reasons: [o.reason], approval: true };
          },
          onEvent: (e) => {
            if (learn && e.decision === 'deny') refusedHosts.push(`${e.host}:${e.port}`);
            audit.append({
              type: 'egress.connect', action: 'net.connect', identity: { subject: identity, containment: who.containment }, session_id: id,
              resource: { type: 'Host', id: `${e.host}:${e.port}` },
              decision: { result: e.decision, policy_version: version, ...(e.policy?.live_policy_version ? { live_policy_version: e.policy.live_policy_version } : {}), policy_ids: e.policy?.determining_policies ?? [], reasons: e.policy?.live_policy_version ? [e.reason, ...e.policy.reasons.slice(-1)] : [e.reason] },
              egress: { scheme: e.scheme, method: e.method ?? null, address: e.address ?? null },
            });
          },
        });
      }
      const mcp = gw && proxy ? { HOUSTON_MCP_URL: `http://127.0.0.1:${proxy.port}/mcp`, HOUSTON_MCP_TOKEN: gw.token } : {};
      const runtimeUrl = runtime && proxy ? `http://127.0.0.1:${proxy.port}${RELAY}/v1` : null;
      if (backend) {
        const name = /** @type {string} */ (who.backend);
        // Codex's settings for this session, a file in its home that cleanup removes; none of them a secret.
        const profile = sessionProfile(name, backend.home, id, { mcpUrl: mcp.HOUSTON_MCP_URL ?? null, runtimeUrl });
        if (profile) profileFile = profile.file;
        const extra = [
          mcp.HOUSTON_MCP_URL ? gatewayArgs(name, mcp.HOUSTON_MCP_URL, win(temp)) : '',
          profile?.args ?? '',
          local && runtimeUrl ? local.args(runtimeUrl, /** @type {any} */ (runtime).model).map(quote).join(' ') : '',
        ].filter(Boolean).join(' ');
        // Before the unattended start's arguments: Codex's prompt follows a `--`.
        if (extra) command = [backend.command, extra, backend.tail].filter(Boolean).join(' ');
      }
      const runtimeEnv = runtimeUrl && runtime ? { HOUSTON_RUNTIME_URL: runtimeUrl, HOUSTON_RUNTIME_MODEL: runtime.model, ...(local ? local.env(runtimeUrl, runtime.model, /** @type {any} */ (gw).token) : {}) } : {};
      const sessionEnv = { ...program.env, ...backend?.env, ...mcp, ...runtimeEnv, ...(skillSet.mounted.length ? { HOUSTON_SKILLS: skillSet.mounted.map((s) => s.folder).join(';') } : {}) };
      // Unconfined: the operator's PATH with its program folders first, the Windows basics, and the session's own variables.
      if (unconfined) req = {
        unconfined: true, command, cwd: win(ws),
        env: { ...systemEnv(), PATH: [...(backend?.pathDirs ?? []), ...(program.pathDirs ?? []), where.PATH].filter(Boolean).join(';'), TEMP: win(temp), TMP: win(temp), ...sessionEnv },
      };
      else req = {
        ...launchRequest({
          command, workspace: ws, temp, home, globals,
          readwrite: [...compiled.readwrite, ...(backend?.readwrite ?? [])],
          readonly: [...compiled.readonly, ...(backend?.readonly ?? []), ...(program.readonly ?? []), ...skillSet.mounted.map((s) => s.folder)], denied: compiled.denied,
          pathDirs: [...(backend?.pathDirs ?? []), ...(program.pathDirs ?? [])],
          // The manifest's variables win: a caller can't point the CLI at another home, or the session at another gateway.
          env: sessionEnv, // The runner ends it at its budget (below); the SDK's own timeout, a minute later, is the backstop.
          proxyPort: proxy?.port, timeoutMs: timeoutMs + 60_000,
        }),
        containerName: containerName(id),
      };
      // Block mode: what no grant covers stays refused and is only recorded. MXC 1.1.0 writes the report beside
      // this path under a name of its own and says where in the process's outputMetadata (spike, 2026-12-02).
      if (learn) req.containment.config.captureDenials = { mode: 'block', outputPath: path.win32.join(win(root), id, 'denials.json') };
    } catch (e) {
      await cleanup();
      throw refuse(e instanceof LaunchError || e instanceof PathError ? e.message : `launch failed: ${/** @type {Error} */ (e).message}`);
    }

    const startedAt = now().toISOString();
    const launch = {
      command,
      // The folder it works in: a timeline finds the CLI's own session log by it (HOU-AIMCP-005).
      workspace: win(ws),
      ...(unconfined ? { containment: 'unconfined', note: 'runs on the host: its file and net grants do not bind it' }
        : { container: req.containerName, readwrite: req.filesystem.readwritePaths, readonly: req.filesystem.readonlyPaths, denied: req.filesystem.deniedPaths }),
      network: proxy ? { proxy: true, hosts: compiled.net.map((g) => g.resource.slice(4)), ...(askHosts.length ? { ask: askHosts } : {}), ...(gw ? { gateway: true } : {}) } : { proxy: false },
      skipped: compiled.skipped,
      ...(learn ? { learn: true } : {}),
      ...(runtime ? { runtime: { id: runtime.id, port: runtime.port, model: runtime.model } } : {}),
      ...(repoPolicy ? { repoPolicy: { file: '.houston/policy.json', sha256: repoPolicy.hash, denies: repoDenies.length } } : {}),
      ...(skillSet.mounted.length || skillSet.skipped.length ? { skills: { mounted: skillSet.mounted.map((s) => s.name), skipped: skillSet.skipped } } : {}),
      // Hosts the manifest needs that no allow grant covers: the session will be refused them.
      ...(backend ? { backend: { name: who.backend, home: backend.home, missingHosts: backend.hosts.filter((h) => decide(request('net.connect', 'Host', h), policy).decision !== 'allow'),
        version: backendVersion?.version ?? null, ...(backendVersion?.error ? { check: backendVersion.error } : {}) } } : {}),
    };
    db.prepare('INSERT INTO sessions (id, identity_id, workspace, containment, attended, policy_version, started_at, standing_grant_id, parent_session_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, identity, ws, unconfined ? 'unconfined' : 'container', attended ? 1 : 0, version, startedAt, standingGrant ?? null, parentSession ?? null);
    db.prepare('UPDATE identities SET last_used_at = ? WHERE id = ?').run(startedAt, identity);
    event('session.start', identity, id, { result: 'allow', policy_version: version, policy_ids: onWs.determining_policies, reasons: ['started'] }, { launch, ...(standingGrant ? { standing_grant: standingGrant } : {}), ...(parentSession ? { parent_session_id: parentSession } : {}) });

    /**
     * A learning run's draft grants, each one a grant.proposed event. Read before cleanup removes the report.
     * @param {any} term
     * @returns {ReturnType<typeof draftGrants> & { truncated: boolean, captureError?: string }}
     */
    const learned = (term) => {
      const meta = term?.outputMetadata;
      // On a PTY, MXC 1.1.0 leaves outputMetadata empty and prints the report's path into the terminal, where the
      // agent could print one too. So the report is the one in the session's own folder, which only its temp folder
      // inside is granted to the container (found 2026-12-06).
      const mine = path.join(win(root), id);
      /** @type {string[]} */
      let files = [];
      try { files = fs.readdirSync(mine); } catch { /* none written */ }
      const at = meta?.captureDenials?.outputPath
        ?? files.filter((f) => /^denials\..+\.json$/i.test(f) && !/\.verbose\.json$/i.test(f)).map((f) => path.join(mine, f))[0];
      let report = null;
      let captureError;
      if (typeof at !== 'string') captureError = meta?.captureDenialsError?.message ?? 'the container wrote no denial report';
      else {
        try {
          if (!pathKey(at).startsWith(`${pathKey(mine)}/`)) throw new Error('it is outside the session\'s folder');
          report = JSON.parse(fs.readFileSync(at, 'utf8').replace(/^﻿/, ''));
        } catch (e) { captureError = `the denial report can't be read: ${/** @type {Error} */ (e).message}`; }
      }
      const draft = draftGrants(report, refusedHosts, { grants, globals, denied: [path.win32.dirname(win(canonicalPath(home)))], policyVersion: version });
      for (const p of draft.proposals) {
        audit.append({
          type: 'grant.proposed', action: 'grant.propose', identity: { subject: identity, containment: 'container' }, session_id: id,
          resource: { type: 'Grant', id: p.resource }, decision: { result: 'deny', policy_version: version, reasons: ['refused in a learning run; not granted unless the operator adds it'] },
          proposal: p,
        });
      }
      return { ...draft, truncated: meta?.captureDenials?.deniedResourcesTruncated === true, ...(captureError ? { captureError } : {}) };
    };

    /** @param {string} reason @param {number | null} exitCode @param {object} [extra] what a learning run found, in its result @param {object} [ended] more for the session.end event */
    const finish = async (reason, exitCode, extra = {}, ended = {}) => {
      db.prepare('UPDATE sessions SET ended_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL').run(now().toISOString(), reason, id);
      event('session.end', identity, id, { result: 'allow', policy_version: version }, { outcome: { status: exitCode === 0 ? 'ok' : 'error', error_code: exitCode == null ? reason : String(exitCode) }, ...ended });
      live.delete(id);
      spawned.delete(id);
      approvals?.endSession(id);
      // Its sub-agents end with it.
      await Promise.all([...live.values()].filter((c) => c.parent === id).map((c) => c.stop()));
      await cleanup();
      return { reason, exitCode, ...extra };
    };

    let term;
    try {
      if (unconfined) term = await hostPty({ command: req.command, cwd: req.cwd, env: req.env, size });
      else {
        const mxc = sdk ?? await import('@microsoft/mxc-sdk/v1');
        term = await mxc.spawnWithPty(req, size ? { size } : undefined);
      }
    } catch (e) {
      // Windows refused the container by policy: name each grant it refused (MXC 1.2.0). Nothing is retried.
      const failures = unconfined ? undefined : await policyFailures(e);
      const refused = policyRefusals(failures);
      const why = launchFailure(e, failures);
      await finish(`failed to start: ${why}`, null, {}, refused.length ? { refused } : {});
      throw new RunnerError(`${unconfined ? 'the process' : 'the container'} did not start: ${why}`);
    }

    // The SDK hands out the terminal's streams only until wait() starts draining them.
    const input = term.input;
    const output = term.output;
    let stopping = false;
    // Its budget: the SDK reports a PTY session's own timeout as exit -1 (H4 check, 2026-11-13), so the runner keeps time.
    let overBudget = false;
    const budget = setTimeout(() => { overBudget = true; try { term.kill(); } catch { /* already exited */ } }, timeoutMs);
    const done = term.wait().then(
      (/** @type {{ exitCode: number, timedOut: boolean }} */ r) => {
        const timedOut = overBudget || r.timedOut;
        // Whatever drafting the grants does, the session still ends: its row, its session.end event, its proxy and folder.
        let found = {};
        if (learn) {
          try { found = learned(term); } catch (e) {
            found = { proposals: [], ignored: {}, truncated: false, captureError: `drafting the grants failed: ${/** @type {Error} */ (e).message}` };
          }
        }
        return finish(timedOut ? 'timeout' : stopping ? 'stopped' : `exit ${r.exitCode}`, timedOut || stopping ? null : r.exitCode, found);
      },
      (/** @type {Error} */ e) => finish(`lost: ${e.message}`, null),
    ).finally(() => { clearTimeout(budget); try { term.dispose(); } catch { /* already gone */ } });

    /** @type {Session} */
    const session = {
      id, identity, workspace: ws, startedAt, standingGrant: standingGrant ?? null, input, output, done,
      parent: parentSession ?? null, depth: up ? up.depth + 1 : 0, endsAt: Date.parse(startedAt) + timeoutMs, homeIdentity, program,
      resize: (size) => term.resize(size),
      // Closing the container ends every process in it.
      stop: async () => { stopping = true; try { term.kill(); } catch { /* already exited */ } return done; },
    };
    live.set(id, session);
    return session;
  }

  return {
    start,
    limits,
    /** @param {string} id */
    get: (id) => live.get(id),
    list: () => [...live.values()].map(({ id, identity, workspace, startedAt, standingGrant, parent, endsAt }) => ({ id, identity, workspace, startedAt, standingGrant, parent, endsAt: new Date(endsAt).toISOString(), containment: containmentOf(identity) })),
    /**
     * Stop every session. One whose terminal hasn't ended within stopDeadlineMs has its container's
     * broker ended by name, so a hung wait() can't hold Stop All (HOU-SEC-005).
     * @returns {Promise<{ reason: string }[]>}
     */
    async stopAll() {
      const all = [...live.values()];
      const within = (/** @type {Session} */ s) => new Promise((resolve) => {
        const t = setTimeout(() => resolve(null), stopDeadlineMs);
        s.stop().then((r) => { clearTimeout(t); resolve(r); }, (e) => { clearTimeout(t); resolve({ reason: `stop failed: ${e.message}` }); });
      });
      const ends = /** @type {({ reason: string } | null)[]} */ (await Promise.all(all.map(within)));
      const late = new Set(all.filter((_, i) => !ends[i]).map((s) => containerName(s.id)));
      let why = 'its terminal did not end in time';
      if (late.size) {
        try {
          for (const b of brokers()) if (b.containerId && late.has(b.containerId)) kill(b.pid);
          why += '; ended its container';
        } catch (e) { why += `; ending its container failed: ${/** @type {Error} */ (e).message}`; }
      }
      return ends.map((r) => r ?? { reason: why });
    },
    /** The backend manifests, and whether each program is installed on this machine. */
    backends: () => listBackends(where, isFile),
    /** @param {string} name */
    checkBackend: (name) => backendCheck(name),
  };
}

/**
 * The SDK's brokers running on this machine. On Windows a PTY session's container is run by
 * one `wxc-exec.exe`, started with the request base64-encoded on its command line; ending
 * that process ends the container (H1 check, 2026-11-12).
 *
 * @returns {{ pid: number, containerId: string | null }[]}
 * @throws {Error} when the process list can't be read
 */
/**
 * A process's image name and parent, from the process list; null when it isn't running.
 * @param {number} pid
 * @returns {{ name: string, ppid: number } | null}
 */
export function processInfo(pid) {
  if (process.platform !== 'win32' || !Number.isInteger(pid)) return null;
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const query = `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { ConvertTo-Json -Compress @{ name = $p.Name; ppid = $p.ParentProcessId } }`;
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', windowsHide: true, timeout: 30_000 });
  if (r.error || r.status !== 0) throw new Error(`reading process ${pid} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

export function listBrokers() {
  if (process.platform !== 'win32') return [];
  const ps = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const query = "ConvertTo-Json -Compress -InputObject @(Get-CimInstance Win32_Process -Filter \"Name='wxc-exec.exe'\" | ForEach-Object { @{ pid = $_.ProcessId; cmd = $_.CommandLine } })";
  const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-Command', query], { encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  if (r.error || r.status !== 0) throw new Error(`listing wxc-exec.exe failed: ${r.error?.message ?? r.stderr.trim()}`);
  return /** @type {{ pid: number, cmd: string | null }[]} */ (JSON.parse(r.stdout)).map(({ pid, cmd }) => {
    const b64 = /--config-base64\s+([A-Za-z0-9+/=]+)/.exec(cmd ?? '')?.[1];
    let containerId = null;
    try { if (b64) containerId = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')).containerId ?? null; } catch { /* not ours to read */ }
    return { pid, containerId };
  });
}

/**
 * Sessions still open in the database belong to a Core that died (AT-16). A dead Core's
 * containers can outlive it: one that exits right after a spawn leaves the broker and the
 * contained process running. So each one still running is ended, found by its container
 * name, and then the session is marked interrupted. The session.end event says which.
 *
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {ReturnType<typeof import('./audit.js').openAudit>} audit
 * @param {{ now?: () => Date, brokers?: typeof listBrokers, kill?: (pid: number) => void }} [opts]
 * @returns {string[]} the ids marked
 */
export function markInterrupted(db, audit, { now = () => new Date(), brokers = listBrokers, kill = (pid) => process.kill(pid) } = {}) {
  const open = /** @type {any[]} */ (db.prepare('SELECT id, identity_id, policy_version FROM sessions WHERE ended_at IS NULL').all());
  if (!open.length) return [];
  /** @type {ReturnType<typeof listBrokers> | null} */
  let running = null;
  let listError = '';
  try { running = brokers(); } catch (e) { listError = /** @type {Error} */ (e).message; }

  for (const s of open) {
    let reason;
    if (!running) reason = `could not check for its container: ${listError}`;
    else {
      const mine = running.filter((b) => b.containerId === containerName(s.id));
      const failed = [];
      for (const b of mine) {
        try { kill(b.pid); } catch (e) { if (/** @type {any} */ (e).code !== 'ESRCH') failed.push(`pid ${b.pid}: ${/** @type {Error} */ (e).message}`); }
      }
      reason = !mine.length ? 'no container was running' : failed.length ? `could not end its container (${failed.join('; ')})` : 'ended its container';
    }
    db.prepare("UPDATE sessions SET ended_at = ?, end_reason = 'interrupted' WHERE id = ?").run(now().toISOString(), s.id);
    audit.append({
      type: 'session.end', action: 'session.end', identity: { subject: s.identity_id, containment: 'container' }, session_id: s.id,
      resource: { type: 'Session', id: s.id }, decision: { result: 'allow', policy_version: s.policy_version, reasons: [reason] },
      outcome: { status: 'error', error_code: 'interrupted' },
    });
  }
  return open.map((s) => s.id);
}
