// The Logs tab's rules: which filters the window may send for the Core's audit log, and how an
// audit event (core/schemas/audit-event.schema.json) reads as a row. No DOM, so it's tested.

/** A session's transcript page. @param {string} session */
export const transcriptUrl = (session) => `acc://transcript/${encodeURIComponent(session)}`;

/** The session id in an acc://transcript/<id> address, or null. @param {string} url */
export function transcriptIdFromUrl(url) {
  return /^acc:\/\/transcript\/([A-Za-z0-9-]{1,64})\/?$/i.exec(url)?.[1] ?? null;
}

/** A session's timeline page (HOU-AIMCP-005). @param {string} session */
export const sessionUrl = (session) => `acc://session/${encodeURIComponent(session)}`;

/** The session id in an acc://session/<id> address, or null. @param {string} url */
export function sessionIdFromUrl(url) {
  return /^acc:\/\/session\/([A-Za-z0-9-]{1,64})\/?$/i.exec(url)?.[1] ?? null;
}

/** "+0:05", "+1:02:03": how long after the start. @param {number} ms */
function since(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const s = Math.floor(ms / 1000);
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return `+${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(sec).padStart(2, '0')}`;
}

/** What a timeline row adds past logRow's name: the result's size and hash, the card, the reasons. @param {any} e */
function detailOf(e) {
  const o = e.outcome ?? {};
  return [
    o.status && o.status !== 'ok' ? o.status : '',
    o.error_code ? `code ${o.error_code}` : '',
    Number.isFinite(o.result_bytes) ? `${o.result_bytes.toLocaleString('en')} bytes back` : '',
    typeof o.result_hash === 'string' ? `hash ${o.result_hash.replace(/^sha256:/, '').slice(0, 12)}` : '',
    e.approval?.id ? `card ${String(e.approval.id).slice(0, 8)}${e.approval.answer ? ` (${e.approval.answer})` : ''}` : '',
    Number.isFinite(o.duration_ms) ? `${o.duration_ms} ms` : '',
    ...(e.decision?.reasons ?? []).filter((/** @type {unknown} */ r) => typeof r === 'string' && r !== 'started'),
  ].filter(Boolean).join(' · ');
}

/**
 * One session's timeline as a script-free page body (HOU-AIMCP-005): who ran it and how, then every audit
 * event it made, in order, with its time from the start, what was decided and what came back.
 * @param {{ id: string, events: any[], truncated: boolean, children: { id: string, identity: string, time: string }[], transcript: boolean, cliLogs?: string[] | null }} t
 *   events: the session's own, oldest first; children: the sub-agents it started; transcript: whether the Core kept one;
 *   cliLogs: the CLI's own session logs found for it (null: not a backend session, or its folder wasn't recorded)
 * @param {(s: string) => string} esc HTML escaping
 */
export function timelineBody({ id, events, truncated, children, transcript, cliLogs = null }, esc) {
  const start = events.find((e) => e.type === 'session.start');
  const end = events.findLast((e) => e.type === 'session.end');
  const t0 = Date.parse(start?.time ?? events[0]?.time ?? '');
  const who = start?.identity ?? events[0]?.identity ?? {};
  const facts = [
    ['Identity', who.subject ?? '?'],
    ['Containment', who.containment === 'unconfined' ? 'unconfined: broad access, outside any container' : who.containment ?? '?'],
    ['Policy', start?.decision?.policy_version ?? '?'],
    ['Started', start ? new Date(start.time).toLocaleString() : 'not in the log'],
    ['Ended', end ? `${new Date(end.time).toLocaleString()}${end.outcome?.status && end.outcome.status !== 'ok' ? ` (${end.outcome.status}${end.outcome.error_code ? `, ${end.outcome.error_code}` : ''})` : ''}` : 'still running, or not in the log'],
  ];
  const parent = start?.parent_session_id;
  const rows = events.map((e) => {
    const r = logRow(e);
    return `<tr class="${esc(r.result)}"><td>${esc(since(Date.parse(e.time) - t0))}</td><td>${esc(r.icon)} ${esc(r.result || '·')}</td><td><code>${esc(r.name)}</code></td><td>${esc(detailOf(e))}</td></tr>`;
  });
  return [
    `<h1>Session ${esc(id.slice(0, 8))}</h1>`,
    `<p class="note">${esc(id)}. Every event the Core logged for it, oldest first. What a tool returned isn't kept, only its size and hash.${transcript ? ` <a href="${esc(transcriptUrl(id))}">Its transcript</a> has what it printed.` : ' The Core kept no transcript of it.'}</p>`,
    `<table><tbody>${facts.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}${cliLogRow(start, cliLogs, esc)}</tbody></table>`,
    parent ? `<p>Started by <a href="${esc(sessionUrl(parent))}">session ${esc(parent.slice(0, 8))}</a>.</p>` : '',
    children.length ? `<h2>Sub-agents</h2><ul>${children.map((c) => `<li><a href="${esc(sessionUrl(c.id))}">${esc(c.id.slice(0, 8))}</a> ${esc(c.identity)}, ${esc(since(Date.parse(c.time) - t0))}</li>`).join('')}</ul>` : '',
    `<h2>Events</h2>`,
    truncated ? '<p class="note">Only the newest 1,000 events are shown.</p>' : '',
    rows.length ? `<table><thead><tr><th>When</th><th>Decision</th><th>What</th><th>Detail</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : '<p class="note">No events for this session.</p>',
  ].join('');
}

/**
 * The timeline's CLI log row: the paths of the logs Claude Code or Codex kept, to open in an editor.
 * Houston reads only their names, and doesn't redact them as it does a transcript. '' for a session with no backend.
 * @param {any} start its session.start event @param {string[] | null} logs @param {(s: string) => string} esc
 */
function cliLogRow(start, logs, esc) {
  const backend = start?.launch?.backend?.name;
  if (!backend) return '';
  const cell = logs === null ? 'not looked for: this session started before the Core recorded its folder'
    : !logs.length ? `none found in ${start.launch.backend.home}`
      : logs.map((f) => `<code>${esc(f)}</code>`).join('<br>');
  const what = `${logs?.length ? 'The CLI\'s own log, to open in an editor. Not redacted, unlike the transcript.' : ''}`;
  return `<tr><th>CLI log</th><td>${logs?.length ? cell : esc(cell)}${what ? `<br><span class="note">${esc(what)}</span>` : ''}</td></tr>`;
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
