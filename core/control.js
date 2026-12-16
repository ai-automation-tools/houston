// The Control API: how the operator's client (Houston, from H2) drives the Core. A named pipe,
// not a port (ADR-004), with one JSON object per line each way:
//   request  { "id": 1, "token": "...", "method": "session.list", "params": {} }
//   answer   { "id": 1, "result": ... }  or  { "id": 1, "error": { "code": "...", "message": "..." } }
//
// Who can call it. Node can't set a pipe's DACL, so the pipe keeps Windows' default: full
// control for the operator, SYSTEM and administrators, read-only for everyone else, and read-only
// can't send a request. A contained process can't open a host pipe at all (spike S3). On top of
// that, the pipe's name is random for each start and every request carries a token. Both are in
// control.json in the Core's data folder, which is in the operator's profile and denied to every
// session. A request with a bad token is audited as control.denied and its connection closed.
//
// Two powers (HOU-SEC-004, D-03). The token makes a caller the operator for everything but
// ADMIN_METHODS (client.js). Those also need the window's key: 32 random bytes the window keeps
// sealed by Windows (Electron safeStorage) in its own profile, never in this folder. The first
// key any caller sends pairs it, and the Core keeps only its hash; after that a request with
// another key is refused. Without the key, an admin call (ctl's, or one from a host-run MCP
// server or a broad-access session that read control.json) becomes a card in the window and runs
// only on its Run. Not a wall: anything running as the operator can also edit Houston's files or
// read the window's memory. It keeps the paths an agent finds by reading files and docs closed.

import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { ARGS_SHOWN_MAX, ApprovalError, CONTROL_SESSION } from './approvals.js';
import { ADMIN_METHODS, splitLines } from './client.js';
import { GatewayError } from './gateway.js';
import { OPERATOR, RegistryError } from './identities.js';
import { CONTAINMENT, RunnerError, containmentCheck } from './runner.js';
import { StandingError } from './standing.js';
import { ProfileError } from './profiles.js';
import { exportProfile, restoreProfile } from './profile-export.js';
import { SkillError } from './skills.js';
import { MemoryError } from './memory.js';
import { discover } from './runtimes.js';
import { coreHealth } from './health.js';
import { exportLogs } from './logs.js';
import { VaultError } from './vault.js';
import { BACKENDS } from './backends.js';
import { createThrottle } from './throttle.js';

export const METHODS = [
  'core.status', 'core.health', 'session.start', 'session.stop', 'session.list', 'stop.all', 'audit.query',
  'profile.list', 'profile.create', 'profile.export', 'profile.restore', 'skill.list', 'skill.preview', 'skill.install', 'skill.remove',
  'memory.list', 'memory.add', 'memory.review', 'memory.remove', 'runtime.list', 'identity.allowStanding',
  'identity.list', 'identity.get', 'identity.create', 'identity.activate', 'identity.suspend', 'identity.retire', 'identity.learn',
  'identity.review', 'identity.reach', 'policy.explain',
  'grant.add', 'grant.remove', 'backend.list', 'backend.check', 'session.attach', 'approval.list', 'approval.decide', 'transcript.get',
  'transcript.delete', 'audit.prune', 'log.export',
  'mcp.list', 'mcp.get', 'mcp.add', 'mcp.update', 'mcp.install', 'mcp.pin', 'mcp.disable', 'mcp.remove', 'secret.list', 'secret.set', 'secret.delete',
  'standing.list', 'standing.get', 'standing.create', 'standing.update', 'standing.pause', 'standing.resume', 'standing.revoke', 'standing.run',
];
const MAX_LINE = 1024 * 1024;
/** Who a card for an admin call names: a program running as the operator, not the window. */
export const CONTROL_CALLER = 'local:control';
/** The window polls approval.list every 1.5 s; quieter than this, it isn't open to answer a card. */
export const WINDOW_SEEN_MS = 10_000;
/** A window key is 32 random bytes as base64url, 43 characters; shorter can't pair. */
const KEY_MIN = 43;
/** @param {string} key */
export const keyHash = (key) => crypto.createHash('sha256').update(key).digest('hex');
/**
 * The paired window's key hash, in memory: a test's Core, or one started with no database store.
 * core/main.js keeps it in the database instead, so the pairing outlives a restart.
 * @returns {{ hash: () => string | null, save: (hash: string) => void }}
 */
