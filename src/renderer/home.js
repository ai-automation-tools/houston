// Home (src/shared/home.js): what a new tab shows, and what Houston opens with when there are no
// tabs to bring back. It covers the content area like Settings, as a tab in the strip while it's
// open (app.js). Each section loads on its own, so a slow one (news from the web, the Core) doesn't
// hold up the rest. Text from files, the feed and the web is set as text, never as markup.

import { ago, greeting, needsYou, runTime } from './shared/home.js';
import { recentIcon } from './shared/recent.js';
import { transcriptUrl } from './shared/logs.js';
import { startTitle } from './shared/agents.js';

/** @type {Record<string, string>} */
/** Headlines come from the web: fetched again at most this often, or on Refresh. */
const NEWS_TTL = 10 * 60_000;
/** The Core's and the feed's part: asked again at most this often, or on Refresh. */
const INFO_TTL = 30_000;
/** Space between Home's cards, across and down; styles.css's .home-grid column-gap matches. */
const CARD_GAP = 16;

/**
 * @typedef {{ icon?: string, dot?: string, name: string, sub?: string, title?: string, open?: () => void, acts?: [string, () => void, string?][] }} Item
 */

/**
 * @param {{
 *   api: any,
 *   host: HTMLElement,
 *   openUrl: (url: string) => void,
 *   openRecent: (r: { type: string, target: string, label: string, at: number }) => void,
 *   focusTerminal: (id: number) => void,
 *   openSettings: (section: string) => void,
 *   openPalette: () => void,
 *   showPanel: (name: string) => void,
 *   reviewApprovals: () => void,
 *   addWorkspace: () => void,
 *   newAgent: () => void,
 *   toast: (text: string, action?: null, opts?: { error?: boolean }) => void,
 *   workspaces: () => { active: string, list: { id: string, name: string, folder: string }[] },
 *   sections: string[],
 *   links: { label: string, url: string }[],
 * }} o
 */
