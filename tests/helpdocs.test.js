import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOCS_URL, DOC_TOPICS, docsUrl, panelTopic } from '../src/shared/helpdocs.js';

const PAGES = ['', 'setup.html', 'claude-code.html', 'features.html', 'window.html', 'home.html', 'browser.html', 'terminals.html', 'workspaces.html',
  'profiles.html', 'command-palette.html', 'settings.html', 'chat.html', 'health.html', 'connections.html', 'projects.html', 'files.html', 'bookmarks.html', 'recent.html',
  'news.html', 'feed.html', 'mcp-tab.html', 'cronsole.html', 'git.html', 'dev-servers.html', 'agents.html', 'logs.html', 'integrations.html',
  'remote.html', 'security-model.html', 'first-agent.html', 'core-at-logon.html', 'mcp-server.html', 'contributing.html'];

test('docsUrl: every topic is a page of the docs, at most one section deep', () => {
  for (const topic of Object.keys(DOC_TOPICS)) {
    const url = docsUrl(topic);
    assert.ok(url.startsWith(DOCS_URL), topic);
    const [page, section, extra] = url.slice(DOCS_URL.length).split('#');
    assert.ok(PAGES.includes(page), `${topic}: ${page}`);
    assert.equal(extra, undefined, topic);
    if (section !== undefined) assert.match(section, /^[a-z0-9-]+$/, topic);
  }
  assert.equal(docsUrl('docs'), DOCS_URL);
  assert.equal(docsUrl('cron'), `${DOCS_URL}cronsole.html#what-the-cron-tab-shows`);
  assert.throws(() => docsUrl('nope'), /no docs topic/);
  assert.throws(() => docsUrl('toString'), /no docs topic/);
});

test('panelTopic: each sidebar tab has its page; anything else opens the start page', () => {
  const html = readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  const panels = [...html.matchAll(/<button role="tab"[^>]*data-panel="([a-z]+)"/g)].map((m) => m[1]);
  assert.ok(panels.length >= 10);
  for (const p of panels) assert.equal(panelTopic(p), p, `sidebar tab ${p} has no docs page`);
  assert.equal(docsUrl('recent'), `${DOCS_URL}recent.html`);
  assert.equal(panelTopic('search'), 'docs');
  assert.equal(panelTopic(undefined), 'docs');
  assert.equal(panelTopic('constructor'), 'docs');
});

// The ids live in the houston-site repo. With its clone beside this one, check each page and id still
// exists, so a heading renamed there shows up here before a user follows a dead link. A clone checked
// out on an older branch may not have a newer page yet: that page is skipped, not failed.
const site = fileURLToPath(new URL('../../houston-site/docs/', import.meta.url));
test('docsUrl: every section id exists in a houston-site clone beside this repo', { skip: !existsSync(site) && 'no ../houston-site clone' }, (t) => {
  for (const topic of Object.keys(DOC_TOPICS)) {
    const [page, section] = docsUrl(topic).slice(DOCS_URL.length).split('#');
    if (!existsSync(site + (page || 'index.html'))) { t.diagnostic(`${page}: not in this clone's branch`); continue; }
    const html = readFileSync(site + (page || 'index.html'), 'utf8');
    if (section) assert.ok(html.includes(` id="${section}"`), `${topic}: ${page}#${section} not found`);
  }
});
