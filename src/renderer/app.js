// Shell UI entry point: wires the sidebar, the browser tab strip and address bar, and
// the terminal panel, and keeps the main process told where the browser pane sits.

import { Sidebar, rememberFavicon, toast } from './sidebar.js';
import { startChat } from './chat.js';
import { TerminalPanel } from './terminal.js';
import { createPalette } from './palette.js';
import { createConnections } from './connections.js';
import { defaultAction, flattenBookmarks, search } from './shared/tree.js';
import { stepSelection, suggestAddresses } from './shared/suggest.js';
import { docUrl, isDocUrl } from './shared/docs.js';
import { cycleTab, pickTab, tabMenu } from './shared/session.js';
import { isCronsoleUrl } from './shared/cronsole.js';
import { isFavorite } from './shared/favorites.js';
import { describeAsk, secondsLeft } from './shared/approvals.js';
import { createPrefs } from './prefs.js';
import { createHome } from './home.js';
import { HEALTH_URL } from './shared/health.js';
import { profileRows } from './shared/profiles.js';

/** @type {any} */
const api = /** @type {any} */ (window).acc;
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

const info = await api.info();
const cron = await api.cronsole.info();
/** @typedef {{ active: string, list: { id: string, name: string, folder: string, hubId: string }[], folder: string, terminals: string[], live: boolean }} SpaceInfo */
/** @type {SpaceInfo} */
let space = await api.workspace.info();
// The active profile's name, on the 🧭 button when it isn't the default (H5). Read once: switching restarts the app.
const profileName = await api.profile.info().then((/** @type {any} */ p) => p.name, () => '');
const layout = info.layout;
// Settings › Startup: start with the terminal panel closed, for this launch, without saving it as closed.
if (layout.startTerminal === false) layout.terminalOpen = false;
// Settings › General › Sidebar tabs: icons, names or both (styles.css reads the attribute).
const sideTabs = /** @type {HTMLElement} */ (document.querySelector('.side-tabs'));
sideTabs.dataset.labels = layout.tabLabels ?? 'both';
const appEl = $('app');
const mainEl = $('main');
const content = $('content');
const address = /** @type {HTMLInputElement} */ ($('address'));
const star = /** @type {HTMLButtonElement} */ ($('star'));
/** Hub's favorites, for the address-bar star; refreshed on load and after each toggle. */
let favorites = /** @type {any[]} */ ([]);

// ---- layout ----------------------------------------------------------------

document.documentElement.style.setProperty('--sidebar-w', `${layout.sidebarWidth}px`);
document.documentElement.style.setProperty('--term-h', `${layout.terminalHeight}px`);
mainEl.classList.toggle('no-terminal', !layout.terminalOpen);
document.documentElement.style.setProperty('--chat-w', `${layout.chatWidth}px`);
appEl.classList.toggle('no-chat', !layout.chatOpen);
$('chat-toggle').setAttribute('aria-pressed', String(layout.chatOpen));

function reportBounds() {
  const r = content.getBoundingClientRect();
  api.tabs.setBounds({ x: r.left, y: r.top, width: r.width, height: r.height });
}
new ResizeObserver(reportBounds).observe(content);
window.addEventListener('resize', reportBounds);

/**
 * Drag a splitter. The browser pane is a separate view that swallows mouse events, so
 * it's hidden for the length of the drag.
 * @param {HTMLElement} handle
 * @param {(e: PointerEvent) => void} move
 * @param {() => void} done
 */
function dragSplitter(handle, move, done) {
  handle.addEventListener('pointerdown', (e) => {
    handle.setPointerCapture(e.pointerId);
    api.tabs.setHidden(true);
    const onMove = (/** @type {PointerEvent} */ ev) => move(ev);
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      api.tabs.setHidden(false);
      reportBounds();
      terminals.fitActive();
      done();
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp, { once: true });
  });
}

dragSplitter($('side-split'), (e) => {
  layout.sidebarWidth = Math.min(600, Math.max(200, e.clientX));
  document.documentElement.style.setProperty('--sidebar-w', `${layout.sidebarWidth}px`);
}, () => api.saveLayout({ sidebarWidth: layout.sidebarWidth }));

dragSplitter($('term-split'), (e) => {
  layout.terminalHeight = Math.min(window.innerHeight - 200, Math.max(120, window.innerHeight - e.clientY));
  document.documentElement.style.setProperty('--term-h', `${layout.terminalHeight}px`);
}, () => api.saveLayout({ terminalHeight: layout.terminalHeight }));

// The chat pane on the right; its width leaves the browser at least 320 px.
dragSplitter($('chat-split'), (e) => {
  const room = window.innerWidth - (appEl.classList.contains('no-sidebar') ? 0 : layout.sidebarWidth) - 320;
  layout.chatWidth = Math.max(260, Math.min(800, room, window.innerWidth - e.clientX));
  document.documentElement.style.setProperty('--chat-w', `${layout.chatWidth}px`);
}, () => api.saveLayout({ chatWidth: layout.chatWidth }));

/** Show or hide the chat pane, and remember it. @param {boolean} open */
function setChatOpen(open) {
  appEl.classList.toggle('no-chat', !open);
  layout.chatOpen = open;
  $('chat-toggle').setAttribute('aria-pressed', String(open));
  api.saveLayout({ chatOpen: open });
  requestAnimationFrame(() => { reportBounds(); terminals.fitActive(); });
  if (open) $('chat-input').focus();
}
$('chat-toggle').addEventListener('click', () => setChatOpen(appEl.classList.contains('no-chat')));
$('chat-hide').addEventListener('click', () => setChatOpen(false));

// ---- terminals ---------------------------------------------------------------

