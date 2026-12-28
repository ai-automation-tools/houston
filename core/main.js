// The Core's entry point: `node core/main.js` (or `npm run core`).
// It takes the single-instance lock, brings the database up to date, opens the audit log,
// ends what a dead Core left running, and serves the Control API until it is stopped.

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { secureDir, secureRoots } from './acl.js';
import { createApprovals } from './approvals.js';
import { createGateway } from './gateway.js';
import { openAudit } from './audit.js';
import { dataDir } from './client.js';
import { CoreLockedError, migrate, openDb } from './db.js';
import { startControl } from './control.js';
import { OPERATOR, createRegistry, ensureOperator } from './identities.js';
import { globalDenies } from './policy.js';
import { createRunner, markInterrupted, processInfo } from './runner.js';
import { createStanding } from './standing.js';
import { createProfiles, profilesRoot } from './profiles.js';
import { quarantineRoot } from './quarantine.js';
import { createSkills, skillsRoot } from './skills.js';
import { createMemory } from './memory.js';
import { createDelegation } from './delegate.js';
import { createTranscripts } from './transcripts.js';
import { retainLogs } from './logs.js';
import { openVault } from './vault.js';

export { dataDir };

/** The app's version, for the gateway's serverInfo. */
export { secureDir };

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;


/**
 * Where the copy of a schema-v`from` database goes before an upgrade: `backups\core-v<from>-<time>.db`.
 * ponytail: every copy is kept; schema upgrades are rare and the database is small. Prune if that changes.
 * @param {string} dir the data folder
 * @param {number} from
 * @param {Date} [now]
 */
export function backupFile(dir, from, now = new Date()) {
  const folder = path.join(dir, 'backups');
  fs.mkdirSync(folder, { recursive: true });
  return path.join(folder, `core-v${from}-${now.toISOString().replace(/[:.]/g, '-')}.db`);
}

/** @param {import('node:sqlite').DatabaseSync} db @returns {{ seq: number, hash: string } | null} the audit head the database last saw */
export function readAnchor(db) {
  const r = /** @type {any} */ (db.prepare('SELECT seq, hash FROM audit_anchor WHERE id = 1').get());
  return r ? { seq: r.seq, hash: r.hash } : null;
}

/**
 * The paired window's key hash in the database (HOU-SEC-004), so a restart keeps the pairing.
 * `--unpair` at start clears it: the next window key sent pairs instead (core/README.md).
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function dbPairing(db) {
  return {
    hash: () => /** @type {any} */ (db.prepare('SELECT key_hash FROM window_pairing WHERE id = 1').get())?.key_hash ?? null,
    /** @param {string} h */
    save: (h) => { db.prepare('INSERT INTO window_pairing (id, key_hash, paired_at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET key_hash = excluded.key_hash, paired_at = excluded.paired_at').run(h, new Date().toISOString()); },
    clear: () => db.prepare('DELETE FROM window_pairing').run().changes > 0,
  };
}

/**
 * Keep the audit log's head in the database (HOU-SEC-012): at start and stop, after each session
 * ends and hourly. The next start checks the log still reaches it.
 * @param {import('node:sqlite').DatabaseSync} db @param {{ seq: number, hash: string } | null} head @param {Date} [now]
 */
export function saveAnchor(db, head, now = new Date()) {
  if (!head) return;
  db.prepare('INSERT INTO audit_anchor (id, seq, hash, at) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET seq = excluded.seq, hash = excluded.hash, at = excluded.at')
    .run(head.seq, head.hash, now.toISOString());
}

/** The tables that say what an agent may do and run (HOU-SEC-022). grants is what policy_version hashes. */
export const STATE_TABLES = ['grants', 'identities', 'mcp_servers', 'standing_grants', 'memories', 'skills', 'profiles'];

/**
 * A hash of each STATE_TABLES table's rows, which `core.stop` records so the next start can tell
 * whether the database changed while the Core was stopped (HOU-SEC-022).
 * @param {import('node:sqlite').DatabaseSync} db @returns {Record<string, string>}
 */
export function stateHashes(db) {
  return Object.fromEntries(STATE_TABLES.map((t) => [t, crypto.createHash('sha256').update(JSON.stringify(db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all())).digest('hex').slice(0, 16)]));
}

/**
 * The tables that differ from what the last clean stop recorded: none when the last event the
 * database anchored isn't a `core.stop` with hashes (a crash, a Core older than this check), or when
 * a migration just changed the schema.
 * @param {any} anchored the audit log's anchored event @param {Record<string, string>} now stateHashes(db)
 */