export function memoryPairing() {
  /** @type {string | null} */
  let h = null;
  return { hash: () => h, save: (x) => { h = x; } };
}
/** How much of a session's recent output an attach replays first. */
const TAIL = 256 * 1024;

export class ControlError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'ControlError';
    this.code = code;
  }
}

/** @param {unknown} v @param {string} name @returns {string} */
const str = (v, name) => {
  if (typeof v !== 'string' || !v) throw new ControlError('bad_request', `${name} is a non-empty string`);
  return v;
};
/**
 * The paired remote device an answer came from (ADR-007), for the audit: a short name with no control
 * characters, or undefined. Only the paired window may send it: the dispatcher refuses it from any other caller.
 * @param {unknown} v
 */
const viaName = (v) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !v || v.length > 64 || /\p{Cc}/u.test(v)) throw new ControlError('bad_request', 'via is a device name of at most 64 characters');
  return v;
};
/** @param {unknown} v @param {string} name @returns {string} the date and time as ISO */
const when = (v, name) => {
  const t = Date.parse(str(v, name));
  if (Number.isNaN(t)) throw new ControlError('bad_request', `${name} is a date and time`);
  return new Date(t).toISOString();
};
/** @param {unknown} v @param {string} name @returns {string[] | undefined} */
const strings = (v, name) => {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || !v.every((s) => typeof s === 'string')) throw new ControlError('bad_request', `${name} is a list of strings`);
  return v;
};

/**
 * The last `limit` audit events that match, oldest first.
 * ponytail: reads the whole log per query; index it when the Logs screen (H2) makes this slow.
 * @param {ReturnType<typeof import('./audit.js').openAudit>} audit
 * @param {{ type?: string, session_id?: string, identity?: string, result?: string, since?: string, limit?: number }} p
 */
export function queryAudit(audit, p) {
  const limit = p.limit ?? 100;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new ControlError('bad_request', 'limit is a whole number from 1 to 1000');
  for (const k of /** @type {const} */ (['type', 'session_id', 'identity', 'result'])) if (p[k] !== undefined) str(p[k], k);
  let since = null;
  if (p.since !== undefined) {
    const t = Date.parse(str(p.since, 'since'));
    if (Number.isNaN(t)) throw new ControlError('bad_request', 'since is a date and time');
    since = new Date(t).toISOString();
  }
  const events = [];
  let matched = 0;
  for (const e of audit.events()) {
    if ((p.type && e.type !== p.type) || (p.session_id && e.session_id !== p.session_id)
      || (p.identity && e.identity?.subject !== p.identity) || (p.result && e.decision?.result !== p.result)
      || (since && !(e.time >= since))) continue;
    matched++;
    events.push(e);
    if (events.length > limit) events.shift();
  }
  return { events, truncated: matched > limit };
}

/** @param {string} dir @param {string} name */
const address = (dir, name) => (process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : path.join(dir, `${name}.sock`));

/**
 * What a skill.install card shows of the skill (HOU-SEC-021): enough to see what it is, short enough for the card.
 * @param {ReturnType<ReturnType<typeof import('./skills.js').createSkills>['preview']>} p
 */
const SKILL_HASH_NEEDED = 'skill.install names the hash skill.preview gave: preview the folder first, read what it lists, then install with hash=<that hash>';

export function skillCard(p) {
  return { hash: p.hash.slice(0, 12), files: p.files.length, bytes: p.bytes, provenance: p.provenance, warnings: p.warnings.length ? p.warnings : 'none', start: p.head.length > 600 || p.headCut ? `${p.head.slice(0, 600)}…` : p.head };
}

/**
 * Start the Control API and write control.json (pipe name and token) into the data folder.
 *
 * Every caller holds the operator's token, so every call acts as the operator; ADMIN_METHODS also
 * need the paired window's key, or its Run on a card.
 *
 * @param {{ dir: string, runner: ReturnType<typeof import('./runner.js').createRunner>, registry: ReturnType<typeof import('./identities.js').createRegistry>, audit: ReturnType<typeof import('./audit.js').openAudit>, schema?: number, approvals?: ReturnType<typeof import('./approvals.js').createApprovals>, transcripts?: ReturnType<typeof import('./transcripts.js').createTranscripts>, gateway?: ReturnType<typeof import('./gateway.js').createGateway>, vault?: Awaited<ReturnType<typeof import('./vault.js').openVault>>, standing?: ReturnType<typeof import('./standing.js').createStanding>, profiles?: ReturnType<typeof import('./profiles.js').createProfiles>, skills?: ReturnType<typeof import('./skills.js').createSkills>, memory?: ReturnType<typeof import('./memory.js').createMemory>, onSessionEnd?: () => void, pairing?: ReturnType<typeof memoryPairing> }} opts
 *   schema: the database's schema version, for core.status
 *   onSessionEnd: after a session's transcript is closed (main.js runs log retention)
 *   pairing: where the paired window's key hash is kept (main.js: the database)
 * @returns {Promise<{ pipe: string, file: string, close: () => Promise<void> }>}
 */
