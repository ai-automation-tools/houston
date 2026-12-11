// The Logs tab's rules: which filters the window may send for the Core's audit log, and how an
// audit event (core/schemas/audit-event.schema.json) reads as a row. No DOM, so it's tested.

/** A session's transcript page. @param {string} session */
export const transcriptUrl = (session) => `acc://transcript/${encodeURIComponent(session)}`;

/** The session id in an acc://transcript/<id> address, or null. @param {string} url */
export function transcriptIdFromUrl(url) {
  return /^acc:\/\/transcript\/([A-Za-z0-9-]{1,64})\/?$/i.exec(url)?.[1] ?? null;
}

/**
 * A transcript as a script-free page body: the Core's text, already redacted.
 * @param {{ id: string, text: string, bytes: number, truncated: boolean }} t
 * @param {(s: string) => string} esc HTML escaping
 */
export function transcriptBody(t, esc) {
  const kb = Math.max(1, Math.round(t.bytes / 1024));
  const about = [t.id, `${kb} KB`, t.truncated ? 'the newest 1 MB' : ''].filter(Boolean).join(' · ');
  return [
    `<h1>Session transcript</h1><p class="note">${esc(about)}. Secrets are replaced with [REDACTED:…] before the Core writes it.</p>`,
    t.text.trim() ? `<pre>${esc(t.text.trimEnd())}</pre>` : '<p class="note">Nothing printed yet.</p>',
  ].join('');
}

export const RESULTS = /** @type {const} */ (['allow', 'ask', 'deny']);
export const LOG_LIMIT = 300;

/**
 * The filter the renderer asked for, checked: an identity id, a session id and a decision, each
 * optional. Anything else throws, so nothing but these reaches audit.query.
 * @param {unknown} f
 * @returns {{ identity?: string, session_id?: string, result?: string, limit: number }}
 */
export function logFilter(f) {
  const p = /** @type {Record<string, unknown>} */ (f && typeof f === 'object' && !Array.isArray(f) ? f : {});
  /** @type {{ identity?: string, session_id?: string, result?: string, limit: number }} */
  const out = { limit: LOG_LIMIT };
  for (const [k, to] of /** @type {const} */ ([['identity', 'identity'], ['session', 'session_id']])) {
    const v = p[k];
    if (v === undefined || v === '') continue;
    if (typeof v !== 'string' || v.length > 100) throw new Error(`${k} is an id`);
    out[to] = v;
  }
  if (p.result !== undefined && p.result !== '') {
    if (!RESULTS.includes(/** @type {any} */ (p.result))) throw new Error('result is allow, ask or deny');
    out.result = /** @type {string} */ (p.result);
  }
  return out;
}

/**
 * One event as a row: what happened to what, who and when, and the full event for its detail.
 * @param {any} e an audit event
 * @returns {{ result: string, icon: string, name: string, sub: string, title: string }}
 */
export function logRow(e) {
  const result = e.decision?.result ?? '';
  const what = e.resource?.id && e.resource.id !== e.session_id ? `${e.type} ${e.resource.id}` : String(e.type);
  const answer = e.approval?.answer ? ` (${e.approval.answer})` : '';
  // An unconfined identity other than the operator: a broad-access agent or a host MCP server, marked.
  const broad = e.identity?.containment === 'unconfined' && e.identity.subject !== 'local:operator';
  const time = new Date(e.time);
  return {
    result,
    icon: result === 'allow' ? '✓' : result === 'ask' ? '?' : result === 'deny' ? '✕' : '·',
    name: what + answer,
    sub: `${broad ? '⚠ ' : ''}${e.identity?.subject ?? '?'} · ${Number.isNaN(time.getTime()) ? '?' : time.toLocaleTimeString()}`,
    title: [
      `${e.type}: ${result}${e.decision?.reasons?.length ? ` (${e.decision.reasons.join('; ')})` : ''}`,
      `${e.resource?.type ?? '?'} ${e.resource?.id ?? ''}`,
      `identity ${e.identity?.subject ?? '?'}${broad ? ' (unconfined: outside any container)' : ''}`,
      e.session_id ? `session ${e.session_id}` : '',
      Number.isNaN(time.getTime()) ? '' : time.toLocaleString(),
    ].filter(Boolean).join('\n'),
  };
}

/** The policy's actions (core/policy.js ACTIONS; a test keeps the two the same): what policy.explain takes. */
export const POLICY_ACTIONS = ['file.read', 'file.write', 'file.list', 'net.connect', 'tool.list', 'tool.call', 'command.run', 'secret.use', 'session.start', 'session.spawn', 'skill.use', 'memory.read', 'memory.write'];

/**
 * What a Logs row's Why? asks policy.explain (HOU-AIMCP-006): a denied or asked request an
 * agent's grants decided. Null for anything else (the operator's own acts, the Core's, a refusal
 * before any grant was read).
 * @param {any} e an audit event
 * @returns {{ identity: string, action: string, resource: string, attended: boolean } | null}
 */
export function explainRequest(e) {
  const subject = e?.identity?.subject;
  if (!['deny', 'ask'].includes(e?.decision?.result) || !POLICY_ACTIONS.includes(e?.action) || typeof e?.resource?.id !== 'string') return null;
  if (typeof subject !== 'string' || !subject.startsWith('local:') || subject === 'local:operator' || subject === 'local:core') return null;
  return { identity: subject, action: e.action, resource: e.resource.id, attended: !(e.decision.reasons ?? []).includes('ask is deny in an unattended run') };
}

/**
 * The heading a Logs event sits under: Today, Yesterday, or its date. Local time.
 * @param {string} time the event's ISO time
 * @param {Date} [now]
 */
export function logDay(time, now = new Date()) {
  const t = new Date(time);
  if (Number.isNaN(t.getTime())) return 'Unknown date';
  const day = (/** @type {Date} */ d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(t)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return t.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * The session filter's choices from session.start events, newest first.
 * @param {any[]} starts
 * @returns {{ id: string, label: string }[]}
 */
export function sessionChoices(starts) {
  return starts.filter((e) => e.session_id).reverse().map((e) => ({
    id: e.session_id,
    label: `${e.identity?.subject ?? '?'} · ${new Date(e.time).toLocaleString()}`,
  }));
}