export function changedOffline(anchored, now) {
  const was = anchored?.type === 'core.stop' ? anchored.state : null;
  if (!was || typeof was !== 'object') return [];
  return STATE_TABLES.filter((t) => was[t] !== now[t]);
}

/**
 * The note `Register-HoustonCore.ps1 -RestoreBackup` leaves in the data folder for the next start:
 * which backup it put back, and when. Read once and removed; null when there is none.
 * @param {string} dir the data folder
 * @returns {{ backup: string, at: string } | null}
 */
export function takeRestoreNote(dir) {
  const file = path.join(dir, 'restore.json');
  if (!fs.existsSync(file)) return null;
  /** @type {any} */
  let raw = {};
  // Windows PowerShell writes a byte-order mark; a note that can't be read still says a restore happened.
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) ?? {}; } catch { /* named as unreadable below */ }
  fs.rmSync(file, { force: true });
  const text = (/** @type {unknown} */ v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  return { backup: text(raw.backup), at: text(raw.at) };
}

/**
 * Start the Core in `dir`.
 *
 * @param {string} [dir]
 * @returns {{ dir: string, db: import('node:sqlite').DatabaseSync, schema: { from: number, to: number, backup?: string }, audit: ReturnType<typeof openAudit>, interrupted: string[], changedOffline: string[], close: () => void }}
 * @throws {import('./db.js').CoreLockedError} when a Core already runs on `dir`
 */
export function start(dir = dataDir()) {
  fs.mkdirSync(dir, { recursive: true });
  // Its long, final spelling: the path rules refuse 8.3 names like C:\Users\RUNNER~1, which TEMP can hold.
  dir = fs.realpathSync.native(dir);
  secureDir(dir);
  const db = openDb(path.join(dir, 'core.db'));
  try {
    // Before an upgrade, a copy of the database as it was, in the data folder (every session is denied it).
    const schema = migrate(db, undefined, { backup: (v) => backupFile(dir, v) });
    // After the lock on purpose: the log has one writer because the database has one owner.
    const audit = openAudit(path.join(dir, 'audit'), { anchor: readAnchor(db) });
    // The Node it runs on, so a runtime that moved (ADR-006) shows in the log (HOU-RELEASE-004).
    audit.system('core.start', { node: process.version, ...(schema.from < schema.to ? { migration: schema } : {}) });
    // Before the Core writes anything: what changed since the last clean stop, by something other
    // than the Core (a same-user process editing core.db, HOU-SEC-022). A migration changes rows itself.
    const changed = schema.from < schema.to ? [] : changedOffline(audit.anchored, stateHashes(db));
    // After a crash (or a killed Core) the anchor is an hourly or session-end one: nothing to compare,
    // which is said rather than passed over, since a stopped Core's database is what an edit needs.
    if (schema.from === schema.to && audit.anchored && audit.anchored.type !== 'core.stop') {
      audit.system('db.state_unverified', {
        decision: { result: 'allow', policy_version: 'none', reasons: [`the Core didn't stop cleanly last time (its last anchored event is ${audit.anchored.type} at ${audit.anchored.time}), so a change to its database since can't be told apart`] },
      });
    }
    if (changed.length) {
      audit.system('db.changed_offline', {
        decision: { result: 'deny', policy_version: 'none', reasons: [`${changed.join(', ')} changed while the Core was stopped, after its clean stop at ${audit.anchored.time}: not through the Core, so nothing audited the change`] },
        changed, stopped_at: audit.anchored.time,
      });
    }
    // A database older than the log: after a clean stop the log ends at the anchor, so events past it
    // mean core.db is a copy from before them. The restore switch says so in a note; without one it's
    // an alarm. Either way a grant, identity or secret changed since may be back as it was.
    const note = takeRestoreNote(dir);
    const behind = audit.anchored?.type === 'core.stop' ? audit.beyond : 0;
    if (note || behind) {
      audit.system('db.restored', {
        decision: {
          result: note ? 'allow' : 'deny', policy_version: 'none',
          reasons: [note
            ? `the operator restored the database from the backup ${note.backup || '(unnamed)'} with Register-HoustonCore.ps1 -RestoreBackup${note.at ? ` at ${note.at}` : ''}; the audit log holds ${audit.beyond} event(s) from after that copy was taken, and what they changed is as it was before them`
            : `the database is ${behind} event(s) older than the audit log and no restore was recorded: core.db was replaced by an older copy, or the Core stopped during its last start`],
        },
        behind: audit.beyond, ...(note ? { backup: note.backup, restored_at: note.at } : {}),
      });
    }
    saveAnchor(db, audit.head());
    // Sessions a dead Core left open: end any container still running, close the record (AT-16).
    // The operator owns every other identity, so it exists from the first start.
    ensureOperator(db, audit);
    const interrupted = markInterrupted(db, audit);
    return { dir, db, schema, audit, interrupted, changedOffline: changed, close: () => { audit.system('core.stop', { state: stateHashes(db) }); saveAnchor(db, audit.head()); audit.close(); db.close(); } };
  } catch (e) {
    db.close();
    throw e;
  }
}