const terminals = new TerminalPanel({ host: $('term-host'), tabs: $('term-tabs'), api, openLink: (url) => openUrl(url), prefs: layout });

/** @param {boolean} open */
function setTerminalOpen(open) {
  mainEl.classList.toggle('no-terminal', !open);
  layout.terminalOpen = open;
  api.saveLayout({ terminalOpen: open });
  requestAnimationFrame(() => { reportBounds(); terminals.fitActive(); });
}

/** @param {string} [cwd] the workspace's folder when left out @param {string} [shell] */
async function openTerminal(cwd, shell) {
  setTerminalOpen(true);
  cwd ||= space.folder || undefined;
  try {
    return await terminals.open(cwd, shell);
  } catch (err) {
    toast(`Couldn't start a terminal: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

$('term-new').addEventListener('click', () => openTerminal());
$('term-shells').addEventListener('click', async () => {
  const picked = await api.menu(info.shells.map((/** @type {{ id: string, label: string }} */ s) => ({ id: s.id, label: s.label })));
  if (picked) openTerminal(undefined, picked);
});

// ---- terminal_run, cron_run, tab_click and tab_fill confirmations ------------
// One bar at a time over the terminal; the rest wait their turn. Main holds the
// command and folder; Run answers true, and main opens the run's own terminal, which
// arrives here through term:opened.

/** @type {{ id: number, command?: string, cwd?: string, task?: string, action?: string, page?: string }[]} */
const asks = [];

function showAsk() {
  const ask = asks[0];
  $('confirm-bar').hidden = !ask;
  if (!ask) return;
  if (mainEl.classList.contains('no-terminal')) setTerminalOpen(true);
  // A command names the terminal it goes to; a Cronsole task (cron_run) names Cronsole; a
  // click or typing (tab_click, tab_fill) names the attached tab's host.
  $('confirm-cmd').textContent = ask.task ?? ask.action ?? ask.command ?? '';
  $('confirm-where').textContent = ask.task !== undefined ? 'Cronsole'
    : ask.page !== undefined ? `the tab attached for agents, at ${ask.page}`
      : `its own PowerShell terminal in ${ask.cwd ?? 'your home folder'}, which ends with the command`;
  // Deny takes focus, so an Enter meant for the terminal can't run the command.
  $('confirm-deny').focus();
}

/** @param {boolean} run */
async function answerAsk(run) {
  const ask = asks.shift();
  if (!ask) return;
  $('confirm-bar').hidden = true;
  await api.mcp.answer(ask.id, run ? true : null);
  showAsk();
}

// ---- the Core's approval inbox ----------------------------------------------
// One card at a time, oldest first, with its countdown; the Core denies it when that runs out.
// The bar shows what the Core holds; answering only sends once, session or deny back.

/** @type {import('./shared/approvals.js').Approval[]} */
let approvalCards = [];
/** The card the bar shows, so a refresh doesn't steal focus from it. */
let shownApproval = '';

function showApproval() {
  const card = approvalCards[0];
  $('approval-bar').hidden = !card;
  if (!card) { shownApproval = ''; return; }
  if (mainEl.classList.contains('no-terminal')) setTerminalOpen(true);
  // A broad-access identity is marked wherever it appears (H5): nothing contains it.
  $('approval-who').textContent = card.containment === 'unconfined' ? `${card.identity} ⚠ broad access, unconfined` : card.identity;
  $('approval-what').textContent = describeAsk(card);
  $('approval-where').textContent = `in ${card.workspace}${approvalCards.length > 1 ? ` · 1 of ${approvalCards.length}` : ''}`;
  tickApproval();
  // Deny takes focus, so an Enter meant for a terminal can't allow anything.
  if (shownApproval !== card.id) { shownApproval = card.id; $('approval-deny').focus(); }
}

function tickApproval() {
  const card = approvalCards[0];
  if (card) $('approval-left').textContent = `denies in ${secondsLeft(card.expiresAt, Date.now())} s`;
}
setInterval(tickApproval, 1000);

/** @param {'once' | 'session' | 'deny'} answer */
async function answerApproval(answer) {
  const card = approvalCards[0];
  if (!card) return;
  approvalCards = approvalCards.slice(1);
  showApproval();
  try {
    await api.approvals.decide(card.id, answer);
  } catch (err) {
    toast(`Couldn't answer: ${err instanceof Error ? err.message : err}`);
  }
}

$('approval-once').addEventListener('click', () => answerApproval('once'));
$('approval-session').addEventListener('click', () => answerApproval('session'));
$('approval-deny').addEventListener('click', () => answerApproval('deny'));
api.approvals.onChanged((/** @type {any[]} */ list) => { approvalCards = list; showApproval(); });
api.approvals.list().then((/** @type {any[]} */ list) => { approvalCards = list; showApproval(); });

// Stop All: no confirm, it's the emergency button. Main does the work; the toast comes back the
// same way for the button, the hotkey and the tray.
$('settings-open').addEventListener('click', () => runAction('settings'));
$('stop-all').addEventListener('click', () => { api.agents.stopAll().catch((/** @type {unknown} */ err) => toast(errText(err))); });
api.agents.onStopped((/** @type {{ stopped?: number, paused?: number, error?: string }} */ r) => {
  // Paused standing grants stay paused until the operator resumes each one, so say so.
  const paused = r.paused ? `\nPaused ${r.paused} standing grant${r.paused === 1 ? '' : 's'}: no scheduled run starts until you resume it on the Integrations tab.` : '';
  toast(r.error ? `Stop All: ${r.error}`
    : `${r.stopped ? `Stop All: stopped ${r.stopped} agent session${r.stopped === 1 ? '' : 's'}` : 'Stop All: no agent session was running'}${paused}`);
});

// A run's terminal, opened by main on Run: shown and brought forward.
api.term.onOpened((/** @type {any} */ t) => {
  setTerminalOpen(true);
  terminals.activate(terminals.attach(t));
});

$('confirm-run').addEventListener('click', () => answerAsk(true));
$('confirm-deny').addEventListener('click', () => answerAsk(false));
api.mcp.onConfirm((/** @type {{ id: number, command?: string, task?: string }} */ ask) => {
  asks.push(ask);
  if (asks.length === 1) showAsk();
});
api.mcp.onCancel((/** @type {number} */ id) => {
  const i = asks.findIndex((a) => a.id === id);
  if (i < 0) return;
  asks.splice(i, 1);
  if (i === 0) showAsk();
});
$('term-toggle').addEventListener('click', () => setTerminalOpen(false));

// ---- browser tabs ------------------------------------------------------------

// Extension toolbar buttons (LastPass, Rakuten, …) from electron-chrome-extensions.
/** @type {HTMLElement | null} */
let actions = null;
if (customElements.get('browser-action-list')) {
  actions = document.createElement('browser-action-list');
  actions.setAttribute('partition', info.browsePartition);
  actions.setAttribute('alignment', 'bottom left');
  $('actions-host').append(actions);
}

/** @type {Map<number, HTMLElement>} */
const tabEls = new Map();
/** @type {Map<number, { url: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean }>} */
const tabState = new Map();
/** @type {number | null} */
let activeTab = null;

/** @param {string} url @param {{ background?: boolean }} [opts] */
async function openUrl(url, opts = {}) {
  const prev = activeTab;
  const id = await api.tabs.create(url);
  if (opts.background && prev !== null) api.tabs.activate(prev);
  return id;
}

/**
 * Show a Hub file or folder as a document page (acc://doc). Reuses a tab already
 * showing one, so clicking through files moves one tab along; Ctrl+click opens another.
 * @param {string} id
 * @param {{ newTab?: boolean }} [opts]
 */
async function viewDoc(id, opts = {}) {
  const url = docUrl(id);
  const docTab = opts.newTab ? undefined : [...tabState].find(([, t]) => t.url && isDocUrl(t.url))?.[0];
  if (docTab === undefined) return openUrl(url);
  await api.tabs.activate(docTab);
  await api.tabs.navigate(url);
}

api.tabs.onCreated((/** @type {any} */ t) => {
  const el = document.createElement('div');
  el.className = 'tab';
  el.dataset.id = String(t.id);
  el.setAttribute('role', 'tab');
  el.innerHTML = '<img alt="" hidden><span class="title">New tab</span><button class="close" aria-label="Close tab">×</button>';
  el.addEventListener('click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest('.close')) api.tabs.close(t.id);
    else api.tabs.activate(t.id);
  });
  el.addEventListener('auxclick', (e) => { if (e.button === 1 && !el.classList.contains('pinned')) api.tabs.close(t.id); });
  el.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    const url = tabState.get(t.id)?.url || '';
    const menu = tabMenu(tabOrder(), t.id, (id) => Boolean(tabEls.get(id)?.classList.contains('pinned')), Boolean(url));
    const picked = await api.menu(menu.items);
    if (picked === 'reload') { await api.tabs.activate(t.id); api.tabs.command('reload'); }
    if (picked === 'duplicate') openUrl(url);
    if (picked === 'copy') navigator.clipboard.writeText(url).then(() => toast(`Copied ${url}`), () => toast("Couldn't copy to the clipboard"));
    if (picked === 'close') api.tabs.close(t.id);
    for (const id of picked === 'others' ? menu.others : picked === 'right' ? menu.right : []) api.tabs.close(id);
  });
  $('tab-list').append(el);
  tabEls.set(t.id, el);
  updateTab(t);
  // A tab opened from Home (a link, the address bar) takes its place, as a new tab page does in Chrome.
  // (Its tab:activated can come first: electron-chrome-extensions selects a tab as it's added.)
  if (home.showing()) dropHome();
});

