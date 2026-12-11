// The Projects page (acc://projects/, Milestone E5): Project Hub's overview of the folders
// Houston scans, from the built-in engine's last scan. Its repos with their git state and
// roadmap progress, the CLI runtimes with their skills, commands, sub-agents, hooks and MCP
// servers, the project READMEs, the live sites a project's README lists, and drafts. The page
// only shows: no scripts, and every link is a Project Hub document (acc://doc) or a web page.
// No DOM and no Node imports.

import { docUrl } from './docs.js';
import { flatten } from './tree.js';

export const PROJECTS_URL = 'acc://projects/';

/**
 * What the scanner's payload carries for this page (src/main/projecthub/scan.mjs `scan()`).
 * @typedef {{ id: string, name: string, group?: string, branch?: string, state?: string, commit?: string, ago?: string, roadmap?: { open: number, done: number } | null }} ScanRepo
 * @typedef {{ id: string, name: string, desc?: string, scope?: string, counts?: Record<string, number>, mcp?: number, plugins?: number }} ScanRuntime
 * @typedef {{ scannedAt?: string, tree?: import('./tree.js').HubNode[], stats?: { label: string, value: number, note?: string }[], repos?: ScanRepo[], runtimes?: ScanRuntime[],
 *   rootDocs?: { id: string, name: string, desc?: string, where?: string }[], liveSites?: { app: string, url: string, status?: string, stack?: string, project?: string }[],
 *   drafts?: { id: string, name: string, desc?: string }[] }} ScanPayload
 */

/**
 * The page's data from a scan: the payload's lists, each repo with the README and roadmap the
 * tree holds for it, and the ids a link may go to (only those docs.js serves).
 * @param {ScanPayload | null | undefined} scan
 */
export function projectsData(scan) {
  const s = scan && typeof scan === 'object' ? scan : {};
  const ids = new Set(flatten(Array.isArray(s.tree) ? s.tree : []).map((e) => e.node.id));
  /** @param {string} id @param {string[]} names */
  const first = (id, names) => names.map((n) => `${id}/${n}`).find((x) => ids.has(x)) ?? null;
  const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : []);
  return {
    scannedAt: typeof s.scannedAt === 'string' ? s.scannedAt : '',
    stats: list(s.stats),
    repos: list(s.repos).map((/** @type {ScanRepo} */ r) => ({
      ...r,
      readme: first(r.id, ['README.md', 'readme.md', 'Readme.md']),
      roadmapDoc: first(r.id, ['docs/ROADMAP.md', 'Docs/ROADMAP.md']),
    })),
    runtimes: list(s.runtimes),
    rootDocs: list(s.rootDocs),
    liveSites: list(s.liveSites),
    drafts: list(s.drafts),
    ids,
  };
}

/** @type {Record<string, string>} */
const STATE = { clean: '✓ clean', dirty: '● uncommitted', ahead: '↑ ahead', behind: '↓ behind', conflict: '✗ conflict' };

/** A live site's address as a link: http(s) as is, a bare host as https; anything else stays text. @param {string} url */
export function siteUrl(url) {
  const u = String(url || '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(u)) return u;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?(\/[^\s"'<>]*)?$/i.test(u)) return `https://${u}`;
  return null;
}

/** How long ago a scan ran, in words. @param {string} at @param {number} now */
export function scannedAgo(at, now) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return 'not yet';
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

/**
 * The page body.
 * @param {ReturnType<typeof projectsData>} d
 * @param {(t: string) => string} esc HTML escaping
 * @param {number} now
 */
