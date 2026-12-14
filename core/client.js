// The client side of the Control API: where the Core's data folder is, and one call to it.
// Its own file with nothing but node built-ins, so Houston's main process and `npm run ctl`
// can talk to the Core without loading the Core (its database, runner and SDK).

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

/**
 * The one framer for newline-delimited JSON, the Control API's and MCP stdio's (HOU-ARCH-004): feed it
 * what a stream gives, and it calls onLine with each whole line, without its newline. Parsing stays the
 * caller's, since each treats a bad line its own way. onLine returning false stops it, as does a line
 * longer than maxLine, which calls onTooLong once; after that it takes nothing more.
 * @param {(line: string) => boolean | void} onLine
 * @param {{ maxLine?: number, onTooLong?: () => void }} [opts]
 * @returns {(chunk: string | Buffer) => void}
 */
export function splitLines(onLine, { maxLine = Infinity, onTooLong = () => {} } = {}) {
  const decoder = new StringDecoder('utf8');
  let buf = '';
  let stopped = false;
  const stop = (/** @type {boolean} */ tooLong) => { stopped = true; buf = ''; if (tooLong) onTooLong(); };
  return (chunk) => {
    if (stopped) return;
    buf += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      if (i > maxLine) return stop(true);
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (onLine(line) === false) return stop(false);
    }
    if (buf.length > maxLine) stop(true);
  };
}

/**
 * Where the Core keeps its state. Under the user profile on purpose: a session
 * container is denied the profile, so it cannot read this folder (abuse test AT-01).
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function dataDir(env = process.env) {
  const set = env.HOUSTON_CORE_DATA?.trim();
  if (set) {
    if (!path.isAbsolute(set)) throw new Error('HOUSTON_CORE_DATA must be an absolute path');
    return path.resolve(set);
  }
  if (env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'houston-core');
  return path.join(os.homedir(), '.houston-core');
}

/**
 * The Control API methods only the paired window may call (HOU-SEC-004, D-03): they answer
 * approvals, loosen policy, put text in front of agents, run a server outside a container, or
 * delete evidence. What only makes an inert draft (identity.create, mcp.add) or tightens (a stop,
 * a pause, a removal of a server) stays open to every caller. Anyone else holding control.json's token (ctl, a host-run MCP server, a
 * broad-access session) gets a card in the window instead, and the method runs only on its Run.
 */
export const ADMIN_METHODS = Object.freeze([
  'approval.decide', 'grant.add', 'grant.remove', 'identity.activate', 'identity.allowStanding',
  'standing.create', 'standing.update', 'standing.resume', 'mcp.update', 'mcp.install', 'mcp.pin',
  'secret.set', 'secret.delete', 'skill.install', 'memory.add', 'memory.review', 'profile.restore', 'audit.prune', 'transcript.delete',
]);

/** How long a card in the window waits for Run: the Core's approval timeout (approvals.js), and a margin. */
export const WINDOW_CONFIRM_MS = 150_000;

/** How long attaching to a session waits for the Core's first answer. */
export const ATTACH_TIMEOUT_MS = 10_000;

/**
 * Attach to a running session's terminal: its recent output first, then everything it prints,
 * on a connection of its own. Detaching (`close`) leaves the session running.
 *
 * @param {string} dir the Core's data folder
 * @param {string} id the session
 * @param {{ onData: (data: string) => void, onEnd: (end: { reason: string, exitCode: number | null }) => void }} on
 *   onEnd: once, when the session ends or the connection closes (reason `detached`)
 * @returns {Promise<{ write: (input: string) => void, resize: (rows: number, columns: number) => void, close: () => void }>}
 * @throws {Error & { code?: string }} not_found for a session that isn't running; ENOENT when the Core isn't
 */
