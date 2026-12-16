// window.acc for the remote window (ADR-007): the same calls the preload exposes (spec.js), carried
// over HTTP to the PC. An invoke is a POST to /api/call that resolves to the handler's result or
// rejects with the PC's reason; a send is the same POST, unanswered; a listen subscribes to one
// EventSource on /api/events. A 401 means the unlock ran out: back to the unlock page.

import { ACC_SPEC } from './spec.js';
import { channelAccess } from '../shared/remote.js';

const UNLOCK_PAGE = '/remote/unlock.html';
/** Keystrokes to one terminal, sent together after this long: one request per burst, not per key. */
export const TYPING_BATCH_MS = 16;

/**
 * What a device keeps to itself: its panel sizes don't overwrite the PC's, and it never resizes the PC's
 * terminals (output keeps the PC's width).
 * ponytail: a shared terminal has one size, the PC's; a device-sized view needs a second PTY or a
 * renderer-side reflow.
 */
const LOCAL = new Set(['layout:save', 'term:resize']);

/**
 * @param {{ fetch?: typeof fetch, EventSource?: typeof EventSource, go?: (url: string) => void, spec?: Record<string, any>, wait?: (fn: () => void, ms: number) => void, local?: Record<string, (...args: any[]) => unknown> }} [deps]
 *   local: invokes the device answers itself, never sent: the native menu and folder dialogs open on
 *   the PC's screen, so the remote window has its own (remote/menu.js, remote/picker.js).
 */
export function remoteApi({ fetch: doFetch = (...a) => fetch(...a), EventSource: ES = globalThis.EventSource, go = (u) => location.assign(u), spec = ACC_SPEC, wait = (fn, ms) => setTimeout(fn, ms), local = {} } = {}) {
  /** @type {Map<string, Set<(...args: any[]) => void>>} */
  const listeners = new Map();
  /** @type {EventSource | null} */
  let source = null;

  function stream() {
    if (source) return;
    source = new ES('/api/events');
    source.addEventListener('message', (/** @type {MessageEvent} */ e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      for (const fn of listeners.get(msg.channel) ?? []) fn(...(Array.isArray(msg.args) ? msg.args : []));
    });
    source.addEventListener('locked', () => go(UNLOCK_PAGE));
  }

  /** @param {string} channel @param {unknown[]} args */
  async function call(channel, args) {
    // JSON has no undefined: drop trailing ones, as an IPC call would leave them unset.
    const sent = [...args];
    while (sent.length && sent.at(-1) === undefined) sent.pop();
    const r = await doFetch('/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ channel, args: sent }) });
    if (r.status === 401) { go(UNLOCK_PAGE); throw new Error('The remote window is locked.'); }
    const body = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    if (!r.ok) throw new Error(body?.error ?? `HTTP ${r.status}`);
    return body.result;
  }

  /** @type {Map<unknown, string>} */
  const typed = new Map();
  /** @param {unknown} id @param {unknown} data */
  function type(id, data) {
    const first = !typed.has(id);
    typed.set(id, (typed.get(id) ?? '') + String(data));
    if (!first) return;
    wait(() => {
      const text = typed.get(id) ?? '';
      typed.delete(id);
      call('term:write', [id, text]).catch(() => {});
    }, TYPING_BATCH_MS);
  }

  /** @param {string} channel @param {unknown[]} args */
  function send(channel, args) {
    if (channel === 'term:write') { type(args[0], args[1]); return; }
    // A PC-only send (the PC's tab views) would only be refused and logged.
    if (LOCAL.has(channel) || !channelAccess(channel).ok) return;
    call(channel, args).catch(() => {});
  }

  /** @param {Record<string, any>} node @returns {any} */
  const build = (node) => Object.fromEntries(Object.entries(node).map(([key, leaf]) => {
    if (typeof leaf !== 'string') return [key, build(leaf)];
    const [kind, channel] = leaf.split(' ');
    const own = Object.hasOwn(local, channel) ? local[channel] : null;
    if (kind === 'invoke' && own) return [key, (/** @type {unknown[]} */ ...args) => Promise.resolve().then(() => own(...args))];
    if (kind === 'invoke') return [key, (/** @type {unknown[]} */ ...args) => (LOCAL.has(channel) ? Promise.resolve(undefined) : call(channel, args))];
    if (kind === 'send') return [key, (/** @type {unknown[]} */ ...args) => send(channel, args)];
    return [key, (/** @type {(...args: any[]) => void} */ fn) => {
      const set = listeners.get(channel) ?? new Set();
      set.add(fn);
      listeners.set(channel, set);
      stream();
      return () => set.delete(fn);
    }];
  }));

  return build(spec);
}
