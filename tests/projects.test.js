import test from 'node:test';
import assert from 'node:assert/strict';
import { PROJECTS_URL, projectsBody, projectsData, scannedAgo, siteUrl } from '../src/shared/projects.js';
import { escapeHtml } from '../src/shared/docs.js';
import { isAllowedNavigation, toUrl } from '../src/shared/url.js';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const n = (id, name, kind, children) => ({ id, name, kind, ...(children ? { children } : {}) });
const tree = [n('@projects', 'Projects', 'projects', [
  n('app', 'app', 'repo', [n('app/README.md', 'README.md', 'md'), n('app/docs', 'docs', 'folder', [n('app/docs/ROADMAP.md', 'ROADMAP.md', 'md')])]),
  n('bare', 'bare', 'repo', []),
]), n('~/.claude', '.claude', 'cli')];

const scan = {
  scannedAt: '2026-12-09T11:55:00Z', tree,
  stats: [{ label: 'repos', value: 2, note: '1 group' }],
  repos: [
    { id: 'app', name: 'app', group: 'Repos', branch: 'main', state: 'dirty', commit: 'Fix <b>it</b>', ago: '2 hours ago', roadmap: { open: 1, done: 3 } },
    { id: 'bare', name: 'bare', branch: '—', state: 'clean', commit: '—', roadmap: null },
    { id: 'gone', name: 'gone', state: 'conflict' },
  ],
  runtimes: [{ id: '~/.claude', name: '.claude', scope: 'user', counts: { skill: 4, command: 2, agent: 1, hook: 3 }, mcp: 2, plugins: 1 }],
  rootDocs: [{ id: 'app/README.md', name: 'README.md', where: 'app', desc: 'The "app"' }],
  liveSites: [{ app: 'site', url: 'site.example.com', status: 'live' }, { app: 'odd', url: 'javascript:alert(1)' }],
  drafts: [{ id: 'nowhere', name: 'idea' }],
};

test('projectsData finds each repo\'s README and roadmap in the tree, and only those', () => {
  const d = projectsData(scan);
  assert.deepEqual(d.repos.map((r) => [r.id, r.readme, r.roadmapDoc]), [['app', 'app/README.md', 'app/docs/ROADMAP.md'], ['bare', null, null], ['gone', null, null]]);
  assert.ok(d.ids.has('~/.claude'));
});

test('projectsData takes an empty, missing or hand-broken scan', () => {
  for (const s of [null, undefined, {}, { tree: 'x', repos: 'y', runtimes: 5, stats: null }]) {
    const d = projectsData(/** @type {any} */ (s));
    assert.deepEqual([d.repos, d.runtimes, d.stats, d.rootDocs, d.liveSites, d.drafts, d.ids.size], [[], [], [], [], [], [], 0]);
    assert.match(projectsBody(d, escapeHtml, NOW), /Nothing to show yet/);
  }
});

test('projectsBody: repos with state, roadmap and README; runtimes with their counts; links only to ids the scan has', () => {
  const html = projectsBody(projectsData(scan), escapeHtml, NOW);
  assert.match(html, /5 min ago/);
  assert.match(html, /<strong>2<\/strong> repos \(1 group\)/);
  assert.match(html, /<a href="acc:\/\/doc\/app">app<\/a>/);
  assert.match(html, /● uncommitted/);
  assert.match(html, /<a href="acc:\/\/doc\/app\/docs\/ROADMAP.md">3\/4 done \(75%\)<\/a>/);
  assert.match(html, /<a href="acc:\/\/doc\/app\/README.md">README<\/a>/);
  assert.match(html, /Fix &lt;b&gt;it&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>it/);
  assert.match(html, /<td>gone<\/td>/, 'a repo the tree lacks is text, not a link');
  assert.match(html, /<a href="acc:\/\/doc\/~\/.claude">.claude<\/a><\/td><td>user<\/td><td>4<\/td><td>2<\/td><td>1<\/td><td>3<\/td><td>2<\/td><td>1<\/td>/);
  assert.match(html, /The &quot;app&quot;/);
  assert.match(html, /<a href="https:\/\/site.example.com">site.example.com<\/a>/);
  assert.doesNotMatch(html, /href="javascript/);
  assert.match(html, /<li>idea<\/li>/);
  assert.doesNotMatch(html, /<script/i);
});

test('siteUrl links http(s) and bare hosts only', () => {
  assert.equal(siteUrl('https://a.example.com/x'), 'https://a.example.com/x');
  assert.equal(siteUrl('a.example.com'), 'https://a.example.com');
  for (const bad of ['', 'javascript:alert(1)', 'file:///C:/x', 'not a host', 'https://a.example.com/"onmouseover=x']) assert.equal(siteUrl(bad), null, bad);
});

test('scannedAgo', () => {
  assert.equal(scannedAgo('', NOW), 'not yet');
  assert.equal(scannedAgo('2026-12-09T11:59:50Z', NOW), 'just now');
  assert.equal(scannedAgo('2026-12-09T09:00:00Z', NOW), '3 h ago');
  assert.equal(scannedAgo('2026-12-01T12:00:00Z', NOW), '8 days ago');
});

test('acc://projects/ opens from the app only, and its document links open from it', () => {
  assert.equal(isAllowedNavigation(PROJECTS_URL), true);
  assert.equal(isAllowedNavigation(PROJECTS_URL, 'https://evil.example/'), false);
  assert.equal(isAllowedNavigation(PROJECTS_URL, 'acc://doc/app'), false);
  assert.equal(isAllowedNavigation('acc://doc/app/README.md', PROJECTS_URL), true);
  assert.equal(isAllowedNavigation('acc://doc/app/README.md', 'acc://health/'), false);
  assert.equal(isAllowedNavigation('acc://settings/', PROJECTS_URL), false);
  assert.equal(toUrl(PROJECTS_URL), PROJECTS_URL);
});