/**
 * Where session temp folders go. A session can't have its temp folder in the user profile
 * (the profile is denied), so not next to the data folder. Restricted to the operator at start (coreRoots).
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function sessionTemp(env = process.env) {
  const set = env.HOUSTON_SESSION_TEMP?.trim();
  if (set) {
    if (!path.isAbsolute(set)) throw new Error('HOUSTON_SESSION_TEMP must be an absolute path');
    return path.resolve(set);
  }
  return path.join(env.ProgramData ?? 'C:\\ProgramData', 'houston-core', 'sessions');
}

/**
 * Where each backend identity's CLI home goes (core/backends.js): beside the data folder, so
 * in the profile, which only that identity's own sessions are granted a folder of. Restricted
 * to the operator like the data folder; it holds each identity's sign-in.
 * @param {string} dir the data folder
 * @returns {string}
 */
export function agentsRoot(dir) {
  const root = path.join(path.dirname(dir), 'houston-agents');
  fs.mkdirSync(root, { recursive: true });
  secureDir(root);
  return root;
}

/**
 * The Core's folders outside the data folder, for secureRoots (HOU-SEC-007): the session and quarantine
 * roots (and their ProgramData parent, unless HOUSTON_SESSION_TEMP chose another place), skills, profiles.
 * @param {string} dir the data folder @param {Record<string, string | undefined>} [env]
 */
export function coreRoots(dir, env = process.env) {
  const temp = sessionTemp(env);
  return [...(env.HOUSTON_SESSION_TEMP?.trim() ? [] : [path.dirname(temp)]), temp, quarantineRoot(temp), skillsRoot(dir), profilesRoot(dir)];
}

/**
 * Append one line to <data>/core.log. A Core started hidden at logon has no console, so this
 * is where its start line and a failure to start can be read.
 * Past 1 MB it becomes core.log.1 (one old copy kept), as the app's own logs do.
 * @param {string} dir @param {object} entry
 */