export function createHome(o) {
  const { api, host } = o;
  let on = new Set(o.sections);
  let links = o.links;
  /** @type {{ at: number, data: any } | null} */
  let info = null;
  /** @type {{ at: number, data: any } | null} */
  let news = null;
  let approvals = 0;

  // ---- the frame: greeting, search, Needs you, links, then the cards ----
  const inner = el('div', 'home-inner');
  const hello = el('h1');
  const date = el('p', 'home-date');
  const search = el('button', 'home-search');
  search.type = 'button';
  search.append(el('span', '', 'Search files, tabs and commands'), el('kbd', '', 'Ctrl+K'));
  search.addEventListener('click', () => o.openPalette());
  const refresh = iconButton('⟳', 'Refresh Home', () => load(true));
  const custom = iconButton('⚙', 'Choose what Home shows: Settings › Start and new tab', () => o.openSettings('start'));
  const head = el('header', 'home-head');
  const titles = el('div');
  titles.append(hello, date);
  const tools = el('div', 'home-tools');
  tools.append(search, refresh, custom);
  head.append(titles, tools);

  const attention = el('section', 'home-attn');
  attention.setAttribute('aria-label', 'Needs you');
  const linkRow = el('nav', 'home-links');
  linkRow.setAttribute('aria-label', 'Links');
  const grid = el('div', 'home-grid');

  /** @type {Record<string, ReturnType<typeof card>>} */
  const cards = {
    recent: card('Continue', ['Recent', () => o.showPanel('recent')]),
    workspaces: card('Workspaces', ['Add a workspace', () => o.addWorkspace(), 'Pick a folder to open as a workspace']),
    agents: card('Agents', ['Agents tab', () => o.showPanel('agents')]),
    runs: card('Scheduled runs', ['Logs', () => o.showPanel('logs')]),
    feed: card('Feed', ['Feed tab', () => o.showPanel('feed')]),
    news: card('News', ['News tab', () => o.showPanel('news')]),
  };
  grid.append(...Object.values(cards).map((c) => c.el));
  // Cards stack without gaps: the grid's rows are 1px, and each card spans its own height plus
  // the gap, so the card under a short one moves up to it. Order still reads across, then down.
  const fit = new ResizeObserver((entries) => {
    for (const e of entries) /** @type {HTMLElement} */ (e.target).style.gridRowEnd = `span ${Math.ceil(e.borderBoxSize[0].blockSize) + CARD_GAP}`;
  });
  for (const c of Object.values(cards)) fit.observe(c.el);
  inner.append(head, attention, linkRow, grid);
  host.replaceChildren(inner);

  // ---- sections ----

  function renderLinks() {
    linkRow.replaceChildren(...links.map(({ label, url }) => {
      const b = el('button', 'home-link');
      b.type = 'button';
      b.title = url;
      b.append(el('span', 'home-tile', label.trim().charAt(0).toUpperCase() || '•'), el('span', '', label));
      b.addEventListener('click', () => o.openUrl(url));
      return b;
    }));
    const add = el('button', 'home-link add');
    add.type = 'button';
    add.textContent = '+ Add a link';
    add.title = "Settings › Start and new tab › Home's links";
    add.addEventListener('click', () => o.openSettings('start'));
    linkRow.append(add);
  }

  function renderAttention() {
    const rows = needsYou({ approvals, runs: info?.data.runs ?? null, advisories: info?.data.advisories ?? null });
    attention.hidden = !on.has('attention') || !rows.length;
    attention.replaceChildren(el('h2', '', 'Needs you'), list(rows.map((r) => item({
      dot: r.kind === 'approval' ? 'warn' : 'bad',
      name: r.text,
      sub: r.detail,
      ...(r.kind === 'approval' ? { acts: [['Review', o.reviewApprovals]] }
        : r.kind === 'run' && r.session ? { open: () => o.openUrl(transcriptUrl(/** @type {string} */ (r.session))), title: 'Opens its transcript' }
          : r.url ? { open: () => o.openUrl(/** @type {string} */ (r.url)) } : {}),
    }))));
  }

  async function loadRecent() {
    const c = cards.recent;
    try {
      const rows = /** @type {any[]} */ (await api.recent.list()).slice(0, 8);
      c.fill(rows.map((r) => ({ icon: recentIcon(r), name: r.label, sub: ago(r.at, Date.now()), title: r.target, open: () => o.openRecent(r) })),
        'Files, pages and terminals you open show up here.');
    } catch (err) {
      c.fail(err);
    }
  }

  function renderWorkspaces() {
    const w = o.workspaces();
    cards.workspaces.fill(w.list.map((s) => {
      const current = s.id === w.active;
      return {
        dot: current ? 'ok' : '',
        name: s.name,
        sub: [s.folder ? baseName(s.folder) : 'all of Project Hub', current ? 'current' : ''].filter(Boolean).join(' · '),
        title: s.folder || 'The whole Project Hub tree',
        open: current ? undefined : () => api.workspace.switch(s.id).catch(fail),
      };
    }), 'No workspaces yet.');
  }

  async function loadAgents() {
    const c = cards.agents;
    try {
      const a = await api.agents.info();
      if (a.error) { c.note(a.error); return; }
      /** @param {Promise<{ terminal: number }>} p */
      const show = (p) => p.then((r) => o.focusTerminal(r.terminal), fail);
      const rows = /** @type {import('./shared/agents.js').AgentRow[]} */ (a.rows);
      const running = rows.reduce((n, r) => n + r.sessions.length, 0);
      // Sessions start in the workspace's folder: the default workspace has none.
      c.count(running ? `${running} running` : a.folder ? '' : 'open a workspace to start one');
      // No agents yet: the dialog that makes one, not a ctl command (HOU-UX-001).
      if (!rows.length) {
        const make = el('button', 'home-act', 'New agent');
        make.type = 'button';
        make.title = 'Make an agent identity that may work in one folder, and start it';
        make.addEventListener('click', () => o.newAgent());
        c.note('No agents yet. New agent makes one that may work in one folder.', make);
        return;
      }
      c.fill(rows.slice(0, 8).map((r) => {
        const s = r.sessions[0];
        return {
          dot: s ? 'run' : r.canStart ? '' : 'off',
          name: r.name,
          // A draft broad-access identity keeps its warning beside why it can't start (HOU-UX-005).
          sub: s ? `${r.sessions.length} running` : r.broad && r.why ? `⚠ broad access · ${r.why}` : r.why || r.what,
          title: [r.id, r.what, r.why].filter(Boolean).join('\n'),
          acts: s ? [['Show', () => show(api.agents.open(s.id))]]
            : r.canStart && a.folder ? [['Start', () => show(api.agents.start(r.id)), startTitle(r, a.folder)]] : [],
        };
      }), '');
    } catch (err) {
      c.fail(err);
    }
  }

  function renderInfo() {
    if (!info) return;
    const d = info.data;
    const now = new Date();
    const r = cards.runs;
    r.count(`since ${runTime(d.since, now)}`);
    if (d.core) r.note(d.core);
    else {
      r.fill((/** @type {import('../shared/home.js').HomeRun[]} */ (d.runs)).map((x) => ({
        dot: x.status === 'ok' ? 'ok' : x.status === 'running' ? 'run' : 'bad',
        name: x.grant,
        sub: `${runTime(x.startedAt, now)} · ${x.status === 'running' ? 'running' : x.status === 'ok' ? 'finished' : `failed${x.end ? ` (${x.end})` : ''}`}`,
        title: `${x.grant} as ${x.identity}\nStarted ${new Date(x.startedAt).toLocaleString()}\nOpens its transcript`,
        open: () => o.openUrl(transcriptUrl(x.session)),
      })), 'No scheduled runs since then.');
    }
    const f = cards.feed;
    if (d.feedError) { f.note(d.feedError, d.feedUnset ? setUp() : undefined); return; }
    const adv = /** @type {any[]} */ (d.advisories).slice(0, 4);
    f.count(adv.length ? `${adv.length} advisor${adv.length === 1 ? 'y' : 'ies'}` : '');
    f.fill([
      ...adv.map((i) => ({ icon: '⚠', name: `${i.advisory.tool}: ${i.title}`, sub: i.advisory.severity, title: `${i.advisory.summary}\n${i.url}`, open: () => o.openUrl(i.url) })),
      ...(/** @type {any[]} */ (d.highlights)).map((i) => ({ icon: '📄', name: i.title, sub: i.date ? ago(Date.parse(i.date), Date.now()) : '', title: [i.summary, i.url].filter(Boolean).join('\n'), open: () => o.openUrl(i.url) })),
    ], 'Nothing in the feed yet.');
  }

  async function loadInfo(force = false) {
    if (force || !info || Date.now() - info.at > INFO_TTL) {
      try {
        info = { at: Date.now(), data: await api.home.info() };
      } catch (err) {
        cards.runs.fail(err);
        cards.feed.fail(err);
        return;
      }
    }
    renderInfo();
    renderAttention();
  }

  async function loadNews(force = false) {
    const c = cards.news;
    try {
      if (force || !news || Date.now() - news.at > NEWS_TTL) news = { at: Date.now(), data: await api.news.list() };
      const { sources, items } = news.data;
      if (!sources.length) { c.note('No news sources yet: an RSS or Atom feed, a Markdown page, or a local .md file.', setUp()); return; }
      const failing = sources.filter((/** @type {any} */ s) => s.error).length;
      c.count(failing ? `${failing} of ${sources.length} sources failing` : '');
      c.fill((/** @type {any[]} */ (items)).slice(0, 8).map((i) => ({
        icon: '📰', name: i.title, sub: [i.source, i.at ? ago(i.at, Date.now()) : ''].filter(Boolean).join(' · '), title: i.url, open: () => o.openUrl(i.url),
      })), 'No headlines in these sources.');
    } catch (err) {
      news = null;
      c.fail(err);
    }
  }

  /** Everything that's on. @param {boolean} [force] ask again, whatever was fetched lately */
  function load(force = false) {
    const now = new Date();
    hello.textContent = greeting(now.getHours());
    date.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    linkRow.hidden = !on.has('links');
    for (const [id, c] of Object.entries(cards)) c.el.hidden = !on.has(id);
    grid.hidden = !Object.keys(cards).some((id) => on.has(id));
    if (on.has('links')) renderLinks();
    if (on.has('workspaces')) renderWorkspaces();
    if (on.has('recent')) loadRecent();
    if (on.has('agents')) loadAgents();
    if (on.has('news')) loadNews(force);
    if (on.has('runs') || on.has('feed') || on.has('attention')) loadInfo(force);
    api.approvals.list().then((/** @type {any[]} */ l) => { approvals = l.length; renderAttention(); }, () => {});
  }

  const showing = () => !host.hidden;
  api.approvals.onChanged((/** @type {any[]} */ l) => { approvals = l.length; if (showing()) renderAttention(); });
  api.agents.onChanged(() => { if (showing() && on.has('agents')) loadAgents(); });
  api.recent.onChanged(() => { if (showing() && on.has('recent')) loadRecent(); });

  return {
    showing,
    show() { host.hidden = false; load(); },
    hide() { host.hidden = true; },
    /** @param {string[]} list */
    setSections(list) { on = new Set(list); if (showing()) load(); },
    /** @param {{ label: string, url: string }[]} l */
    setLinks(l) { links = l; renderLinks(); },
    /** Another workspace: its list, and Agents, which start in its folder. */
    workspaceChanged() {
      if (!showing()) return;
      if (on.has('workspaces')) renderWorkspaces();
      if (on.has('agents')) loadAgents();
    },
  };

  /** A card: a title, a count or note beside it, a link to where the rest is, and its rows. @param {string} title @param {[string, () => void, string?]} more */
  function card(title, [moreLabel, moreFn, moreTitle]) {
    const c = el('section', 'home-card');
    c.setAttribute('aria-label', title);
    const h = el('header');
    const count = el('span', 'home-count');
    const more = el('button', 'home-more', `${moreLabel} ›`);
    more.type = 'button';
    if (moreTitle) more.title = moreTitle;
    more.addEventListener('click', moreFn);
    h.append(el('h2', '', title), count, more);
    const body = el('div', 'home-body');
    body.append(el('p', 'home-note', 'Loading…'));
    c.append(h, body);
    return {
      el: c,
      /** @param {string} t */
      count: (t) => { count.textContent = t; },
      /** @param {Item[]} rows @param {string} empty */
      fill: (rows, empty) => body.replaceChildren(rows.length ? list(rows.map(item)) : el('p', 'home-note', empty)),
      /** @param {string} t @param {HTMLElement} [extra] */
      note: (t, extra) => body.replaceChildren(el('p', 'home-note', t), ...(extra ? [extra] : [])),
      /** @param {unknown} err */
      fail: (err) => body.replaceChildren(el('p', 'home-note bad', errText(err))),
    };
  }

  /** News and the Feed are set up in Settings › Sources. */
  function setUp() {
    const b = el('button', 'home-setup', 'Set up in Settings');
    b.type = 'button';
    b.addEventListener('click', () => o.openSettings('sources'));
    return b;
  }

  /** @param {unknown} err */
  function fail(err) { o.toast(errText(err), null, { error: true }); }
}

