// The remote window (ADR-007): Houston's own renderer, served on 127.0.0.1 for `tailscale serve`
// to put on the operator's tailnet, to a paired device that unlocks with a passkey. Every request
// passes the Host, tailnet-login and Origin checks (src/shared/remote.js); everything past the
// unlock page needs the device's cookie and an unlock; a call runs the same handler the window's
// IPC channel runs, only for a channel whose class this build serves. No Electron here: main
// passes in the handlers, the notifier and the file, so tests drive the real server over HTTP.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import * as passkeys from '@simplewebauthn/server';
import { shellFile } from './shellguard.js';
import { remoteHtml } from '../remote/page.js';
import { remoteCaller } from './remote-caller.js';
import {
  BODY_MAX, CALL_BURST, CALLS_PER_SECOND, CHALLENGE_TTL_MS, CODE_TRIES, CODE_TTL_MS, DEVICE_TTL_MS, LOCKOUT_FAILURES,
  STEP_UP_TTL_MS, STEP_UPS_PER_DEVICE, channelAccess, elevatedWhat, codeMatches, cookieToken, deviceLive, deviceName, eventServed, pairCode, remoteConfig,
  REFUSALS_LOGGED_PER_MINUTE, remoteLogLine, requestRefusal, serveCommand, setCookie, unlocked,
} from '../shared/remote.js';

/**
 * What an elevated call's step-up is bound to: the channel and its exact arguments as JSON. The
 * step-up's challenge carries this hash, so an assertion made for one call is no good for another.
 * @param {unknown} channel @param {unknown[]} args
 */
export const callHash = (channel, args) => createHash('sha256').update(`${String(channel)}\0${JSON.stringify(args)}`).digest('hex');

/** How often open event streams get a keep-alive and a check that their unlock still holds. */
const SWEEP_MS = 25_000;

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.map': 'application/json',
});

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** @param {string} token */
const hash = (token) => createHash('sha256').update(token).digest('hex');

/**
 * @typedef {{ id: string, publicKey: string, counter: number, transports?: string[] }} StoredCredential publicKey base64url
 * @typedef {{ id: string, name: string, tokenHash: string, credential: StoredCredential, pairedAt: number, lastSeen: number, expires: number, failures: number, locked: boolean }} Device
 * @typedef {{ config: ReturnType<typeof remoteConfig>, devices: Device[] }} State
 */

/**
 * @param {{
 *   file: string,
 *   routes: [string, string][],
 *   rendererIndex: string,
 *   handlers: Map<string, (...args: any[]) => unknown>,
 *   log: (line: string) => void,
 *   notify: (title: string, body: string) => void,
 *   changed: () => void,
 *   webauthn?: Pick<typeof passkeys, 'generateRegistrationOptions' | 'verifyRegistrationResponse' | 'generateAuthenticationOptions' | 'verifyAuthenticationResponse'>,
 *   now?: () => number,
 * }} deps `file`: remote.json in the profile; `routes`: the folders the page is served from, first match
 *   wins; `rendererIndex`: src/renderer/index.html; `handlers`: the window's IPC handlers by channel
 */