export function projectsBody(d, esc, now) {
  const n = (/** @type {unknown} */ v) => (Number.isFinite(v) ? String(v) : '0');
  /** A Project Hub document link when the scan has that id, else the name as text. @param {string | null | undefined} id @param {string} text */
  const doc = (id, text) => (id && d.ids.has(id) ? `<a href="${esc(docUrl(id))}">${esc(text)}</a>` : esc(text));
  const table = (/** @type {string[]} */ head, /** @type {string[]} */ rows) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  const td = (/** @type {string[]} */ cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;

  let out = `<h1>Projects</h1><p class="note">From Project Hub's scan of your folders, ${esc(scannedAgo(d.scannedAt, now))}. `
    + 'It scans again when files change; reload this page to see the newest. Settings › Sources picks the folders.</p>';
  if (!d.repos.length && !d.runtimes.length && !d.rootDocs.length) {
    return `${out}<p class="note">Nothing to show yet: Project Hub has no folders with projects in them, or its first scan hasn't finished.</p>`;
  }
  if (d.stats.length) out += `<p>${d.stats.map((s) => `<strong>${n(s.value)}</strong> ${esc(String(s.label))}${s.note ? ` (${esc(String(s.note))})` : ''}`).join(' · ')}</p>`;

  out += '<h2 id="repos">Repos</h2>';
  out += d.repos.length
    ? table(['Repo', 'Group', 'Branch', 'State', 'Last commit', 'Roadmap', 'README'], d.repos.map((r) => {
      const rm = r.roadmap && Number.isFinite(r.roadmap.done) && Number.isFinite(r.roadmap.open) ? r.roadmap : null;
      const total = rm ? rm.done + rm.open : 0;
      const roadmap = rm && total ? doc(r.roadmapDoc, `${rm.done}/${total} done (${Math.round((rm.done / total) * 100)}%)`) : (r.roadmapDoc ? doc(r.roadmapDoc, 'roadmap') : '');
      const commit = r.commit && r.commit !== '—' ? `${esc(r.commit)}${r.ago ? ` <span class="note">${esc(r.ago)}</span>` : ''}` : '';
      return td([doc(r.id, r.name), esc(r.group || ''), esc(r.branch || ''), esc(STATE[r.state || ''] ?? r.state ?? ''), commit, roadmap, r.readme ? doc(r.readme, 'README') : '']);
    }))
    : '<p class="note">No repos in the scanned folders.</p>';

  out += '<h2 id="runtimes">CLI runtimes</h2><p class="note">Each agent CLI\'s config folder: user ones apply to every repo on this machine.</p>';
  out += d.runtimes.length
    ? table(['Runtime', 'Scope', 'Skills', 'Commands', 'Sub-agents', 'Hooks', 'MCP servers', 'Plugins'], d.runtimes.map((r) => {
      const c = r.counts || {};
      return td([doc(r.id, r.name), esc(r.scope || 'project'), n(c.skill), n(c.command), n(c.agent), n(c.hook), n(r.mcp), n(r.plugins)]);
    }))
    : '<p class="note">No CLI runtimes (a .claude, .codex or similar folder) in the scanned folders.</p>';

  if (d.rootDocs.length) {
    out += `<h2 id="readmes">READMEs</h2><ul class="listing">${d.rootDocs.map((x) => `<li>${doc(x.id, `${x.where ? `${x.where}/` : ''}${x.name}`)}${x.desc ? ` <span class="note">${esc(x.desc)}</span>` : ''}</li>`).join('')}</ul>`;
  }
  if (d.liveSites.length) {
    out += `<h2 id="sites">Live sites</h2>${table(['App', 'Address', 'Status', 'Stack', 'Project'], d.liveSites.map((s) => {
      const url = siteUrl(s.url);
      return td([esc(s.app), url ? `<a href="${esc(url)}">${esc(s.url)}</a>` : esc(s.url), esc(s.status || ''), esc(s.stack || ''), esc(s.project || '')]);
    }))}`;
  }
  if (d.drafts.length) {
    out += `<h2 id="drafts">Drafts</h2><ul class="listing">${d.drafts.map((x) => `<li>${doc(x.id, x.name)}${x.desc ? ` <span class="note">${esc(x.desc)}</span>` : ''}</li>`).join('')}</ul>`;
  }
  return out;
}