/** One row: a dot or icon, a name, a note, and buttons. The row itself opens when it can. @param {Item} r */
function item(r) {
  const li = el('li', 'home-item');
  const main = el(r.open ? 'button' : 'div', 'home-open');
  if (r.open) { /** @type {HTMLButtonElement} */ (main).type = 'button'; main.addEventListener('click', r.open); }
  if (r.title) main.title = r.title;
  main.append(r.dot !== undefined ? el('span', `home-dot ${r.dot}`) : el('span', 'home-icon', r.icon ?? '•'), el('span', 'home-name', r.name));
  if (r.sub) main.append(el('span', 'home-sub', r.sub));
  li.append(main);
  for (const [label, fn, title] of r.acts ?? []) {
    const b = el('button', 'home-act', label);
    b.type = 'button';
    if (title) b.title = title;
    b.addEventListener('click', () => { b.disabled = true; Promise.resolve(fn()).finally(() => { b.disabled = false; }); });
    li.append(b);
  }
  return li;
}

/** @param {HTMLElement[]} rows */
function list(rows) {
  const ul = el('ul', 'home-list');
  ul.append(...rows);
  return ul;
}

/** @param {string} label @param {string} title @param {() => void} fn */
function iconButton(label, title, fn) {
  const b = el('button', 'icon-btn home-tool', label);
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.addEventListener('click', fn);
  return b;
}

/** @param {string} tag @param {string} [cls] @param {string} [text] */
function el(tag, cls = '', text = '') {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** @param {string} p */
function baseName(p) { return p.split(/[\\/]/).filter(Boolean).pop() || p; }

/** @param {unknown} err */
function errText(err) {
  return (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