api.tabs.onUpdate(updateTab);

/** Cronsole's UI: the pinned tab if there is one, else a new tab that becomes it. */
function openCronsole() {
  const pinned = [...tabEls].find(([, el]) => el.classList.contains('pinned'))?.[0];
  if (pinned === undefined) openUrl(cron.ui);
  else api.tabs.activate(pinned);
}

/** @param {any} t */
function updateTab(t) {
  const el = tabEls.get(t.id);
  if (!el) return;
  tabState.set(t.id, { ...(tabState.get(t.id) || {}), ...t });
  const title = t.title || t.url || 'New tab';
  /** @type {HTMLElement} */ (el.querySelector('.title')).textContent = title;
  el.title = `${title}\n${t.url}${t.agent ? '\nAttached for agents: they can ask to click and type here' : ''}`;
  el.classList.toggle('loading', Boolean(t.loading));
  el.classList.toggle('agent', Boolean(t.agent));
  // A tab showing Cronsole's UI is the pinned one: first in the strip, no close button.
  const pinned = Boolean(t.url) && isCronsoleUrl(t.url, cron.ui);
  el.classList.toggle('pinned', pinned);
  if (pinned && el.parentElement?.firstElementChild !== el) $('tab-list').prepend(el);
  if (t.favicon !== undefined) {
    const img = /** @type {HTMLImageElement} */ (el.querySelector('img'));
    img.hidden = !t.favicon;
    if (t.favicon) {
      img.src = t.favicon;
      if (t.url) rememberFavicon(t.url, t.favicon);
    }
  }
  if (t.id === activeTab) syncNavbar();
}

