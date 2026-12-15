// window.acc for the remote window (ADR-007): the same calls the preload exposes (spec.js), carried
// over HTTP to the PC. An invoke is a POST to /api/call that resolves to the handler's result or
// rejects with the PC's reason; a send is the same POST, unanswered; a listen subscribes to one
// EventSource on /api/events. A 401 means the unlock ran out: back to the unlock page.

import { ACC_SPEC } from './spec.js';

const UNLOCK_PAGE = '/remote/unlock.html';

/**
 * @param {{ fetch?: typeof fetch, EventSource?: typeof EventSource, go?: (url: string) => void, spec?: Record<string, any> }} [deps]
 */
export function remoteApi({ fetch: doFetch = (...a) => fetch(...a), EventSource: ES = globalThis.EventSource, go = (u) => location.assign(u), spec = ACC_SPEC } = {}) {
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

  /** @param {Record<string, any>} node @returns {any} */
  const build = (node) => Object.fromEntries(Object.entries(node).map(([key, leaf]) => {
    if (typeof leaf !== 'string') return [key, build(leaf)];
    const [kind, channel] = leaf.split(' ');
    if (kind === 'invoke') return [key, (/** @type {unknown[]} */ ...args) => call(channel, args)];
    if (kind === 'send') return [key, (/** @type {unknown[]} */ ...args) => { call(channel, args).catch(() => {}); }];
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
