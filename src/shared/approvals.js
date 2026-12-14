// The approval card's words: what an agent asked for, in plain text, and how long is left.
// The Core holds the request and decides; this only says it (core/approvals.js).

/** A Control API call waiting for the window (core/approvals.js has the same value): it allows once or denies, never for a session. */
export const CONTROL_SESSION = 'control';

/** The operator's answers, in the order the card offers them. */
export const ANSWERS = ['once', 'session', 'deny'];

/**
 * @typedef {{ id: string, identity: string, containment?: string, session_id: string, workspace: string, action: string, resource: { type: string, id: string, args_preview?: string, args_hash?: string }, createdAt: string, expiresAt: string }} Approval
 */

// Control, format and line or paragraph separator characters (bidi overrides, zero-width, U+2028) would make the card read
// differently from what runs, so the card shows each one as its code point (HOU-SEC-003).
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** @param {string} text @returns {string} */
export const showHidden = (text) => text.replace(HIDDEN, (c) => `⟦U+${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟧`);

/**
 * What it wants to do, exactly: the action and the resource as the Core named them.
 * @param {Pick<Approval, 'action' | 'resource'>} a
 * @returns {string}
 */
export function describeAsk({ action, resource }) {
  const id = showHidden(resource.id);
  // A tool's arguments come whole up to the Core's limit (it denies longer ones without asking),
  // with vault values redacted (core/gateway.js).
  const args = resource.args_preview ? ` with ${showHidden(resource.args_preview)}` : '';
  if (action === 'net.connect') return `connect to ${id}`;
  if (action === 'tool.call') return `call the tool ${id}${args}`;
  if (action === 'command.run') return `run ${id}`;
  // A sub-agent (core/delegate.js): the task and the grants it asked for, redacted like a tool's arguments.
  if (action === 'session.spawn') return `start a sub-agent${args}`;
  // ctl, or anything else that read the Core's control file, asking for a window-only method (HOU-SEC-004).
  if (action === 'control.call') return `call the Core's ${id}${args}`;
  return `${action} on ${resource.type} ${id}`;
}

/**
 * The arguments' hash, short, so the card matches its audit event; '' when there are none.
 * @param {Approval['resource']} resource
 */
export const argsTag = (resource) => (resource.args_hash ? `arguments #${resource.args_hash.slice(0, 8)}` : '');

/**
 * The session button's label: it says what it covers, so the scope doesn't hide in a tooltip.
 * @param {Pick<Approval, 'resource'>} a
 */
export const sessionLabel = ({ resource }) => (resource.args_hash ? 'Allow identical calls this session' : 'Allow for this session');

/**
 * The card's last line: what no answer does, how far an answer reaches, and for a broad-access
 * identity that this answer is the only check.
 * @param {Pick<Approval, 'containment' | 'resource'> & { session_id?: string }} a
 */
export function askNote({ containment, resource, session_id }) {
  if (session_id === CONTROL_SESSION) {
    return "No answer = not run. A program running as you sent this, outside any container: Run it only if you just typed it (npm run ctl) or expected it.";
  }
  const scope = resource.args_hash ? 'the same call with the same arguments' : 'the same request';
  const note = `No answer = denied. "${sessionLabel({ resource })}" allows ${scope} until this session ends, nothing else.`;
  return containment === 'unconfined'
    ? `⚠ Broad access: this agent runs outside a container, with your own permissions, so your answer is the only check on it. ${note}`
    : note;
}

/**
 * Whole seconds until the card denies on its own; 0 once it's due.
 * @param {string} expiresAt @param {number} now ms
 */
export function secondsLeft(expiresAt, now) {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000));
}

/** The countdown is announced at these seconds only, never every tick. */
export const ANNOUNCE_AT = [30, 10];

/** @param {unknown} v @returns {v is 'once' | 'session' | 'deny'} */
export const isAnswer = (v) => typeof v === 'string' && ANSWERS.includes(v);