api.tabs.onActivated((/** @type {number} */ id) => {
  if (id !== activeTab && !findForm.hidden && !findInTerminal) closeFind();
  activeTab = id;
  prefsPane.hide();
  settingsTab.classList.remove('active');
  settingsTab.setAttribute('aria-selected', 'false');
  if (home.showing() && !tabEls.has(id)) dropHome();
  home.hide();
  homeTab.classList.remove('active');
  homeTab.setAttribute('aria-selected', 'false');
  for (const [tid, el] of tabEls) {
    el.classList.toggle('active', tid === id);
    el.setAttribute('aria-selected', String(tid === id));
  }
  tabEls.get(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  actions?.setAttribute('tab', String(id));
  syncNavbar();
});

api.tabs.onClosed((/** @type {number} */ id) => {
  tabEls.get(id)?.remove();
  tabEls.delete(id);
  tabState.delete(id);
  if (activeTab === id) activeTab = null;
  if (!tabEls.size) showHome();
});

/** Tab ids in the order the strip shows them (the pinned tab first). */
const tabOrder = () => [...$('tab-list').querySelectorAll('.tab')].map((el) => Number(/** @type {HTMLElement} */ (el).dataset.id));

function syncNavbar() {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  if (document.activeElement !== address) address.value = s?.url && s.url !== 'about:blank' ? s.url : '';
  /** @type {HTMLButtonElement} */ (document.querySelector('[data-cmd="back"]')).disabled = !s?.canGoBack;
  /** @type {HTMLButtonElement} */ (document.querySelector('[data-cmd="forward"]')).disabled = !s?.canGoForward;
  syncStar();
}

/** The address-bar ☆: only a web page can be starred, and it shows filled when it is. */
function syncStar() {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  const url = s?.url;
  const starrable = Boolean(url) && /^https?:/i.test(url);
  star.hidden = !starrable;
  if (!starrable) return;
  const on = isFavorite(favorites, url);
  star.textContent = on ? '★' : '☆';
  star.classList.toggle('starred', on);
  star.setAttribute('aria-pressed', String(on));
  star.title = on ? 'Remove from Project Hub favorites' : 'Add to Project Hub favorites';
}

star.addEventListener('click', async () => {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  const url = s?.url;
  if (!url || !/^https?:/i.test(url)) return;
  try {
    const out = await api.hub.favorite(url, s?.title || url);
    favorites = out.roots || [];
    toast(out.starred ? `Added to Hub favorites: ${url}` : `Removed from Hub favorites: ${url}`);
    syncStar();
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
  }
});

$('address-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = (pickedSuggestion() || address.value).trim();
  closeSuggest();
  if (!text) return;
  if (activeTab === null || prefsPane.showing()) api.tabs.create(text);
  else api.tabs.navigate(text);
  address.blur();
});
address.addEventListener('focus', () => address.select());
for (const btn of document.querySelectorAll('[data-cmd]')) {
  btn.addEventListener('click', () => api.tabs.command(/** @type {HTMLElement} */ (btn).dataset.cmd));
}
$('new-tab').addEventListener('click', () => showHome(true));
$('open-external').addEventListener('click', () => {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  if (s?.url) api.tabs.openExternal(s.url);
});

address.addEventListener('blur', () => closeSuggest());

// ---- Home ----------------------------------------------------------------------
// A new tab (Ctrl+T, ＋) and the window with no tabs show Home (home.js), a tab in the strip while
// it's open, like Settings. Opening a page from it replaces it; its × goes back to the tab it covered.

/** The browser tab Home covered, to go back to when it closes. @type {number | null} */
let homeFrom = null;
const homeTab = document.createElement('div');
homeTab.className = 'tab home-tab';
homeTab.setAttribute('role', 'tab');
homeTab.innerHTML = '<span class="home-glyph" aria-hidden="true">⌂</span><span class="title">Home</span><button class="close" aria-label="Close Home">×</button>';
homeTab.addEventListener('click', (e) => {
  if (/** @type {HTMLElement} */ (e.target).closest('.close')) closeHome();
  else showHome();
});

/** @param {boolean} [focusAddress] a new tab puts the cursor in the address bar, as a browser does */
function showHome(focusAddress = false) {
  prefsPane.hide();
  settingsTab.classList.remove('active');
  settingsTab.setAttribute('aria-selected', 'false');
  if (activeTab !== null) homeFrom = activeTab;
  activeTab = null;
  for (const el of tabEls.values()) { el.classList.remove('active'); el.setAttribute('aria-selected', 'false'); }
  if (!homeTab.isConnected) $('tab-list').append(homeTab);
  homeTab.classList.add('active');
  homeTab.setAttribute('aria-selected', 'true');
  homeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  api.tabs.setHidden(true);
  home.show();
  syncNavbar();
  if (focusAddress) address.focus();
}

/** Home out of the strip and off the content area. */
function dropHome() {
  homeTab.remove();
  home.hide();
}

/** Home's ×: back to the tab it covered, or the last one. With no tabs open, Home stays. */
function closeHome() {
  if (!tabEls.size) return;
  dropHome();
  api.tabs.activate(homeFrom !== null && tabEls.has(homeFrom) ? homeFrom : tabOrder().pop());
}

// ---- find in page --------------------------------------------------------------

const findForm = $('find-form');
const findInput = /** @type {HTMLInputElement} */ ($('find-input'));

// Ctrl+F searches the terminal when it has focus, otherwise the page.
let findInTerminal = false;