export async function startControl({ dir, runner, registry, audit, schema = 0, approvals, transcripts, gateway, vault, standing, profiles, skills, memory, checkContainment = containmentCheck, onSessionEnd = () => {}, pairing = memoryPairing() }) {
  /** Bad-token requests, one event a minute per reason (HOU-SEC-015). */
  const refusals = createThrottle(audit.append);
  /** The containment probe, run once at the first core.status. @type {Promise<{ ok: boolean, tier?: string, error?: string }> | null} */
  let containmentProbe = null;
  const startedAt = new Date().toISOString();
  /** When the paired window last called: a card is asked only while it's open. */
  let windowSeenAt = 0;
  const pipe = address(dir, `houston-core-${crypto.randomBytes(16).toString('hex')}`);
  const token = Buffer.from(crypto.randomBytes(32).toString('base64url'));
  /** @type {Set<net.Socket>} */
  const sockets = new Set();
  /**
   * Each running session's terminal: its recent output, and the connections attached to it.
   * @type {Map<string, { tail: string, subs: Set<net.Socket> }>}
   */
  const terms = new Map();
  /** @type {WeakMap<net.Socket, string>} the session an attached connection streams */
  const attachedTo = new WeakMap();

  /**
   * Keep a session's output: the newest TAIL characters for the next attach, and every chunk to
   * the connections attached now. Read whether or not anyone is attached, so the session never
   * stalls on a full buffer. When it ends, each attached connection gets `{ end }` and is closed.
   * @param {{ id: string, identity: string, workspace: string, startedAt: string, output: import('node:stream').Readable, done: Promise<{ reason: string, exitCode: number | null }> }} s
   */
  function tap(s) {
    const t = { tail: '', subs: new Set() };
    terms.set(s.id, t);
    const decoder = new StringDecoder('utf8');
    // Its transcript, redacted before write (transcripts.js). A disk error stops the transcript, not the session.
    /** @type {ReturnType<NonNullable<typeof transcripts>['open']> | undefined} */
    let script;
    const safely = (/** @type {() => void} */ fn) => {
      try { fn(); } catch (e) { script = undefined; console.error(`transcript ${s.id} stopped: ${/** @type {Error} */ (e).message}`); }
    };
    safely(() => { script = transcripts?.open(s); });
    s.output.on('data', (chunk) => {
      const data = decoder.write(chunk);
      if (!data) return;
      t.tail = (t.tail + data).slice(-TAIL);
      for (const sub of t.subs) send(sub, { data });
      if (script) safely(() => script?.write(data));
    });
    void s.done.then((end) => {
      if (script) safely(() => script?.close(end.reason));
      terms.delete(s.id);
      for (const sub of t.subs) { send(sub, { end }); sub.end(); }
      onSessionEnd();
    });
  }

  /**
   * One line from an attached connection: `{ input }` is typed into the terminal, `{ resize }`
   * resizes it. Anything else closes the connection; the session runs on.
   * @param {net.Socket} sock @param {string} id @param {string} line
   */
  function stream(sock, id, line) {
    let m;
    try { m = JSON.parse(line); } catch { /* closed below */ }
    const s = runner.get(id);
    if (!s) return sock.end();
    if (typeof m?.input === 'string' && m.input.length <= 64 * 1024) return void s.input.write(m.input);
    const r = m?.resize;
    if (r && Number.isInteger(r.rows) && Number.isInteger(r.columns)) {
      return void s.resize({ rows: Math.min(200, Math.max(5, r.rows)), columns: Math.min(500, Math.max(20, r.columns)) });
    }
    send(sock, { error: { code: 'bad_request', message: 'an attached connection sends { input } or { resize: { rows, columns } }' } });
    sock.end();
  }

  /** @type {Record<string, (p: any) => unknown>} */
  /**
   * A grant change, with the identity's running sessions and what the change does to them (HOU-SEC-018):
   * a removal or a deny applies to their next network or tool request, an allow waits for a new session,
   * and file access is fixed when a container starts.
   * @param {{ identity: string, effect: string }} g
   */
  const withRunning = (g) => {
    const running = runner.list().filter((x) => x.identity === g.identity).map((x) => x.id);
    if (!running.length) return { ...g, running };
    return { ...g, running, runningNote: `${running.length} running session${running.length === 1 ? '' : 's'} of ${g.identity}: a removed grant or a deny applies to their next network or tool request; an allow waits for a new session; file access stays as it was at start until they end. session.stop to end one.` };
  };
  const handlers = {
    // What the window's Connections row shows. The runner starts containers only: there is no fallback rung (ADR-004, amended 2026-11-22).
    // limits: the defaults the window's Settings page shows (null when this Core has no inbox or transcripts).
    'core.status': async () => ({
      pid: process.pid, startedAt, schema, containment: CONTAINMENT, check: await (containmentProbe ??= checkContainment()), sessions: runner.list().length,
      limits: { ...runner.limits, approvalSeconds: approvals ? approvals.timeoutMs / 1000 : null, logBytes: transcripts?.capBytes ?? null, sessionTranscriptBytes: transcripts?.sessionCapBytes ?? null },
    }),
    // The health screen and diagnostics bundle: the audit chain checked now, folder sizes, core.log's newest lines redacted.
    'core.health': (p) => coreHealth({ dir, audit, redact: vault?.redact }, p),
    'session.start': async (p) => {
      if (p.attended !== undefined && typeof p.attended !== 'boolean') throw new ControlError('bad_request', 'attended is true or false');
      const runtime = p.runtime === undefined ? undefined : await localRuntime(p.runtime, p.model);
      const s = await runner.start({ ...startSpec(p), attended: p.attended, size: p.size, ...(runtime ? { runtime } : {}) });
      tap(s);
      return { id: s.id, identity: s.identity, workspace: s.workspace, startedAt: s.startedAt };
    },
    // A learning run (learn.js): the identity's command once, contained and enforced, with denial capture on. Answers when
    // it ends, with draft grants the operator adds or not through grant.add; ctl asks about each. Unattended: an ask is a deny.
    'identity.learn': async (p) => {
      const minutes = p.minutes ?? 5;
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60) throw new ControlError('bad_request', 'minutes is a whole number from 1 to 60');
      const s = await runner.start({ ...startSpec(p), attended: false, learn: true, timeoutMs: minutes * 60_000 });
      tap(s);
      const end = /** @type {any} */ (await s.done);
      return {
        session: s.id, identity: s.identity, workspace: s.workspace, reason: end.reason, exitCode: end.exitCode,
        proposals: end.proposals ?? [], ignored: end.ignored ?? {}, truncated: end.truncated ?? false, ...(end.captureError ? { captureError: end.captureError } : {}),
      };
    },
    'backend.list': () => runner.backends(),
    'backend.check': (p) => {
      const name = str(p.name, 'name');
      if (!Object.hasOwn(BACKENDS, name)) throw new ControlError('bad_request', `name is one of ${Object.keys(BACKENDS).join(', ')}`);
      return runner.checkBackend(name);
    },
    // The approval inbox: what waits for the operator, and their answer (approvals.js).
    'approval.list': () => approvals?.list() ?? [],
    // A session's transcript, running or ended: its newest MB, already redacted.
    'transcript.get': (p) => {
      const r = transcripts?.read(str(p.id, 'id'));
      if (!r) throw new ControlError('not_found', 'no transcript has that session id');
      return r;
    },
    // Log deletion and export (LOG-04): the operator's, from ctl. The window has no button for these, so ctl's call waits for its card.
    'transcript.delete': (p) => {
      if ((p.id === undefined) === (p.before === undefined)) throw new ControlError('bad_request', 'give id or before, not both');
      const deleted = need(transcripts, 'transcripts').delete(p.id === undefined ? { before: when(p.before, 'before'), by: OPERATOR } : { id: str(p.id, 'id'), by: OPERATOR });
      return { deleted };
    },
    'audit.prune': (p) => ({ deleted: audit.prune({ before: when(p.before, 'before'), by: OPERATOR, reason: 'deleted by the operator' }) }),
    'log.export': (p) => {
      const r = exportLogs({ dir, audit, transcripts }, { since: p.since === undefined ? undefined : when(p.since, 'since') });
      audit.append({
        type: 'log.exported', action: 'log.export', identity: { subject: OPERATOR }, session_id: null, resource: { type: 'LogExport', id: path.basename(r.folder) },
        decision: { result: 'allow', policy_version: 'none', reasons: [`${r.events} events, ${r.transcripts} transcripts`] },
      });
      return r;
    },
    'approval.decide': (p) => {
      if (!approvals) throw new ControlError('not_found', 'this Core has no approval inbox');
      return approvals.decide(str(p.id, 'id'), p.answer, viaName(p.via));
    },
    'session.stop': async (p) => {
      const s = runner.get(str(p.id, 'id'));
      if (!s) throw new ControlError('not_found', 'no running session has that id');
      return s.stop();
    },
    'session.list': () => runner.list(),
    // Stop All (SEC-10): one event saying the operator pressed it, every standing grant paused (so no
    // scheduled run starts in between), then each session's own session.end.
    'stop.all': async () => {
      const running = runner.list().length;
      const paused = standing?.pauseAll() ?? [];
      audit.append({
        type: 'stop.all', action: 'stop.all', identity: { subject: OPERATOR }, session_id: null, resource: { type: 'Core', id: 'sessions' },
        decision: { result: 'allow', policy_version: 'none', reasons: [`${running} running`] },
      });
      return { stopped: (await runner.stopAll()).length, paused: paused.length };
    },
    'audit.query': (p) => queryAudit(audit, p),

    'profile.list': () => need(profiles, 'profiles').list(),
    'profile.create': (p) => need(profiles, 'profiles').create(p),
    // A profile as one document with no secret values in it, and back as drafts and paused grants (profile-export.js).
    'profile.export': (p) => exportProfile({ audit, profiles, registry, gateway, standing, memory, skills, vault }, p.id),
    'profile.restore': (p) => restoreProfile({ audit, profiles, registry, gateway, standing, memory, skills, vault }, p.export),
    // Local model runtimes answering on this machine now (runtimes.js).
    'runtime.list': () => discover(),
    'skill.list': (p) => need(skills, 'skills').list(p.profile),
    'skill.preview': (p) => need(skills, 'skills').preview(p),
    // The hash skill.preview gave (HOU-SEC-021): what the operator looked at is what gets installed.
    'skill.install': (p) => {
      if (typeof p.hash !== 'string') throw new SkillError('bad_request', SKILL_HASH_NEEDED);
      return need(skills, 'skills').install(p);
    },
    'skill.remove': (p) => need(skills, 'skills').remove(p.name, p.profile),
    'memory.list': (p) => need(memory, 'memory').list({ profile: p.profile, state: p.state }),
    'memory.add': (p) => need(memory, 'memory').add(p.text, p.profile),
    'memory.review': (p) => need(memory, 'memory').review(p.id, p.decision, p.note),
    'memory.remove': (p) => need(memory, 'memory').remove(p.id),
    'identity.list': (p) => registry.list({ status: p.status, profile: p.profile }),
    'identity.get': (p) => registry.get(str(p.id, 'id')),
    'identity.allowStanding': (p) => registry.allowStanding(p.id, p.allowed, OPERATOR),
    'identity.create': (p) => registry.create(p, OPERATOR),
    'identity.activate': (p) => registry.setStatus(str(p.id, 'id'), 'active', OPERATOR, p.reason),
    // Suspending or retiring also stops the identity's running sessions.
    // ponytail: a session.start already past the runner's status check still starts; stop it with session.stop.
    'identity.suspend': (p) => deactivate(str(p.id, 'id'), 'suspended', p.reason),
    'identity.retire': (p) => deactivate(str(p.id, 'id'), 'retired', p.reason),
    'identity.review': (p) => registry.review(str(p.id, 'id'), p.days, OPERATOR),
    'identity.reach': (p) => registry.reach(str(p.id, 'id')),
    // Why a request is denied or asks, and the ctl line that would change it (HOU-AIMCP-006).
    'policy.explain': (p) => registry.explain({ identity: str(p.identity, 'identity'), action: str(p.action, 'action'), resource: str(p.resource, 'resource'), attended: p.attended !== false }),
    'grant.add': (p) => withRunning(registry.addGrant(p, OPERATOR)),
    'grant.remove': (p) => withRunning(registry.removeGrant(str(p.id, 'id'), OPERATOR)),

    // The MCP gateway's servers (gateway.js): add shows the command, install runs it once to read
    // its tools, pin accepts that list by its hash.
    'mcp.list': (p) => need(gateway, 'gateway').list(p.profile),
    'mcp.get': (p) => need(gateway, 'gateway').get(p.name),
    'mcp.add': (p) => need(gateway, 'gateway').add(p),
    'mcp.update': (p) => need(gateway, 'gateway').update(p.name, p.url),
    'mcp.install': (p) => need(gateway, 'gateway').install(p.name),
    'mcp.pin': (p) => need(gateway, 'gateway').pin(p.name, p.hash),
    'mcp.disable': (p) => need(gateway, 'gateway').disable(p.name),
    'mcp.remove': (p) => need(gateway, 'gateway').remove(p.name),
    // The vault (vault.js): names and dates out, values only in. There is no secret.get.
    'secret.list': (p) => need(vault, 'vault').list(p.profile),
    'secret.set': (p) => need(vault, 'vault').set(p.name, p.value, undefined, p.profile),
    'secret.delete': (p) => need(vault, 'vault').remove(p.name),
    // Standing grants (standing.js): made and changed here only, by the operator; standing.run is what
    // `harness run --grant <id>` (harness.js) calls for a scheduled task. Its session is tapped like any other, transcript included.
    'standing.list': (p) => need(standing, 'standing grants').list(p.profile),
    'standing.get': (p) => need(standing, 'standing grants').get(p.id),
    'standing.create': (p) => need(standing, 'standing grants').create(p),
    'standing.update': (p) => need(standing, 'standing grants').update(p.id, p),
    'standing.pause': (p) => need(standing, 'standing grants').pause(p.id),
    'standing.resume': (p) => need(standing, 'standing grants').resume(p.id),
    'standing.revoke': (p) => need(standing, 'standing grants').revoke(p.id),
    'standing.run': async (p) => {
      const s = await need(standing, 'standing grants').run(p.id);
      tap(s);
      return { id: s.id, identity: s.identity, workspace: s.workspace, startedAt: s.startedAt, standingGrant: s.standingGrant };
    },
  };

  /** What session.start and identity.learn share: who, where, what, and the program folders. @param {any} p */
  function startSpec(p) {
    const program = p.program ?? {};
    if (typeof program !== 'object' || Array.isArray(program)) throw new ControlError('bad_request', 'program is an object');
    return {
      // No command for an identity with a backend: its manifest sets it.
      identity: str(p.identity, 'identity'), workspace: str(p.workspace, 'workspace'), command: p.command === undefined ? undefined : str(p.command, 'command'),
      program: { readonly: strings(program.readonly, 'program.readonly'), pathDirs: strings(program.pathDirs, 'program.pathDirs'), env: program.env },
    };
  }

  /** @template T @param {T | undefined} part @param {string} what @returns {T} */
  /** A runtime by id, answering now, with one of its models. @param {unknown} id @param {unknown} model */
  async function localRuntime(id, model) {
    const r = (await discover()).find((x) => x.id === id);
    if (!r) throw new ControlError('not_found', `no local runtime ${String(id)} is answering; runtime.list shows the ones that are`);
    if (typeof model !== 'string' || !r.models.includes(model)) throw new ControlError('bad_request', `model is one of ${r.name}'s: ${r.models.slice(0, 20).join(', ')}`);
    return { id: r.id, name: r.name, port: r.port, model, apis: r.apis };
  }

  function need(part, what) {
    if (!part) throw new ControlError('not_found', `this Core has no ${what}`);
    return part;
  }

  /** @param {string} id @param {'suspended' | 'retired'} to @param {string} [reason] */
  async function deactivate(id, to, reason) {
    const identity = registry.setStatus(id, to, OPERATOR, reason);
    const mine = runner.list().filter((s) => s.identity === id);
    await Promise.all(mine.map((s) => runner.get(s.id)?.stop()));
    return { identity, stopped: mine.length };
  }

  /** @param {net.Socket} sock @param {object} msg */
  const send = (sock, msg) => { if (!sock.destroyed) sock.write(`${JSON.stringify(msg)}\n`); };

  /**
   * The window's key on a request: pairs the first one, then must match it. No key is fine (not the window).
   * @param {unknown} key @returns {'window' | 'none' | string} string: why it's refused
   */
  function windowOf(key) {
    if (key === undefined) return 'none';
    if (typeof key !== 'string' || key.length < KEY_MIN) return 'a window key is at least 43 characters';
    const saved = pairing.hash();
    const h = keyHash(key);
    if (!saved) {
      pairing.save(h);
      audit.append({
        type: 'control.paired', action: 'control.pair', identity: { subject: OPERATOR }, session_id: null, resource: { type: 'Core', id: 'window' },
        decision: { result: 'allow', policy_version: 'none', reasons: ['the first window key this Core was sent; later calls must carry it to answer approvals or change policy'] },
      });
    } else if (!crypto.timingSafeEqual(Buffer.from(h), Buffer.from(saved))) return 'another window is paired with this Core';
    windowSeenAt = Date.now();
    return 'window';
  }

  /**
   * An admin call without the window's key: a card in the window, and the call runs only on Run.
   * Refused at once when no window could answer it. The card shows the parameters, a secret's value hidden.
   * @param {string} method @param {any} params
   */
  async function confirmInWindow(method, params) {
    const where = `${method} changes what agents may do, so it runs from Houston's window, or from here once you click Run on its card there`;
    if (!approvals) throw new ControlError('needs_window', `${where}; this Core has no approval inbox`);
    if (!pairing.hash()) throw new ControlError('needs_window', `${where}; no window has paired with this Core yet: open Houston once, then try again`);
    if (Date.now() - windowSeenAt > WINDOW_SEEN_MS) throw new ControlError('needs_window', `${where}; the window isn't open: open Houston, then try again`);
    // A skill's card also says what it holds (HOU-SEC-021): its file count, warnings and the start of
    // SKILL.md, read now and with the hash the call names, so the card shows what will be installed.
    let shown = method === 'secret.set' ? { ...params, value: '(hidden)' } : params;
    if (method === 'skill.install' && skills) {
      if (typeof params?.hash !== 'string') throw new SkillError('bad_request', SKILL_HASH_NEEDED);
      const p = skills.preview(params);
      if (p.hash !== params.hash) throw new SkillError('conflict', `${params.from} isn't what was previewed (its hash is now ${p.hash.slice(0, 12)}…): preview it again`);
      shown = { ...params, skill: skillCard(p) };
    }
    // Values the vault holds are redacted, as in a tool call's card, so the audit event doesn't keep them.
    const preview = vault ? vault.redact(JSON.stringify(shown)) : JSON.stringify(shown);
    // The whole call or no card: a summary would let a restore's memory text and grants through unseen (HOU-SEC-003).
    if (preview.length > ARGS_SHOWN_MAX) throw new ControlError('bad_request', `${method}'s parameters are longer than the window's card can show (${ARGS_SHOWN_MAX} characters); split it into smaller calls`);
    const o = await approvals.ask({
      identity: CONTROL_CALLER, containment: 'unconfined', session_id: CONTROL_SESSION, workspace: 'the Control API', action: 'control.call',
      resource: { type: 'ControlMethod', id: method, args_preview: preview, args_hash: crypto.createHash('sha256').update(preview).digest('hex') }, policy_version: 'none',
    });
    if (o.result !== 'allow') throw new ControlError('denied', `${method} wasn't run: ${o.reason}`);
  }

  /** @param {net.Socket} sock @param {string} line */
  async function handle(sock, line) {
    let req;
    try { req = JSON.parse(line); } catch { /* answered below */ }
    if (!req || typeof req !== 'object' || Array.isArray(req)) {
      send(sock, { id: null, error: { code: 'bad_request', message: 'each line is one JSON object' } });
      return sock.end();
    }
    const id = typeof req.id === 'string' || typeof req.id === 'number' ? req.id : null;
    const given = typeof req.token === 'string' ? Buffer.from(req.token) : null;
    if (!given || given.length !== token.length || !crypto.timingSafeEqual(given, token)) {
      const why = given ? 'wrong token' : 'no token';
      refusals.event(why, {
        type: 'control.denied', action: 'control.call', identity: { subject: 'unknown' }, session_id: null,
        resource: { type: 'ControlMethod', id: String(req.method || '?').slice(0, 100) },
        decision: { result: 'deny', policy_version: 'none', reasons: [why] },
      });
      send(sock, { id, error: { code: 'unauthorized', message: 'bad or missing token' } });
      return sock.end();
    }
    const caller = windowOf(req.window);
    if (caller !== 'window' && caller !== 'none') {
      refusals.event(caller, {
        type: 'control.denied', action: 'control.call', identity: { subject: 'unknown' }, session_id: null,
        resource: { type: 'ControlMethod', id: String(req.method || '?').slice(0, 100) },
        decision: { result: 'deny', policy_version: 'none', reasons: [caller] },
      });
      send(sock, { id, error: { code: 'not_paired', message: `${caller}. Answering approvals and changing policy need the paired window; to pair this one instead, restart the Core with --unpair (core/README.md, "Who can call it")` } });
      return sock.end();
    }
    // Synchronous on purpose: lines after this one in the same chunk are already stream lines.
    if (req.method === 'session.attach') {
      const sid = req.params?.id;
      const t = typeof sid === 'string' ? terms.get(sid) : undefined;
      if (!t) return send(sock, { id, error: { code: 'not_found', message: 'no running session has that id' } });
      attachedTo.set(sock, sid);
      t.subs.add(sock);
      sock.on('close', () => t.subs.delete(sock));
      send(sock, { id, result: { attached: sid } });
      if (t.tail) send(sock, { data: t.tail });
      return;
    }
    const fn = typeof req.method === 'string' && Object.hasOwn(handlers, req.method) ? handlers[req.method] : null;
    if (!fn) return send(sock, { id, error: { code: 'unknown_method', message: `methods: ${METHODS.join(', ')}` } });
    const params = req.params ?? {};
    if (typeof params !== 'object' || Array.isArray(params)) return send(sock, { id, error: { code: 'bad_request', message: 'params is an object' } });
    // Only the window names a remote device (ADR-007): from anyone else `via` would forge the audit.
    if (caller !== 'window' && Object.hasOwn(params, 'via')) return send(sock, { id, error: { code: 'bad_request', message: 'via comes only from the paired window' } });
    try {
      if (caller !== 'window' && ADMIN_METHODS.includes(req.method)) await confirmInWindow(req.method, params);
      send(sock, { id, result: await fn(params) });
    } catch (e) {
      const err = /** @type {Error & { code?: string }} */ (e);
      const code = e instanceof ControlError || e instanceof RegistryError || e instanceof ApprovalError || e instanceof GatewayError || e instanceof VaultError || e instanceof StandingError || e instanceof ProfileError || e instanceof SkillError || e instanceof MemoryError ? err.code : e instanceof RunnerError ? 'refused' : 'internal';
      send(sock, { id, error: { code, message: err.message } });
    }
  }

  const server = net.createServer((sock) => {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    sock.on('error', () => { /* the client went away */ });
    sock.setEncoding('utf8');
    const tooBig = () => {
      send(sock, { id: null, error: { code: 'bad_request', message: 'a request is at most 1 MB' } });
      sock.end();
    };
    sock.on('data', splitLines((line) => {
      if (sock.writableEnded) return false;
      const sid = attachedTo.get(sock);
      if (sid) stream(sock, sid, line);
      // A throw before handle()'s own try (a busy database while pairing) answers internal, never ends the Core.
      else if (line.trim()) handle(sock, line).catch((e) => { console.error(`control: ${/** @type {Error} */ (e).message}`); send(sock, { id: null, error: { code: 'internal', message: 'the Core failed to answer that request' } }); });
    }, { maxLine: MAX_LINE, onTooLong: tooBig }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(pipe, () => { server.off('error', reject); resolve(undefined); });
  });
  const file = path.join(dir, 'control.json');
  fs.writeFileSync(file, `${JSON.stringify({ pipe, token: token.toString(), pid: process.pid })}\n`, { mode: 0o600 });

  return {
    pipe,
    /** Keep a session started elsewhere (a sub-agent, delegate.js) like one started here: its tail for attach, and its transcript. */
    tap,
    file,
    close: async () => {
      fs.rmSync(file, { force: true });
      for (const s of sockets) s.destroy();
      await new Promise((r) => server.close(() => r(undefined)));
    },
  };
}

export { callControl } from './client.js';