export function attachSession(dir, id, { onData, onEnd }, { timeoutMs = ATTACH_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const { pipe, token } = JSON.parse(fs.readFileSync(path.join(dir, 'control.json'), 'utf8'));
    const sock = net.connect(pipe);
    const line = (/** @type {object} */ m) => { if (!sock.destroyed && !sock.writableEnded) sock.write(`${JSON.stringify(m)}\n`); };
    let attached = false;
    let ended = false;
    const end = (/** @type {{ reason: string, exitCode: number | null }} */ e) => { if (!ended) { ended = true; onEnd(e); } };
    sock.setEncoding('utf8');
    // A Core that takes the pipe but never answers the attach can't hang the caller (HOU-QUALITY-002).
    const timer = setTimeout(() => { sock.destroy(); reject(Object.assign(new Error(`session.attach: no answer in ${timeoutMs} ms`), { code: 'ETIMEDOUT' })); }, timeoutMs);
    sock.on('connect', () => line({ id: 1, token, method: 'session.attach', params: { id } }));
    sock.on('data', splitLines((text) => {
      let m;
      try { m = JSON.parse(text); } catch {
        clearTimeout(timer);
        sock.destroy();
        if (!attached) reject(Object.assign(new Error('session.attach: the Core sent a line that is not JSON'), { code: 'bad_reply' }));
        return false;
      }
      if (!attached) {
        clearTimeout(timer);
        if (m.error) { sock.destroy(); reject(Object.assign(new Error(m.error.message), { code: m.error.code })); return false; }
        attached = true;
        resolve({
          write: (/** @type {string} */ input) => line({ input }),
          resize: (/** @type {number} */ rows, /** @type {number} */ columns) => line({ resize: { rows, columns } }),
          close: () => sock.end(),
        });
      } else if (typeof m.data === 'string') onData(m.data);
      else if (m.end) end(m.end);
    }));
    sock.on('error', (e) => { clearTimeout(timer); if (!attached) reject(e); });
    // The Core gone, or the connection closed: the terminal has nothing more to show.
    sock.on('close', () => { if (attached) end({ reason: 'detached', exitCode: null }); });
  });
}

/**
 * Call the Core's Control API once: read control.json from the data folder, send one request,
 * wait for its answer.
 *
 * @param {string} dir the Core's data folder
 * @param {string} method
 * @param {object} [params]
 * @param {{ timeoutMs?: number, windowKey?: string }} [opts]
 *   windowKey: the window's pairing key (src/main/core.js); without it an ADMIN_METHODS call waits for a card in the window
 * @returns {Promise<any>} the result
 * @throws {Error & { code?: string }} the Core's error, with its code; ENOENT when the Core isn't running
 */
export function callControl(dir, method, params = {}, { timeoutMs = 30_000, windowKey } = {}) {
  return new Promise((resolve, reject) => {
    // Inside the promise, so a missing control.json rejects (ENOENT) instead of throwing.
    const { pipe, token } = JSON.parse(fs.readFileSync(path.join(dir, 'control.json'), 'utf8'));
    const sock = net.connect(pipe);
    const timer = setTimeout(() => { sock.destroy(); reject(Object.assign(new Error(`${method}: no answer in ${timeoutMs} ms`), { code: 'ETIMEDOUT' })); }, timeoutMs);
    sock.setEncoding('utf8');
    sock.on('connect', () => sock.write(`${JSON.stringify({ id: 1, token, method, params, ...(windowKey ? { window: windowKey } : {}) })}\n`));
    // One answer: the first line.
    sock.on('data', splitLines((text) => {
      clearTimeout(timer);
      sock.end();
      let res;
      // A reply that isn't JSON rejects; thrown here, it would escape the promise and never settle it (HOU-QUALITY-002).
      try { res = JSON.parse(text); } catch { reject(Object.assign(new Error(`${method}: the Core sent a reply that is not JSON`), { code: 'bad_reply' })); return false; }
      if (res.error) reject(Object.assign(new Error(res.error.message), { code: res.error.code }));
      else resolve(res.result);
      return false;
    }));
    sock.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}