/** @param {boolean} forward @param {boolean} fresh */
function runFind(forward, fresh) {
  if (!findInput.value) return;
  if (findInTerminal) terminals.find(findInput.value, forward, fresh);
  else api.tabs.find(findInput.value, forward, fresh);
}
function stopFind() {
  $('find-count').textContent = '';
  if (findInTerminal) terminals.clearFind();
  else api.tabs.stopFind();
}
function openFind() {
  const toTerminal = terminals.hasFocus();
  if (!findForm.hidden && toTerminal !== findInTerminal) stopFind();
  findInTerminal = toTerminal;
  const label = findInTerminal ? 'Find in terminal' : 'Find in page';
  findInput.placeholder = label;
  findInput.setAttribute('aria-label', label);
  findForm.setAttribute('aria-label', label);
  findForm.hidden = false;
  findInput.focus();
  findInput.select();
  runFind(true, true);
}
function closeFind() {
  findForm.hidden = true;
  stopFind();
  if (findInTerminal) terminals.focus();
}
findInput.addEventListener('input', () => {
  if (findInput.value) runFind(true, true);
  else stopFind();
});
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runFind(!e.shiftKey, false); }
  if (e.key === 'Escape') closeFind();
});
$('find-next').addEventListener('click', () => runFind(true, false));
$('find-prev').addEventListener('click', () => runFind(false, false));
$('find-close').addEventListener('click', closeFind);
terminals.onFindResults = (r) => {
  if (findForm.hidden || !findInTerminal) return;
  // resultIndex is -1 once the matches pass the highlight limit (1000).
  $('find-count').textContent = !r.resultCount ? '0/0' : r.resultIndex < 0 ? `${r.resultCount}+` : `${r.resultIndex + 1}/${r.resultCount}`;
};
api.tabs.onFound((/** @type {number} */ id, /** @type {{ active: number, total: number }} */ r) => {
  if (id === activeTab && !findForm.hidden && !findInTerminal) $('find-count').textContent = r.total ? `${r.active}/${r.total}` : '0/0';
});

// Downloads and saved pages (main/downloads.js): a note when one starts and how it ended.
api.downloads.onEvent((/** @type {{ state: string, name: string, file?: string, error?: string }} */ d) => {
  if (d.state === 'started') toast(`Downloading ${d.name}…`);
  else if (d.state === 'completed' && d.file) {
    const file = d.file;
    toast(`Downloaded ${d.name}`, { label: 'Show in folder', run: () => api.downloads.show(file).catch((/** @type {unknown} */ err) => toast(errText(err))) });
  } else toast(`${d.name}: ${d.state === 'cancelled' ? 'download cancelled' : `download failed${d.error ? ` (${d.error})` : ''}`}`);
});

// ---- sidebar -----------------------------------------------------------------

const sidebar = new Sidebar({
  api, layout, openUrl, openTerminal: (cwd) => openTerminal(cwd), viewDoc, openCronsole, openSettings: (section) => prefsPane.open(section), openHome: () => showHome(),
  // An agent session's tab: main opened it (term:opened) or it was already open.
  focusTerminal: (id) => { setTerminalOpen(true); terminals.activate(id); },
});

// ---- address-bar suggestions -------------------------------------------------
// Pages from Recent, Hub's favorites and the sidebar's bookmark source that match
// what's typed (shared/suggest.js). The arrows move the highlight, Enter opens it,
// Escape closes the list; with nothing highlighted Enter goes to the typed text.

const suggestBox = $('address-suggest');
/** @type {import('./shared/suggest.js').Suggestion[]} */
let suggestions = [];
let suggestSel = -1;

/** The highlighted suggestion's URL, if one is. */
function pickedSuggestion() {
  return suggestSel >= 0 ? suggestions[suggestSel]?.url || '' : '';
}

function closeSuggest() {
  suggestions = [];
  suggestSel = -1;
  if (suggestBox.hidden) return;
  suggestBox.hidden = true;
  address.setAttribute('aria-expanded', 'false');
  address.removeAttribute('aria-activedescendant');
  if (activeTab !== null) api.tabs.setHidden(false);
}

function markSuggest() {
  suggestBox.querySelectorAll('.pal-row').forEach((row, i) => {
    row.classList.toggle('active', i === suggestSel);
    row.setAttribute('aria-selected', String(i === suggestSel));
  });
  if (suggestSel >= 0) address.setAttribute('aria-activedescendant', `sug-${suggestSel}`);
  else address.removeAttribute('aria-activedescendant');
}

function renderSuggest() {
  const bookmarks = [...flattenBookmarks(Array.isArray(favorites) ? favorites : []), ...sidebar.bookmarkIndex];
  suggestions = suggestAddresses({ recent: sidebar.recent, bookmarks }, address.value);
  suggestSel = -1;
  if (!suggestions.length) { closeSuggest(); return; }
  suggestBox.innerHTML = '';
  suggestions.forEach((s, i) => {
    const row = document.createElement('div');
    row.className = 'row pal-row';
    row.id = `sug-${i}`;
    row.setAttribute('role', 'option');
    row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
    /** @type {HTMLElement} */ (row.querySelector('.icon')).textContent = s.kind === 'recent' ? '🕘' : '★';
    /** @type {HTMLElement} */ (row.querySelector('.name')).textContent = s.title;
    /** @type {HTMLElement} */ (row.querySelector('.sub')).textContent = s.url;
    // mousedown would blur the address bar and close the list before the click lands.
    row.addEventListener('mousedown', (e) => e.preventDefault());
    row.addEventListener('mousemove', () => { if (suggestSel !== i) { suggestSel = i; markSuggest(); } });
    row.addEventListener('click', () => { suggestSel = i; $('address-form').requestSubmit(); });
    suggestBox.append(row);
  });
  if (suggestBox.hidden) {
    suggestBox.hidden = false;
    address.setAttribute('aria-expanded', 'true');
    api.tabs.setHidden(true);
  }
  markSuggest();
}

