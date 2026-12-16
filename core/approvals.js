// The approval inbox: a policy `ask` waits here until the operator answers in the window, or
// its time runs out (SEC-05). The Core holds the request; the window only shows it and sends
// back an answer, so nothing an agent does can answer for the operator.
//
// Answers: `once` allows this one request; `session` allows it and every identical request
// (same action and resource, and for a tool call the same arguments, by their hash) for the
// rest of the session; `deny` refuses it. No answer by the
// expiry is a deny. A session that ends denies whatever it still had waiting.
//
// Each ask is an `approval.requested` audit event and each outcome an `approval.decided`. A
// session can't flood the window: past PENDING_MAX an ask is denied at once, and those denials
// are folded into one event a minute (throttle.js).

import crypto from 'node:crypto';
import { createThrottle } from './throttle.js';

export const OPERATOR = 'local:operator';
/**
 * The pseudo-session of a Control API call waiting for the window (control.js, HOU-SEC-004): ctl or
 * anything else holding control.json's token asked for a window-only method. Its card allows once
 * or denies; "for this session" is never kept for it. src/shared/approvals.js has the same value.
 */
export const CONTROL_SESSION = 'control';
export const ANSWERS = ['once', 'session', 'deny'];
/** How long a card waits before it denies. ponytail: one value for every ask; per-action timeouts if the gateway needs them. */
export const TIMEOUT_MS = 120_000;
/** The most argument text a card shows. A call whose arguments are longer is denied, never asked: the operator can't approve what the card can't show (HOU-SEC-003). */
export const ARGS_SHOWN_MAX = 4000;
/** Cards waiting at once, per session and in all (HOU-SEC-015). An ask past either is denied at once, and those denials are audited one a minute with a count. */
export const PENDING_MAX = Object.freeze({ session: 10, total: 50 });

export class ApprovalError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'ApprovalError';
    this.code = code;
  }
}

/**
 * @typedef {object} Ask
 * @property {string} identity
 * @property {string} session_id
 * @property {string} workspace
 * @property {string} action  e.g. net.connect
 * @property {{ type: string, id: string, args_preview?: string, args_hash?: string }} resource
 * @property {string} policy_version
 * @property {string[]} [policy_ids]  the grants that said ask
 * @property {string} [containment]  unconfined for a broad-access identity or a Control API caller; container when left out
 *
 * @typedef {{ result: 'allow' | 'deny', reason: string, approval_id?: string }} Outcome  approval_id: the card that decided it, when one did
 */

/**
 * @param {{ audit: ReturnType<typeof import('./audit.js').openAudit>, now?: () => Date, timeoutMs?: number, onChange?: () => void, limits?: { session: number, total: number } }} opts
 */