function logLine(dir, entry) {
  try {
    const file = path.join(dir, 'core.log');
    if ((fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0) > 1024 * 1024) fs.renameSync(file, `${file}.1`);
    fs.appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...entry })}\n`);
  } catch { /* nowhere better to say it */ }
}

if (import.meta.main) {
  /** @type {string | undefined} */
  let dir;
  try {
    dir = dataDir();
    const core = start(dir);
    for (const b of core.audit.newBreaks) {
      console.error(`audit chain break: ${b.segment} line ${b.line}: ${b.reason}`);
      logLine(core.dir, { event: 'audit.break', ...b });
    }
    // Sessions are Windows containers, so elsewhere (CI on Linux) the Core only holds its lock.
    const win32 = process.platform === 'win32';
    if (win32) secureRoots(coreRoots(core.dir));
    const approvals = createApprovals({ audit: core.audit });
    // The same globals the runner uses, so both record the same policy version. Windows paths, so Windows only.
    const registry = win32 ? createRegistry({ db: core.db, audit: core.audit, globals: globalDenies({ home: os.homedir(), coreDir: core.dir }), quarantineRoot: quarantineRoot(sessionTemp()) }) : undefined;
    const vault = win32 ? await openVault({ db: core.db, dir: core.dir, audit: core.audit }) : undefined;
    if (vault) core.audit.useRedact(vault.redact);
    const where = { coreDir: core.dir, tempRoot: win32 ? sessionTemp() : '', agentsRoot: win32 ? agentsRoot(core.dir) : '' };
    const gateway = vault && registry ? createGateway({ db: core.db, audit: core.audit, vault, registry, approvals, ...where, version: VERSION }) : undefined;
    const skills = win32 ? createSkills({ db: core.db, audit: core.audit, root: skillsRoot(core.dir) }) : undefined;
    const runner = win32 ? createRunner({ db: core.db, audit: core.audit, ...where, approvals, gateway, skills }) : null;
    const standing = runner ? createStanding({ db: core.db, audit: core.audit, runner }) : undefined;
    const profiles = createProfiles({ db: core.db, audit: core.audit, root: win32 ? profilesRoot(core.dir) : undefined, quarantine: win32 ? quarantineRoot(sessionTemp()) : undefined });
    const transcripts = runner ? createTranscripts({ dir: path.join(core.dir, 'transcripts'), audit: core.audit, exact: vault?.redact, reserve: () => core.audit.bytes() }) : undefined;
    // The log cap (LOG-04): at start, hourly and after each session ends (HOU-SEC-015), transcripts first, then the oldest audit segments.
    // Then the audit head is anchored in the database (HOU-SEC-012).
    const retain = () => {
      try { for (const s of retainLogs({ audit: core.audit, transcripts })) logLine(core.dir, { event: 'audit.pruned', segment: s }); } catch (e) { logLine(core.dir, { event: 'retention.error', error: /** @type {Error} */ (e).message }); }
      try { saveAnchor(core.db, core.audit.head()); } catch (e) { logLine(core.dir, { event: 'anchor.error', error: /** @type {Error} */ (e).message }); }
    };
    retain();
    setInterval(retain, 60 * 60 * 1000).unref();
    // Sub-agents (H5): the gateway's harness.delegate tool, which needs the runner, made after it.
    // Its children are tapped like any session (their output read, their transcript kept) by the Control API, made below.
    /** @type {Awaited<ReturnType<typeof startControl>> | null} */
    let control = null;
    const memory = createMemory({ db: core.db, audit: core.audit, redact: vault?.redact });
    gateway?.useMemory(memory);
    if (gateway && runner && registry) gateway.useDelegation(createDelegation({ db: core.db, registry, runner, transcripts, tap: (s) => control?.tap(s) }));
    const pairing = dbPairing(core.db);
    if (process.argv.includes('--unpair') && pairing.clear()) {
      core.audit.append({
        type: 'control.unpaired', action: 'control.unpair', identity: { subject: OPERATOR }, session_id: null, resource: { type: 'Core', id: 'window' },
        decision: { result: 'allow', policy_version: 'none', reasons: ['the Core was started with --unpair; the next window key sent pairs'] },
      });
    }
    control = runner && registry ? await startControl({ dir: core.dir, runner, audit: core.audit, schema: core.schema.to, approvals, transcripts, registry, gateway, vault, standing, profiles, skills, memory, onSessionEnd: retain, pairing }) : null;
    if (!control) setInterval(() => {}, 2 ** 30);
    const line = { event: 'core.start', pid: process.pid, node: process.version, dir: core.dir, schema: core.schema, auditBreaks: core.audit.breaks.length, changedOffline: core.changedOffline, interrupted: core.interrupted.length, pipe: control?.pipe ?? null };
    console.log(JSON.stringify(line));
    logLine(core.dir, line);
    let stopping = false;
    const stop = async (/** @type {string} */ why) => {
      if (stopping) return;
      stopping = true;
      await runner?.stopAll();
      await control?.close();
      core.close();
      logLine(core.dir, { event: 'core.stop', pid: process.pid, why });
      process.exit(0);
    };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    // Started by a Scheduled Task under conhost, ending the task kills conhost but not the Core,
    // so with this flag the Core stops (sessions first) once the process that started it is gone.
    // ponytail: checks the parent's pid only; a pid reused within 2 s would keep the Core up.
    // An installed Core is `cmd /c set ELECTRON_RUN_AS_NODE=1&& Houston.exe …` under conhost (ADR-006),
    // and cmd outlives a killed conhost, so then the Core watches cmd's parent instead.
    if (process.argv.includes('--exit-with-parent')) {
      let parent = process.ppid;
      try { const p = processInfo(parent); if (p?.name.toLowerCase() === 'cmd.exe' && p.ppid) parent = p.ppid; } catch (e) { logLine(dir, { event: 'core.warning', pid: process.pid, warning: `watching the direct parent: ${/** @type {Error} */ (e).message}` }); }
      setInterval(() => {
        try { process.kill(parent, 0); } catch (e) { if (/** @type {any} */ (e).code === 'ESRCH') void stop('its parent process ended'); }
      }, 2000).unref();
    }
  } catch (e) {
    const message = /** @type {Error} */ (e).message;
    console.error(message);
    if (dir && fs.existsSync(dir)) logLine(dir, { event: 'core.error', pid: process.pid, error: message, alreadyRunning: e instanceof CoreLockedError });
    process.exit(e instanceof CoreLockedError ? 2 : 1);
  }
}