address.addEventListener('input', renderSuggest);
address.addEventListener('keydown', (e) => {
  if (suggestBox.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    suggestSel = stepSelection(suggestSel, e.key === 'ArrowDown' ? 1 : -1, suggestions.length);
    markSuggest();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeSuggest();
  }
});

// ---- workspaces --------------------------------------------------------------

const spaceBtn = $('workspace');

/**
 * Show a workspace: its name, its Files folder and its terminals. Main has already
 * swapped the tabs and the conversation. A workspace with no terminals running yet
 * opens fresh shells in its saved folders; nothing is typed into them.
 * @param {SpaceInfo} w
 */
async function showSpace(w) {
  space = w;
  const cur = w.list.find((x) => x.id === w.active);
  spaceBtn.textContent = `🧭 ${profileName && profileName !== 'Default' ? `${profileName} · ` : ''}${cur && w.active !== 'default' ? cur.name : 'Houston'}`;
  spaceBtn.title = `Workspace: ${cur?.name || 'Default'}${w.folder ? ` (${w.folder})` : ''}. Click to switch, add or remove a workspace.`;
  sidebar.setRoot(cur?.hubId || '');
  terminals.showWorkspace(w.active);
  home.workspaceChanged();
  if (w.live || !layout.terminalOpen) return;
  for (const dir of w.terminals.length ? w.terminals : [w.folder]) await openTerminal(dir || undefined);
}
api.workspace.onChanged((/** @type {SpaceInfo} */ w) => showSpace(w));

// The 🧭 menu: a popover under the button (the button opens and closes it; Esc or a click
// outside closes it). Workspaces with their folders, Add, then the profiles when there's more
// than one. The browser pane is a view above the shell, so it's hidden while the menu shows.
const spaceMenu = $('space-menu');

/** @param {string} tag @param {string} [cls] @param {string} [text] */
const mk = (tag, cls = '', text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text });

/**
 * A menu row: a dot, a name over a muted line, and something on the right.
 * @param {{ dot: string, name: string, sub: string, title?: string, right?: HTMLElement | null, onPick?: (() => unknown) | null }} r
 */
function menuRow(r) {
  const row = mk('div', 'sm-row');
  const b = mk('button', 'sm-item');
  b.title = r.title || '';
  const text = mk('span', 'sm-text');
  text.append(mk('span', 'sm-name', r.name), mk('span', 'sm-sub', r.sub));
  b.append(mk('span', `home-dot ${r.dot}`), text);
  if (r.onPick) b.addEventListener('click', () => { spaceMenu.hidePopover(); menuDo(/** @type {() => unknown} */ (r.onPick)); });
  else b.classList.add('current');
  row.append(b);
  if (r.right) row.append(r.right);
  return row;
}

/** @param {() => unknown} fn */
async function menuDo(fn) {
  try { await fn(); } catch (err) { toast(errText(err)); }
}

/** @param {Awaited<ReturnType<typeof api.profile.info>> | null} prof */
function renderSpaceMenu(prof) {
  const head = mk('div', 'sm-head');
  head.append(mk('span', '', 'Workspaces'), mk('span', 'sm-count', String(space.list.length)));
  const list = space.list.map((w) => {
    const current = w.id === space.active;
    let right = null;
    if (current) right = mk('span', 'sm-pill', 'current');
    if (w.id !== 'default') {
      // Remove takes two clicks: the first arms it. The folder is never touched.
      const x = mk('button', 'sm-x', '×');
      x.title = `Remove ${w.name} from Houston (the folder stays)`;
      x.addEventListener('click', () => {
        if (!x.classList.contains('armed')) { x.classList.add('armed'); x.textContent = 'Remove'; return; }
        spaceMenu.hidePopover();
        menuDo(() => api.workspace.remove(w.id));
      });
      const wrap = mk('span', 'sm-right');
      wrap.append(...(right ? [right] : []), x);
      right = wrap;
    }
    return menuRow({
      dot: current ? 'ok' : '', name: w.name, sub: w.folder || 'All of Project Hub', title: w.folder,
      right, onPick: current ? null : () => api.workspace.switch(w.id),
    });
  });
  const add = mk('button', 'sm-add');
  add.append(mk('span', 'sm-plus', '＋'), mk('span', '', 'Add a workspace…'));
  add.title = 'Pick a folder to open as a workspace';
  add.addEventListener('click', () => { spaceMenu.hidePopover(); menuDo(() => sidebar.pickWorkspace()); });
  const parts = [head, ...list, add];
  // Profiles (H5): only worth listing when there's another to switch to; switching restarts Houston.
  const profs = prof ? profileRows(prof.list, prof.active) : [];
  if (profs.length > 1) {
    const ph = mk('div', 'sm-head');
    ph.append(mk('span', '', 'Profiles'));
    parts.push(mk('div', 'sm-sep'), ph, ...profs.map((p) => menuRow({
      dot: p.active ? 'ok' : '', name: p.name,
      sub: [p.quarantine ? '🧪 quarantine' : '', p.active ? 'this window' : 'restarts Houston'].filter(Boolean).join(' · '),
      right: p.active ? mk('span', 'sm-pill', 'current') : null,
      onPick: p.active ? null : () => api.profile.switch(p.id),
    })));
  }
  parts.push(mk('div', 'sm-foot', 'Ctrl+K lists workspaces too'));
  spaceMenu.replaceChildren(...parts);
}