export function createApprovals({ audit, now = () => new Date(), timeoutMs = TIMEOUT_MS, onChange = () => {}, limits = PENDING_MAX }) {
  const throttle = createThrottle(audit.append);
  /** @type {Map<string, Ask & { id: string, createdAt: string, expiresAt: string, settle: (o: Outcome) => void, timer: NodeJS.Timeout }>} */
  const pending = new Map();
  /** Requests allowed for the rest of a session: session id -> action + resource keys. @type {Map<string, Set<string>>} */
  const allowed = new Map();
  // A tool call's key carries its arguments' hash, so "allow for this session" never covers different arguments.
  const key = (/** @type {Ask} */ a) => `${a.action} ${a.resource.type}:${a.resource.id}${a.resource.args_hash ? ` ${a.resource.args_hash}` : ''}`;

  /** @param {Ask & { id: string }} a @param {Outcome} o @param {string} answer @param {string} [via] the paired remote device that answered */
  const record = (a, o, answer, via) => audit.append({
    type: 'approval.decided', action: a.action, identity: { subject: a.identity, containment: a.containment ?? 'container' }, session_id: a.session_id,
    resource: a.resource, decision: { result: o.result, policy_version: a.policy_version, policy_ids: a.policy_ids ?? [], reasons: [o.reason] },
    approval: { id: a.id, answer, by: answer === 'timeout' || answer === 'session ended' ? 'local:core' : OPERATOR, ...(via ? { via } : {}) },
  });

  /** @param {string} id @param {string} answer @param {Outcome} o @param {string} [via] */
  function settle(id, answer, o, via) {
    const a = pending.get(id);
    if (!a) return false;
    pending.delete(id);
    clearTimeout(a.timer);
    record(a, o, answer, via);
    a.settle(o);
    onChange();
    return true;
  }

  return {
    timeoutMs,

    /**
     * Wait for the operator. Resolves allow or deny, never rejects.
     * @param {Ask} ask
     * @returns {Promise<Outcome>}
     */
    ask(ask) {
      if (allowed.get(ask.session_id)?.has(key(ask))) return Promise.resolve({ result: 'allow', reason: 'allowed for this session by the operator' });
      const mine = [...pending.values()].filter((p) => p.session_id === ask.session_id).length;
      if (mine >= limits.session || pending.size >= limits.total) {
        const reason = mine >= limits.session ? `this session already has ${limits.session} approvals waiting` : `${limits.total} approvals are already waiting`;
        throttle.event(`${ask.session_id}\0${reason}`, {
          type: 'approval.decided', action: ask.action, identity: { subject: ask.identity, containment: 'container' }, session_id: ask.session_id,
          resource: ask.resource, decision: { result: 'deny', policy_version: ask.policy_version, policy_ids: ask.policy_ids ?? [], reasons: [reason] },
          approval: { id: null, answer: 'over cap', by: 'local:core' },
        });
        return Promise.resolve({ result: 'deny', reason });
      }
      const id = crypto.randomUUID();
      const created = now();
      const a = { ...ask, id, createdAt: created.toISOString(), expiresAt: new Date(created.getTime() + timeoutMs).toISOString() };
      audit.append({
        type: 'approval.requested', action: ask.action, identity: { subject: ask.identity, containment: ask.containment ?? 'container' }, session_id: ask.session_id,
        resource: ask.resource, decision: { result: 'ask', policy_version: ask.policy_version, policy_ids: ask.policy_ids ?? [], reasons: ['waiting for the operator'] },
        approval: { id, expires_at: a.expiresAt },
      });
      return new Promise((resolve) => {
        const timer = setTimeout(() => settle(id, 'timeout', { result: 'deny', reason: `no answer in ${Math.round(timeoutMs / 1000)} s` }), timeoutMs);
        timer.unref?.();
        // The answer carries its card's id, so the call it let through names it (HOU-AIMCP-005).
        pending.set(id, { ...a, settle: (/** @type {Outcome} */ o) => resolve({ ...o, approval_id: id }), timer });
        onChange();
      });
    },

    /**
     * The operator's answer.
     * @param {string} id @param {unknown} answer once, session or deny
     * @param {string} [via] the paired remote device it came from (ADR-007), for the audit; the window at the PC sends none
     * @throws {ApprovalError} bad_request for another answer, not_found when it was answered or timed out already
     */
    decide(id, answer, via) {
      if (typeof answer !== 'string' || !ANSWERS.includes(answer)) throw new ApprovalError('bad_request', `answer is one of ${ANSWERS.join(', ')}`);
      const a = pending.get(id);
      if (!a) throw new ApprovalError('not_found', 'no waiting approval has that id (answered, timed out, or its session ended)');
      if (answer === 'session' && a.session_id !== CONTROL_SESSION) {
        if (!allowed.has(a.session_id)) allowed.set(a.session_id, new Set());
        /** @type {Set<string>} */ (allowed.get(a.session_id)).add(key(a));
      }
      const o = answer === 'deny' ? { result: /** @type {const} */ ('deny'), reason: 'denied by the operator' }
        : { result: /** @type {const} */ ('allow'), reason: answer === 'session' && a.session_id !== CONTROL_SESSION ? 'allowed for this session by the operator' : 'allowed once by the operator' };
      settle(id, answer, o, via);
      return { result: o.result };
    },

    /** What the window shows, oldest first. */
    list: () => [...pending.values()].map(({ id, identity, containment, session_id, workspace, action, resource, createdAt, expiresAt }) => ({ id, identity, containment: containment ?? 'container', session_id, workspace, action, resource, createdAt, expiresAt })),

    /** A session ended: deny what it still had waiting and forget its session allows. @param {string} sessionId */
    endSession(sessionId) {
      for (const a of [...pending.values()]) if (a.session_id === sessionId) settle(a.id, 'session ended', { result: 'deny', reason: 'the session ended' });
      allowed.delete(sessionId);
      throttle.flush(`${sessionId}\0`);
    },
  };
}