export function createRemote({ file, routes, rendererIndex, handlers, log, notify, changed, webauthn = passkeys, now = Date.now }) {
  /** @type {State} */
  const state = load();
  /** @type {Map<string, { unlockedAt: number, lastActive: number }>} */
  const unlocks = new Map();
  /** @type {Map<string, { challenge: string, expires: number }>} */
  const challenges = new Map();
  /** @type {Map<string, { challenge: string, name: string, expires: number }>} */
  const pending = new Map();
  /** Step-ups waiting for their call, by challenge. @type {Map<string, { device: string, channel: string, hash: string, expires: number }>} */
  const stepUps = new Map();
  /** @type {{ code: string, expires: number, tries: number } | null} */
  let pairing = null;
  /** @type {Map<string, Set<http.ServerResponse>>} */
  const streams = new Map();
  /** @type {http.Server | null} */
  let server = null;
  /** @type {string | null} */
  let listenError = null;
  /** @type {NodeJS.Timeout | null} */
  let sweeper = null;

  /** @returns {State} */
  function load() {
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { config: remoteConfig(s.config), devices: Array.isArray(s.devices) ? s.devices : [] };
    } catch {
      return { config: remoteConfig({}), devices: [] };
    }
  }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }

  /** @param {{ device?: Device, channel?: string, cls?: string, outcome: string }} e */
  const record = (e) => log(remoteLogLine({ time: new Date(now()).toISOString(), device: e.device?.name, channel: e.channel, cls: e.cls, outcome: e.outcome }));

  const origin = () => `https://${state.config.host}`;

  /** The paired device a request's cookie names, if it may still unlock. Expired devices are dropped. @param {http.IncomingMessage} req */
  function deviceFor(req) {
    const token = cookieToken(req.headers.cookie);
    if (!token) return null;
    const h = hash(token);
    const d = state.devices.find((x) => x.tokenHash === h);
    if (!d) return null;
    if (d.expires <= now() && !d.locked) {
      forget(d.id);
      record({ device: d, outcome: 'expired' });
      return null;
    }
    return deviceLive(d, now()) ? d : null;
  }

  /** @param {string} id */
  function closeStreams(id) {
    for (const res of streams.get(id) ?? []) {
      res.write('event: locked\ndata: {}\n\n');
      res.end();
    }
    streams.delete(id);
  }

  /** @param {string} id */
  function forget(id) {
    state.devices = state.devices.filter((d) => d.id !== id);
    unlocks.delete(id);
    challenges.delete(id);
    dropStepUps(id);
    closeStreams(id);
    save();
  }

  /** @param {Device} d */
  const isUnlocked = (d) => unlocked(unlocks.get(d.id), now());

  /** @param {http.ServerResponse} res @param {number} status @param {unknown} body @param {Record<string, string>} [headers] */
  function json(res, status, body, headers = {}) {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body ?? null));
  }

  /** @param {http.IncomingMessage} req @returns {Promise<any>} */
  function readBody(req) {
    return new Promise((resolve, reject) => {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) { reject(Object.assign(new Error('JSON only'), { status: 415 })); return; }
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      req.on('data', (/** @type {Buffer} */ c) => {
        size += c.length;
        if (size > BODY_MAX) { reject(Object.assign(new Error('Too large'), { status: 413 })); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null')); } catch { reject(Object.assign(new Error('Bad JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  /** @param {http.ServerResponse} res @param {string} location */
  function redirect(res, location) {
    res.writeHead(302, { ...SECURITY_HEADERS, Location: location });
    res.end();
  }

  /** @param {http.ServerResponse} res @param {string} pathname */
  function serveFile(res, pathname) {
    if (pathname === '/index.html') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES['.html'] });
      res.end(remoteHtml(fs.readFileSync(rendererIndex, 'utf8')));
      return;
    }
    const f = shellFile(`acc://shell${pathname}`, routes);
    if (!f || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) { json(res, 404, { error: 'Not found.' }); return; }
    const stream = fs.createReadStream(f);
    stream.on('error', () => { if (res.headersSent) res.destroy(); else json(res, 404, { error: 'Not found.' }); });
    stream.once('open', () => {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': TYPES[path.extname(f).toLowerCase()] ?? 'application/octet-stream' });
      stream.pipe(res);
    });
  }

  // Pairing: a right code opens a passkey registration; its verification makes the device.
  /** @param {any} body */
  async function pairOptions(body) {
    const p = pairing;
    if (!p || p.expires <= now()) return { status: 403, body: { error: 'No pairing code is open. Start one in Settings › Remote on the PC.' } };
    if (!codeMatches(body?.code, p.code)) {
      p.tries += 1;
      if (p.tries >= CODE_TRIES) { pairing = null; changed(); }
      record({ outcome: 'pair: wrong code' });
      return { status: 403, body: { error: 'That code is wrong.' } };
    }
    const name = deviceName(body?.name);
    pairing = null;
    changed();
    const options = await webauthn.generateRegistrationOptions({
      rpName: 'Houston', rpID: state.config.host, userName: name, attestationType: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    const id = randomUUID();
    pending.set(id, { challenge: options.challenge, name, expires: now() + CHALLENGE_TTL_MS });
    return { status: 200, body: { pending: id, options } };
  }

  /** @param {any} body @returns {Promise<{ status: number, body: unknown, headers?: Record<string, string> }>} */
  async function pairVerify(body) {
    const key = String(body?.pending);
    const p = pending.get(key);
    pending.delete(key);
    if (!p || p.expires <= now()) return { status: 403, body: { error: 'Pairing timed out. Start again on the PC.' } };
    /** @type {any} */
    let v;
    try {
      v = await webauthn.verifyRegistrationResponse({ response: body?.response, expectedChallenge: p.challenge, expectedOrigin: origin(), expectedRPID: state.config.host, requireUserVerification: true });
    } catch { v = { verified: false }; }
    if (!v.verified || !v.registrationInfo) {
      record({ outcome: 'pair: passkey refused' });
      return { status: 403, body: { error: 'The passkey could not be checked.' } };
    }
    const c = v.registrationInfo.credential;
    const token = randomBytes(32).toString('base64url');
    /** @type {Device} */
    const d = {
      id: randomUUID(), name: p.name, tokenHash: hash(token),
      credential: { id: c.id, publicKey: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter, transports: c.transports },
      pairedAt: now(), lastSeen: now(), expires: now() + DEVICE_TTL_MS, failures: 0, locked: false,
    };
    state.devices.push(d);
    save();
    unlocks.set(d.id, { unlockedAt: now(), lastActive: now() });
    record({ device: d, outcome: 'paired' });
    notify('Houston: a device was paired', `${d.name} can open the remote window. Revoke it in Settings › Remote if that wasn't you.`);
    changed();
    return { status: 200, body: { ok: true }, headers: { 'Set-Cookie': setCookie(token, DEVICE_TTL_MS) } };
  }

  /** @param {Device} d */
  async function unlockOptions(d) {
    const options = await webauthn.generateAuthenticationOptions({
      rpID: state.config.host, userVerification: 'required',
      allowCredentials: [{ id: d.credential.id, transports: /** @type {any} */ (d.credential.transports) }],
    });
    challenges.set(d.id, { challenge: options.challenge, expires: now() + CHALLENGE_TTL_MS });
    return options;
  }

  /**
   * A passkey assertion from the device's own credential, for this challenge, with user verification.
   * A good one moves the credential's counter on.
   * @param {Device} d @param {any} response @param {string} expectedChallenge
   */
  async function verifyAssertion(d, response, expectedChallenge) {
    if (response?.id !== d.credential.id) return false;
    try {
      const v = await webauthn.verifyAuthenticationResponse({
        response, expectedChallenge, expectedOrigin: origin(), expectedRPID: state.config.host, requireUserVerification: true,
        credential: { id: d.credential.id, publicKey: new Uint8Array(Buffer.from(d.credential.publicKey, 'base64url')), counter: d.credential.counter, transports: /** @type {any} */ (d.credential.transports) },
      });
      if (!v.verified) return false;
      // Never backwards: two step-ups can finish out of order. ponytail: a counting authenticator can
      // still refuse the later-arriving lower count; platform passkeys keep 0, so it doesn't arise.
      d.credential.counter = Math.max(d.credential.counter, v.authenticationInfo.newCounter);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * A failed unlock or step-up: five in a row lock the device until it's paired again at the PC.
   * @param {Device} d @param {'unlock' | 'step-up'} what
   */
  function failed(d, what) {
    d.failures += 1;
    if (d.failures >= LOCKOUT_FAILURES) {
      d.locked = true;
      closeStreams(d.id);
      unlocks.delete(d.id);
      dropStepUps(d.id);
      notify('Houston: a device was locked out', `${d.name} failed ${LOCKOUT_FAILURES} passkey checks in a row. Pair it again on the PC to use it.`);
    }
    save();
    record({ device: d, outcome: d.locked ? `${what}: refused, locked out` : `${what}: refused` });
    changed();
  }

  /** @param {string} id */
  function dropStepUps(id) {
    for (const [k, v] of stepUps) if (v.device === id) stepUps.delete(k);
  }

  /** @param {Device} d @param {any} body */
  async function unlockVerify(d, body) {
    const ch = challenges.get(d.id);
    challenges.delete(d.id);
    const ok = Boolean(ch && ch.expires > now()) && await verifyAssertion(d, body?.response, /** @type {{ challenge: string }} */ (ch).challenge);
    if (!ok) {
      failed(d, 'unlock');
      return false;
    }
    d.failures = 0;
    d.lastSeen = now();
    d.expires = now() + DEVICE_TTL_MS;
    save();
    unlocks.set(d.id, { unlockedAt: now(), lastActive: now() });
    record({ device: d, outcome: 'unlocked' });
    notify('Houston: the remote window was unlocked', `From ${d.name}.`);
    changed();
    return true;
  }

  /**
   * A passkey challenge for one elevated call: a fresh nonce and the hash of the channel and its
   * arguments, good for that call once, for STEP_UP_TTL_MS.
   * @param {Device} d @param {any} body
   */
  async function stepUpOptions(d, body) {
    const channel = body?.channel;
    const access = channelAccess(channel);
    if (!access.ok || access.cls !== 'elevated') return { status: 400, body: { error: 'That call needs no passkey check.' } };
    if (!takeToken(d.id)) return { status: 429, body: { error: 'Too many calls: slow down.' } };
    const args = Array.isArray(body?.args) ? body.args : [];
    const t = now();
    const mine = [...stepUps].filter(([, v]) => v.device === d.id);
    for (const [k, v] of mine) if (v.expires <= t) stepUps.delete(k);
    const live = mine.filter(([, v]) => v.expires > t);
    if (live.length >= STEP_UPS_PER_DEVICE) stepUps.delete(live[0][0]);
    const challenge = Buffer.concat([randomBytes(32), Buffer.from(callHash(channel, args), 'hex')]);
    const options = await webauthn.generateAuthenticationOptions({
      rpID: state.config.host, userVerification: 'required', timeout: STEP_UP_TTL_MS, challenge: new Uint8Array(challenge),
      allowCredentials: [{ id: d.credential.id, transports: /** @type {any} */ (d.credential.transports) }],
    });
    stepUps.set(options.challenge, { device: d.id, channel, hash: callHash(channel, args), expires: t + STEP_UP_TTL_MS });
    return { status: 200, body: options };
  }

  /**
   * The step-up an elevated call carries: made for this device, this channel and these exact arguments,
   * not yet used and not expired, and signed by the device's passkey with user verification. Used up
   * whether it passes or not. 'stale' (used, run out or pushed out by newer ones, as a slow or busy
   * phone can do) isn't held against the device; 'bad' (another call's, or a bad signature) is.
   * @param {Device} d @param {string} channel @param {unknown[]} args @param {any} assertion
   * @returns {Promise<'ok' | 'stale' | 'bad'>}
   */
  async function stepUpCheck(d, channel, args, assertion) {
    const key = typeof assertion?.challenge === 'string' ? assertion.challenge : '';
    const s = stepUps.get(key);
    stepUps.delete(key);
    if (!s || s.device !== d.id || s.expires <= now()) return 'stale';
    if (s.channel !== channel || s.hash !== callHash(channel, args)) return 'bad';
    return (await verifyAssertion(d, assertion.response, key)) ? 'ok' : 'bad';
  }

  /** @param {Device} d */
  function touch(d) {
    const u = unlocks.get(d.id);
    if (u) u.lastActive = now();
    d.lastSeen = now();
  }

  /** Each device's call budget: a token bucket. @type {Map<string, { tokens: number, at: number }>} */
  const buckets = new Map();
  /** @param {string} id */
  function takeToken(id) {
    const t = now();
    const b = buckets.get(id) ?? { tokens: CALL_BURST, at: t };
    b.tokens = Math.min(CALL_BURST, b.tokens + ((t - b.at) / 1000) * CALLS_PER_SECOND);
    b.at = t;
    buckets.set(id, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
  let refusals = { minute: 0, count: 0 };
  function refusalLogOk() {
    const minute = Math.floor(now() / 60_000);
    if (refusals.minute !== minute) refusals = { minute, count: 0 };
    refusals.count += 1;
    return refusals.count <= REFUSALS_LOGGED_PER_MINUTE;
  }

  /** @param {Device} d @param {any} body */
  async function call(d, body) {
    const channel = body?.channel;
    const access = channelAccess(channel);
    if (!access.ok) {
      record({ device: d, channel: String(channel).slice(0, 64), cls: access.cls, outcome: 'refused' });
      return { status: 403, body: { error: access.why } };
    }
    const fn = handlers.get(/** @type {string} */ (channel));
    if (typeof fn !== 'function') return { status: 404, body: { error: 'Not available.' } };
    if (!takeToken(d.id)) return { status: 429, body: { error: 'Too many calls: slow down.' } };
    touch(d);
    const args = Array.isArray(body?.args) ? body.args : [];
    // A device sees the last scan; only the PC forces a full rescan of the disk.
    if (channel === 'hub:scan') args.length = 0;
    if (access.cls === 'elevated') {
      if (!body?.assertion) return { status: 403, body: { error: 'This needs a passkey check on the device.' } };
      const check = await stepUpCheck(d, /** @type {string} */ (channel), args, body.assertion);
      if (check === 'stale') {
        record({ device: d, channel, cls: access.cls, outcome: 'step-up: ran out' });
        return { status: 403, body: { error: 'The passkey check ran out or was used already: try again.' } };
      }
      if (check === 'bad') {
        failed(d, 'step-up');
        return { status: 403, body: { error: d.locked ? 'The passkey check failed too often: pair this device again at the PC.' : 'The passkey check failed.' } };
      }
      d.failures = 0;
      save();
      notify('Houston: a remote device acted', `${d.name} ${elevatedWhat(/** @type {string} */ (channel))}.`);
    }
    try {
      // The name and the start of the id: two devices can share a name.
      const result = await remoteCaller.run(`${d.name} (${d.id.slice(0, 8)})`, () => fn(...args));
      record({ device: d, channel, cls: access.cls, outcome: access.cls === 'elevated' ? 'ok, with a passkey' : 'ok' });
      return { status: 200, body: { result } };
    } catch (err) {
      record({ device: d, channel, cls: access.cls, outcome: 'error' });
      return { status: 400, body: { error: err instanceof Error ? err.message : String(err) } };
    }
  }

  /** @param {Device} d @param {http.ServerResponse} res */
  function openStream(d, res) {
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
    res.write(': open\n\n');
    const set = streams.get(d.id) ?? new Set();
    set.add(res);
    streams.set(d.id, set);
    res.on('close', () => set.delete(res));
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
  async function onRequest(req, res) {
    const pathname = new URL(req.url ?? '/', 'http://remote').pathname;
    const method = req.method ?? 'GET';
    const h = req.headers;
    const why = requestRefusal({
      method, path: pathname, host: h.host, login: /** @type {string | undefined} */ (h['tailscale-user-login']),
      origin: /** @type {string | undefined} */ (h.origin), fetchSite: /** @type {string | undefined} */ (h['sec-fetch-site']),
    }, state.config);
    if (why) {
      if (refusalLogOk()) record({ channel: pathname.slice(0, 64), outcome: `refused: ${why}` });
      json(res, 403, { error: 'Refused.' });
      return;
    }
    const device = deviceFor(req);
    const open = device !== null && isUnlocked(device);

    if (method === 'GET') {
      if (pathname === '/') return redirect(res, '/index.html');
      if (pathname === '/api/state') return json(res, 200, { paired: device !== null, unlocked: open, name: device?.name ?? null });
      if (pathname === '/api/events') {
        if (!device || !open) return json(res, 401, { error: 'Locked.' });
        touch(device);
        return openStream(device, res);
      }
      if (pathname.startsWith('/remote/')) return serveFile(res, pathname);
      if (!device || !open) return pathname.endsWith('.html') ? redirect(res, '/remote/unlock.html') : json(res, 401, { error: 'Locked.' });
      touch(device);
      return serveFile(res, pathname);
    }
    if (method !== 'POST') return json(res, 405, { error: 'Not allowed.' });

    let body;
    try { body = await readBody(req); } catch (err) { return json(res, /** @type {any} */ (err).status ?? 400, { error: /** @type {Error} */ (err).message }); }
    try {
      if (pathname === '/api/pair/options') { const r = await pairOptions(body); return json(res, r.status, r.body); }
      if (pathname === '/api/pair/verify') { const r = await pairVerify(body); return json(res, r.status, r.body, r.headers); }
      if (!device) return json(res, 401, { error: 'This device is not paired, or was revoked or locked out.' });
      if (pathname === '/api/unlock/options') return json(res, 200, await unlockOptions(device));
      if (pathname === '/api/unlock/verify') return (await unlockVerify(device, body)) ? json(res, 200, { ok: true }) : json(res, 401, { error: 'Not unlocked.' });
      if (pathname === '/api/lock') {
        unlocks.delete(device.id);
        closeStreams(device.id);
        record({ device, outcome: 'locked by the device' });
        changed();
        return json(res, 200, { ok: true });
      }
      if (!open) return json(res, 401, { error: 'Locked.' });
      if (pathname === '/api/stepup/options') { const r = await stepUpOptions(device, body); return json(res, r.status, r.body); }
      if (pathname === '/api/call') { const r = await call(device, body); return json(res, r.status, r.body); }
    } catch (err) {
      return json(res, 400, { error: err instanceof Error ? err.message : String(err) });
    }
    return json(res, 404, { error: 'Not found.' });
  }

  // Keep streams alive, and end those whose unlock ran out (idle or 8 hours).
  function sweep() {
    let any = false;
    for (const [id, set] of streams) {
      const d = state.devices.find((x) => x.id === id);
      if (!d || !isUnlocked(d)) { closeStreams(id); unlocks.delete(id); any = true; continue; }
      for (const res of set) res.write(': keep-alive\n\n');
    }
    for (const [id, u] of unlocks) if (!unlocked(u, now())) { unlocks.delete(id); any = true; }
    if (any) changed();
  }

  async function start() {
    stop();
    if (!state.config.enabled) return;
    const s = http.createServer((req, res) => { onRequest(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: 'Failed.' }); else res.end(); }); });
    try {
      await new Promise((resolve, reject) => { s.once('error', reject); s.listen(state.config.port, '127.0.0.1', () => resolve(undefined)); });
      server = s;
      listenError = null;
      sweeper = setInterval(sweep, SWEEP_MS);
      sweeper.unref?.();
      record({ outcome: `listening on 127.0.0.1:${state.config.port}` });
    } catch (err) {
      listenError = err instanceof Error ? err.message : String(err);
      record({ outcome: `could not listen: ${listenError}` });
    }
  }

  function stop() {
    for (const id of [...streams.keys()]) closeStreams(id);
    unlocks.clear();
    challenges.clear();
    pending.clear();
    pairing = null;
    if (sweeper) clearInterval(sweeper);
    sweeper = null;
    server?.close();
    server?.closeAllConnections?.();
    server = null;
  }

  const api = {
    start,
    stop,
    sweep,

    /** Settings › Remote and the navbar badge: never a token, a hash or a key. */
    info() {
      const t = now();
      return {
        config: { ...state.config },
        serve: serveCommand(state.config.port),
        listening: server !== null,
        error: listenError,
        pairing: pairing && pairing.expires > t ? { code: pairing.code, expires: pairing.expires } : null,
        devices: state.devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeen: d.lastSeen, expires: d.expires, locked: d.locked, unlocked: isUnlocked(d) })),
      };
    },

    /** Settings › Remote's changes, checked by remoteConfig(); the listener follows. @param {unknown} input */
    async configure(input) {
      const next = remoteConfig({ ...state.config, ...(input && typeof input === 'object' ? input : {}) });
      const restart = next.enabled !== state.config.enabled || next.port !== state.config.port;
      // A new host name or login is who may come in: every device pairs again under it.
      const evict = next.host !== state.config.host || next.login !== state.config.login;
      state.config = next;
      if (evict) for (const d of [...state.devices]) forget(d.id);
      save();
      record({ outcome: next.enabled ? 'settings saved, on' : 'settings saved, off' });
      if (restart) await start();
      changed();
      return api.info();
    },

    /** A one-time code for 2 minutes, shown only in the window on the PC. */
    pair() {
      if (!server) throw new Error('Turn the remote window on first.');
      pairing = { code: pairCode(), expires: now() + CODE_TTL_MS, tries: 0 };
      record({ outcome: 'pairing code shown' });
      changed();
      return { code: pairing.code, expires: pairing.expires };
    },

    /** @param {unknown} id */
    revoke(id) {
      const d = state.devices.find((x) => x.id === id);
      if (!d) throw new Error('No such device.');
      forget(d.id);
      record({ device: d, outcome: 'revoked' });
      changed();
      return api.info();
    },

    signOutAll() {
      for (const d of [...state.devices]) forget(d.id);
      record({ outcome: 'signed out every device' });
      changed();
      return api.info();
    },

    /** The tray's Turn off remote window: at once, no confirm. */
    turnOff: () => api.configure({ enabled: false }),

    /** An event main sends the window, passed on to unlocked devices if its class is served. @param {string} channel @param {unknown[]} args */
    broadcast(channel, args) {
      if (streams.size === 0 || !eventServed(channel)) return;
      let data;
      try { data = JSON.stringify({ channel, args }); } catch { return; }
      for (const [id, set] of streams) {
        const d = state.devices.find((x) => x.id === id);
        if (!d || !isUnlocked(d)) continue;
        for (const res of set) res.write(`data: ${data}\n\n`);
      }
    },
  };
  return api;
}