let profCache = /** @type {Awaited<ReturnType<typeof api.profile.info>> | null} */ (null);
spaceMenu.addEventListener('beforetoggle', (/** @type {any} */ e) => {
  if (e.newState !== 'open') return;
  renderSpaceMenu(profCache);
  api.profile.info().then((p) => { profCache = p; if (spaceMenu.matches(':popover-open')) renderSpaceMenu(p); }, () => {});
});
spaceMenu.addEventListener('toggle', (/** @type {any} */ e) => {
  if (e.newState === 'open') {
    api.tabs.setHidden(true);
    /** @type {HTMLElement | null} */ (spaceMenu.querySelector('button.sm-item:not(.current), .sm-add'))?.focus();
  } else if (activeTab !== null) api.tabs.setHidden(false);
});
// Up and Down move between the menu's buttons.
spaceMenu.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const btns = /** @type {HTMLElement[]} */ ([...spaceMenu.querySelectorAll('button')]);
  const i = btns.indexOf(/** @type {HTMLElement} */ (document.activeElement));
  btns[(i + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus();
});

// ---- shortcuts and the command palette -------------------------------------------

/** What the palette lists as actions: label, shortcut, and the action runAction takes. */
const ACTIONS = [
  ['New tab', 'Ctrl+T', 'new-tab'],
  ['Close tab', 'Ctrl+W', 'close-tab'],
  ['Reopen closed tab', 'Ctrl+Shift+T', 'reopen-tab'],
  ['Focus address bar', 'Alt+D', 'focus-address'],
  ['Reload page', 'F5', 'reload'],
  ['Find in page', 'Ctrl+F', 'find'],
  ['Save page as…', 'Ctrl+S', 'save-page'],
  ['Zoom in', 'Ctrl+=', 'zoom-in'],
  ['Zoom out', 'Ctrl+-', 'zoom-out'],
  ['Reset zoom', 'Ctrl+0', 'zoom-reset'],
  ['Page developer tools', 'F12', 'devtools'],
  ['New terminal', 'Ctrl+Shift+`', 'new-terminal'],
  ['Toggle terminal', 'Ctrl+`', 'toggle-terminal'],
  ['Toggle sidebar', 'Ctrl+B', 'toggle-sidebar'],
  ['Toggle chat', 'Ctrl+Shift+L', 'toggle-chat'],
  ['Settings: every control and its scope', 'Ctrl+,', 'settings'],
  ['Health: every check, and the diagnostics bundle', 'Help menu', 'health'],
  ['Add a workspace…', 'pick a folder', 'add-workspace'],
  ['Search everything', 'Ctrl+Shift+F', 'focus-search'],
  ['Open Cronsole', 'pinned tab', 'open-cronsole'],
  ['Connections', 'Hub, Cronsole, shells, chat, MCP', 'connections'],
  // From the sidebar's own tab buttons, so a new tab gets its action too.
  ...[...document.querySelectorAll('.side-tabs [data-panel]')].map((b) => [`Show ${b.getAttribute('aria-label')}`, 'sidebar', `panel-${/** @type {HTMLElement} */ (b).dataset.panel}`]),
];

const palette = createPalette({
  items: () => [
    // An empty box lists what's open first, then the actions.
    ...space.list.map((w) => ({
      kind: /** @type {const} */ ('workspace'),
      label: `Workspace: ${w.name}`,
      detail: `${w.folder || 'the whole Project Hub tree'}${w.id === space.active ? ' · current' : ''}`,
      run: () => api.workspace.switch(w.id).catch((/** @type {unknown} */ err) => toast(errText(err))),
    })),
    ...[...tabEls.keys()].map((id) => {
      const t = tabState.get(id) || {};
      return { kind: /** @type {const} */ ('tab'), label: t.title || t.url || 'New tab', detail: t.url || '', run: () => api.tabs.activate(id) };
    }),
    ...terminals.list().map((t) => ({
      kind: /** @type {const} */ ('terminal'),
      label: t.title,
      detail: t.cwd,
      run: () => { setTerminalOpen(true); terminals.activate(t.id); },
    })),
    ...ACTIONS.map(([label, keys, action]) => ({ kind: /** @type {const} */ ('action'), label, detail: keys, run: () => runAction(action) })),
  ],
  // Folders view as a listing; everything else does what a click in Files does.
  files: (q) => search(sidebar.fileIndex, q, 20).map(({ node, path }) => ({
    kind: /** @type {const} */ ('file'),
    label: node.name,
    detail: path,
    run: () => { const a = defaultAction(node); sidebar.fileAction(node, a === 'expand' ? 'view' : a); },
  })),
  onOpen: () => api.tabs.setHidden(true),
  // Home keeps the tab view hidden.
  onClose: () => { if (activeTab !== null) api.tabs.setHidden(false); },
});

