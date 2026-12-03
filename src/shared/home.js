// Home: what a new tab (Ctrl+T, ＋) shows, and what Houston opens with when it has no tabs to bring
// back. Its sections, and the pure parts of its data. The view is src/renderer/home.js; main
// gathers the Core's and the feed's part in src/main/feed.js (homeInfo).

/** Home's sections in the order they show: id and title. Settings › Start and new tab turns each on or off. */
export const HOME_SECTIONS = /** @type {const} */ ([
  ['attention', 'Needs you'],
  ['links', 'Links'],
  ['recent', 'Continue'],
  ['workspaces', 'Workspaces'],
  ['agents', 'Agents'],
  ['runs', 'Scheduled runs'],
  ['feed', 'Feed'],
  ['news', 'News'],
]);

/** @typedef {{ session: string, identity: string, grant: string, startedAt: string, status: string, end: string | null }} HomeRun */

/**
 * Where "overnight" starts: 6 pm the day before, or today's 6 pm once it has passed.
 * @param {Date} now
 */
export function homeSince(now) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getHours() >= 18 ? 0 : 1), 18).toISOString();
}

/**
 * Standing-grant runs from the audit log's session.start and session.end events, newest first.
 * A start with no end is still running.
 * @param {any[]} starts
 * @param {any[]} ends
 * @returns {HomeRun[]}
 */
export function homeRuns(starts, ends) {
  const end = new Map(ends.map((e) => [e.session_id, e]));
  return starts.filter((e) => e.standing_grant && e.decision?.result === 'allow').map((e) => {
    const x = end.get(e.session_id);
    return { session: String(e.session_id ?? ''), identity: e.identity?.subject ?? '?', grant: e.standing_grant, startedAt: e.time, status: x ? x.outcome?.status ?? 'error' : 'running', end: x?.outcome?.error_code ?? null };
  }).reverse();
}

/**
 * The feed's highlights: the items marked so, or the newest when none are.
 * @param {import('./feed.js').Feed} feed
 * @param {number} [max]
 */
export function homeHighlights(feed, max = 6) {
  const marked = feed.items.filter((i) => i.highlight);
  return (marked.length ? marked : [...feed.items].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))).slice(0, max);
}

/**
 * Needs you: what waits on the operator, worst first. Approvals as one line (the bar answers each),
 * then failed runs, then high and critical advisories for what's installed.
 * @param {{ approvals: number, runs: HomeRun[] | null, advisories: import('./feed.js').Item[] | null }} d
 * @returns {{ kind: 'approval' | 'run' | 'advisory', text: string, detail: string, session?: string, url?: string }[]}
 */
export function needsYou(d) {
  /** @type {ReturnType<typeof needsYou>} */
  const out = [];
  if (d.approvals) out.push({ kind: 'approval', text: `${d.approvals} approval${d.approvals === 1 ? '' : 's'} waiting`, detail: 'An agent is held until you answer' });
  for (const r of d.runs ?? []) {
    if (r.status === 'ok' || r.status === 'running') continue;
    out.push({ kind: 'run', text: `${r.grant} failed`, detail: [r.end && `exit ${r.end}`, r.identity].filter(Boolean).join(' · '), session: r.session });
  }
  for (const a of d.advisories ?? []) {
    if (a.advisory?.severity !== 'high' && a.advisory?.severity !== 'critical') continue;
    out.push({ kind: 'advisory', text: `${a.advisory.tool}: ${a.title}`, detail: `${a.advisory.severity} advisory`, url: a.url });
  }
  return out;
}

/** @param {number} hour 0 to 23 */
export const greeting = (hour) => (hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening');

/**
 * How long ago, short: now, 5m, 3h, 2d.
 * @param {number} at ms
 * @param {number} now ms
 */
export function ago(at, now) {
  const s = Math.round((now - at) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/**
 * A run's time: the clock for today's, the weekday and clock for older ones.
 * @param {string} iso
 * @param {Date} now
 */
export function runTime(iso, now) {
  const t = new Date(iso);
  const clock = t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return t.toDateString() === now.toDateString() ? clock : `${t.toLocaleDateString([], { weekday: 'short' })} ${clock}`;
}