// Settings is a tab in the strip while it's open: it covers the content area, a browser tab
// taking over hides it (onActivated, newTab), and its × or Esc closes it.
const settingsTab = document.createElement('div');
settingsTab.className = 'tab settings-tab';
settingsTab.setAttribute('role', 'tab');
settingsTab.innerHTML = '<span class="title">Settings</span><button class="close" aria-label="Close settings">×</button>';
settingsTab.prepend(/** @type {Node} */ (document.querySelector('#settings-open svg')?.cloneNode(true)));
settingsTab.addEventListener('click', (e) => {
  if (/** @type {HTMLElement} */ (e.target).closest('.close')) prefsPane.close();
  else prefsPane.open();
});
const prefsPane = createPrefs({
  api,
  openUrl,
  openHome: () => showHome(),
  onOpen: () => {
    api.tabs.setHidden(true);
    if (!settingsTab.isConnected) $('tab-list').append(settingsTab);
    for (const el of tabEls.values()) { el.classList.remove('active'); el.setAttribute('aria-selected', 'false'); }
    home.hide();
    homeTab.classList.remove('active');
    homeTab.setAttribute('aria-selected', 'false');
    settingsTab.classList.add('active');
    settingsTab.setAttribute('aria-selected', 'true');
    settingsTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (document.activeElement !== address) address.value = '';
  },
  // Back to the tab Settings covered; activating it marks it and shows its view. Or to Home.
  onClose: () => {
    settingsTab.remove();
    if (activeTab !== null) api.tabs.activate(activeTab);
    else showHome();
  },
  onSaved: (/** @type {any} */ p) => {
    if (p.tabLabels !== sideTabs.dataset.labels) { sideTabs.dataset.labels = p.tabLabels; sidebar.fitTabs(); }
    if (p.dotsFirst !== sidebar.dotsFirst) { sidebar.dotsFirst = p.dotsFirst; sidebar.renderFiles(); }
    if (p.quickLinksShown) home.setLinks(p.quickLinksShown);
    if (p.homeSections) home.setSections(p.homeSections);
    if (p.termFontSize) terminals.setPrefs(p);
  },
  resetLayout: () => {
    Object.assign(layout, { sidebarWidth: 300, terminalHeight: 280, chatWidth: 380 });
    document.documentElement.style.setProperty('--sidebar-w', `${layout.sidebarWidth}px`);
    document.documentElement.style.setProperty('--term-h', `${layout.terminalHeight}px`);
    document.documentElement.style.setProperty('--chat-w', `${layout.chatWidth}px`);
    api.saveLayout({ sidebarWidth: layout.sidebarWidth, terminalHeight: layout.terminalHeight, chatWidth: layout.chatWidth });
  },
});


const home = createHome({
  api,
  host: $('home'),
  openUrl,
  openRecent: (r) => sidebar.openRecent(r),
  focusTerminal: (id) => { setTerminalOpen(true); terminals.activate(id); },
  openSettings: (section) => prefsPane.open(section),
  openPalette: () => palette.open(),
  showPanel: (name) => runAction(`panel-${name}`),
  // The approval bar sits over the terminal: open it, and Deny takes focus there as always.
  reviewApprovals: () => { if (mainEl.classList.contains('no-terminal')) setTerminalOpen(true); $('approval-deny').focus(); },
  toast,
  addWorkspace: () => sidebar.pickWorkspace(),
  workspaces: () => space,
  sections: layout.homeSections,
  links: info.quickLinks,
});

const connections = createConnections({
  api,
  onOpen: () => api.tabs.setHidden(true),
  onClose: () => { if (activeTab !== null) api.tabs.setHidden(false); },
  // Hub answering again: the status dot and, if it was down, the Files tree catch up.
  onChecked: (rows) => {
    const h = rows.find((r) => r.id === 'hub');
    if (!h) return;
    if (h.state === 'ok' && sidebar.el.status.classList.contains('bad')) sidebar.loadFiles();
    sidebar.checkHub();
  },
});
sidebar.el.status.addEventListener('click', () => connections.open());
sidebar.el.status.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); connections.open(); } });

/** @param {unknown} err */
function errText(err) {
  return err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err);
}

/** A menu shortcut or a palette action. @param {string} action */
function runAction(action) {
  if (action === 'palette') palette.open();
  if (action === 'connections') connections.open();
  if (action === 'settings') prefsPane.open();
  if (action === 'health') openUrl(HEALTH_URL);
  if (action === 'open-cronsole') openCronsole();
  if (action.startsWith('panel-')) {
    appEl.classList.remove('no-sidebar');
    requestAnimationFrame(reportBounds);
    sidebar.show(action.slice(6));
  }
  if (action === 'new-tab') showHome(true);
  if (action === 'close-tab') {
    if (activeTab !== null) api.tabs.close(activeTab);
    else if (home.showing()) closeHome();
  }
  if (action === 'focus-address') address.focus();
  if (action === 'toggle-terminal') {
    const open = mainEl.classList.contains('no-terminal');
    setTerminalOpen(open);
    if (open && !terminals.size) openTerminal();
    else if (open) terminals.focus();
  }
  if (action === 'new-terminal') openTerminal();
  if (action === 'focus-search') {
    appEl.classList.remove('no-sidebar');
    sidebar.focusSearch();
  }
  if (action === 'toggle-sidebar') {
    appEl.classList.toggle('no-sidebar');
    requestAnimationFrame(reportBounds);
  }
  if (action === 'toggle-chat') setChatOpen(appEl.classList.contains('no-chat'));
  if (action === 'reload') api.tabs.command('reload');
  if (action === 'save-page') api.tabs.command('save-page');
  if (action === 'find') openFind();
  if (action === 'devtools') api.tabs.command('devtools');
  if (action === 'reopen-tab') api.tabs.command('reopen');
  if (action === 'back' || action === 'forward') api.tabs.command(action);
  if (action === 'add-workspace') sidebar.pickWorkspace();
  if (action.startsWith('zoom-')) api.tabs.command(action);
  if (action === 'next-tab' || action === 'prev-tab') {
    const id = cycleTab(tabOrder(), activeTab, action === 'next-tab' ? 1 : -1);
    if (id !== null) api.tabs.activate(id);
  }
  if (action.startsWith('tab-')) {
    const id = pickTab(tabOrder(), action === 'tab-last' ? 9 : Number(action.slice(4)));
    if (id !== null) api.tabs.activate(id);
  }
}
api.onShortcut(runAction);

// ---- start -------------------------------------------------------------------

reportBounds();
// No tabs brought back (none saved, or Settings says start with Home): Home.
api.tabs.restore().then((/** @type {number} */ n) => { if (!n && !tabEls.size) showHome(); });
showSpace(space);
api.hub.favorites().then((f) => { favorites = f.roots || []; syncStar(); }).catch(() => {});
sidebar.load();
startChat(api);
