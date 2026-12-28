// Shell UI entry point: wires the sidebar, the browser tab strip and address bar, and
// the terminal panel, and keeps the main process told where the browser pane sits.

import { Sidebar, rememberFavicon, say, toast } from './sidebar.js';
import { startChat } from './chat.js';
import { TerminalPanel } from './terminal.js';
import { rovingTablist } from './tablist.js';
import { createPalette } from './palette.js';
import { createConnections } from './connections.js';
import { defaultAction, flattenBookmarks, isContainer, search } from './shared/tree.js';
import { stepSelection, suggestAddresses } from './shared/suggest.js';
import { docUrl, isDocUrl } from './shared/docs.js';
import { cycleTab, moveTab, pickTab, placeTab, tabMenu } from './shared/session.js';
import { isCronsoleUrl } from './shared/cronsole.js';
import { findUrl, places } from './shared/bookmarks.js';
import { createBookmarkManager, createMarks, errText as markError } from './bookmarks.js';
import { ANNOUNCE_AT, CONTROL_SESSION, argsTag, askNote, describeAsk, secondsLeft, sessionLabel } from './shared/approvals.js';
import { stopAllText } from './shared/stopall.js';
import { createPrefs } from './prefs.js';
import { createHome } from './home.js';
import { HEALTH_URL } from './shared/health.js';
import { PROJECTS_URL } from './shared/projects.js';
import { DOCS_URL, DOC_TOPICS, docsUrl, panelTopic } from './shared/helpdocs.js';
import { QUARANTINE_NOTE, profileRows } from './shared/profiles.js';
import { layoutPreset, splitterKey } from './shared/splitter.js';

/** @type {any} */
const api = /** @type {any} */ (window).acc;
/** In a paired device's browser (src/remote/, ADR-007) rather than the window on the PC. */
const REMOTE = document.documentElement.classList.contains('remote');
const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));

// The boot calls together, not one after another (HOU-PERF-001).
const [info, cron, firstSpace] = await Promise.all([api.info(), api.cronsole.info(), api.workspace.info()]);
/** @typedef {{ active: string, list: { id: string, name: string, folder: string, hubId: string }[], folder: string, terminals: string[], live: boolean }} SpaceInfo */
/** @type {SpaceInfo} */
let space = firstSpace;
// The active profile's name, on the 🧭 button when it isn't the default (H5). Read once: switching restarts the app.
// It asks the Core, which may be slow or hung, so the window doesn't wait for it: the name joins the button when it comes (HOU-PERF-001).
let profileName = '';
api.profile.info().then((/** @type {any} */ p) => { profileName = p.active === 'default' ? '' : p.name; spaceLabel(space); }, () => {});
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
/** Houston's bookmarks: one copy, shared by the sidebar, the ☆ and the manager page. */
const marks = createMarks(api, toast);
marks.on(() => syncStar());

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

/**
 * A splitter: dragged, or focused and moved with its arrow keys, Home and End (HOU-UX-009), always
 * inside its limits, and saved. Its aria-value* say the size in pixels.
 * @param {HTMLElement} handle
 * @param {{ key: 'sidebarWidth' | 'terminalHeight' | 'chatWidth', css: string, min: () => number, max: () => number, fromPointer: (e: PointerEvent) => number, grow: 'ArrowRight' | 'ArrowLeft' | 'ArrowUp' }} s
 */
function splitter(handle, s) {
  const show = () => {
    handle.setAttribute('aria-valuemin', String(s.min()));
    handle.setAttribute('aria-valuemax', String(Math.max(s.min(), s.max())));
    handle.setAttribute('aria-valuenow', String(layout[s.key]));
  };
  const put = (/** @type {number} */ v) => {
    layout[s.key] = Math.max(s.min(), Math.min(s.max(), v));
    document.documentElement.style.setProperty(s.css, `${layout[s.key]}px`);
    show();
  };
  const save = () => api.saveLayout({ [s.key]: layout[s.key] });
  dragSplitter(handle, (e) => put(s.fromPointer(e)), save);
  handle.addEventListener('keydown', (e) => {
    const v = splitterKey(e.key, e.shiftKey, { value: layout[s.key], min: s.min(), max: Math.max(s.min(), s.max()), grow: s.grow });
    if (v === null) return;
    e.preventDefault();
    put(v);
    reportBounds();
    terminals.fitActive();
    save();
  });
  handle.addEventListener('focus', show);
  show();
}

splitter($('side-split'), { key: 'sidebarWidth', css: '--sidebar-w', min: () => 200, max: () => 600, fromPointer: (e) => e.clientX, grow: 'ArrowRight' });
splitter($('term-split'), { key: 'terminalHeight', css: '--term-h', min: () => 120, max: () => window.innerHeight - 200, fromPointer: (e) => window.innerHeight - e.clientY, grow: 'ArrowUp' });
// The chat pane on the right; its width leaves the browser at least 320 px.
splitter($('chat-split'), {
  key: 'chatWidth', css: '--chat-w', min: () => 260, grow: 'ArrowLeft', fromPointer: (e) => window.innerWidth - e.clientX,
  max: () => Math.min(800, window.innerWidth - (appEl.classList.contains('no-sidebar') ? 0 : layout.sidebarWidth) - 320),
});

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

const terminals = new TerminalPanel({ host: $('term-host'), tabs: $('term-tabs'), api, openLink: (url) => openUrl(url), prefs: layout, windowsPty: info.windowsPty });
// What Windows says about motion and screen readers, now and when it changes (HOU-UX-015).
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
terminals.setEnv({ reducedMotion: lessMotion.matches, screenReader: info.screenReader === true });
lessMotion.addEventListener('change', () => terminals.setEnv({ reducedMotion: lessMotion.matches }));
api.onScreenReader((/** @type {unknown} */ on) => terminals.setEnv({ screenReader: on === true }));
// The sidebar, browser and terminal strips: one Tab stop each, arrows inside (HOU-UX-004).
for (const list of [/** @type {HTMLElement} */ (document.querySelector('.side-tabs')), $('tabstrip'), $('term-tabs')]) rovingTablist(list);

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
    toast(`Couldn't start a terminal: ${err instanceof Error ? err.message : err}`, null, { error: true });
    return null;
  }
}

$('term-new').addEventListener('click', () => openTerminal());
$('term-shells').addEventListener('click', async () => {
  // Asked now, not at boot: the WSL distributions may still have been loading then (HOU-PERF-001).
  const picked = await api.menu((await api.shells()).map((/** @type {{ id: string, label: string }} */ s) => ({ id: s.id, label: s.label })));
  if (picked) openTerminal(undefined, picked);
});

// ---- terminal_run, cron_run, tab_click and tab_fill confirmations ------------
// One bar at a time over the terminal; the rest wait their turn. Main holds the
// command and folder; Run answers true, and main opens the run's own terminal, which
// arrives here through term:opened.

/** @type {{ id: number, command?: string, cwd?: string, task?: string, action?: string, page?: string, open?: string, client?: string }[]} */
const asks = [];
/** What had focus before a bar took it, given back once neither bar is waiting (HOU-UX-002). @type {Element | null} */
let focusBeforeAsk = null;

/** Called when a bar empties: give focus back once both bars are hidden. */
function returnFocus() {
  if (!$('confirm-bar').hidden || !$('approval-bar').hidden) return;
  if (focusBeforeAsk instanceof HTMLElement && focusBeforeAsk.isConnected) focusBeforeAsk.focus();
  focusBeforeAsk = null;
}

function showAsk() {
  const ask = asks[0];
  $('confirm-bar').hidden = !ask;
  if (!ask) { returnFocus(); return; }
  focusBeforeAsk ??= document.activeElement;
  // The name is the client's own (MCP clientInfo), so it says who asked, not who it is: no name
  // gets a friendlier label, since any client holding the token could give it (the chat is houston-chat).
  $('confirm-who').textContent = ask.client ? `"${ask.client}" (its own name for itself)` : 'An MCP client that gave no name';
  if (mainEl.classList.contains('no-terminal')) setTerminalOpen(true);
  // A command names the terminal it goes to; a Cronsole task (cron_run) names Cronsole; a
  // click or typing (tab_click, tab_fill) names the attached tab's host.
  $('confirm-cmd').textContent = ask.task ?? ask.open ?? ask.read ?? ask.action ?? ask.command ?? '';
  $('confirm-where').textContent = ask.task !== undefined ? 'Cronsole'
    : ask.open !== undefined ? `a new browser tab on ${ask.page}, without your cookies or sign-ins (Run allows this exact address until Houston restarts)`
    : ask.read !== undefined ? `read the text of your tab on ${ask.page}, which may be signed in (Run allows this page until it changes)`
    : ask.page !== undefined ? `the tab attached for agents, at ${ask.page}`
      : `its own PowerShell terminal in ${ask.cwd ?? 'your home folder'}, which ends with the command. It runs as you, with no container`;
  // Deny takes focus, so an Enter meant for the terminal can't run the command; unless the
  // approval bar already holds it, so the later bar doesn't pull focus from the first.
  if (!$('approval-bar').contains(document.activeElement)) $('confirm-deny').focus();
}

/** @param {boolean} run */
async function answerAsk(run) {
  const ask = asks.shift();
  if (!ask) return;
  $('confirm-bar').hidden = true;
  try {
    await api.mcp.answer(ask.id, run ? true : null);
  } catch (err) {
    // Not answered (a cancelled or failed passkey check in the remote window): the ask stays up.
    asks.unshift(ask);
    toast(`Couldn't answer: ${err instanceof Error ? err.message : err}`, null, { error: true });
  }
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
  if (!card) { shownApproval = ''; returnFocus(); return; }
  if (mainEl.classList.contains('no-terminal')) setTerminalOpen(true);
  // A broad-access identity is marked wherever it appears (H5): nothing contains it.
  const control = card.session_id === CONTROL_SESSION;
  $('approval-who').textContent = control ? 'A program running as you' : card.containment === 'unconfined' ? `${card.identity} ⚠ broad access, unconfined` : card.identity;
  $('approval-what').textContent = describeAsk(card);
  $('approval-args').textContent = argsTag(card.resource);
  $('approval-where').textContent = `${control ? 'through' : 'in'} ${card.workspace}${approvalCards.length > 1 ? ` · 1 of ${approvalCards.length}` : ''}`;
  $('approval-session').textContent = sessionLabel(card);
  $('approval-session').hidden = control;
  $('approval-note').textContent = askNote(card);
  tickApproval();
  // Deny takes focus, so an Enter meant for a terminal can't allow anything; unless the
  // confirm bar already holds it, so the later bar doesn't pull focus from the first.
  if (shownApproval !== card.id) {
    shownApproval = card.id;
    focusBeforeAsk ??= document.activeElement;
    if (!$('confirm-bar').contains(document.activeElement)) $('approval-deny').focus();
  }
}

function tickApproval() {
  const card = approvalCards[0];
  if (!card) return;
  const left = secondsLeft(card.expiresAt, Date.now());
  $('approval-left').textContent = `denies in ${left} s`;
  // Said aloud twice, not every second (HOU-UX-002).
  if (ANNOUNCE_AT.includes(left)) $('approval-live').textContent = `Denies in ${left} seconds`;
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
    // Not answered (a cancelled passkey check in the remote window, say): the card stays up.
    if (!approvalCards.some((c) => c.id === card.id)) approvalCards = [card, ...approvalCards];
    showApproval();
    toast(`Couldn't answer: ${err instanceof Error ? err.message : err}`, null, { error: true });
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
$('stop-all').addEventListener('click', () => { api.agents.stopAll().catch((/** @type {unknown} */ err) => toast(errText(err), null, { error: true })); });
api.agents.onStopped((/** @type {import('./shared/stopall.js').StopAllResult} */ r) => {
  const text = stopAllText(r);
  toast(text, null, { sticky: true });
  // The result stays on the Agents tab until dismissed, so a missed toast isn't a missed stop (HOU-UX-011).
  $('agents-stopped-text').textContent = text;
  $('agents-stopped').hidden = false;
});
$('agents-stopped-close').addEventListener('click', () => { $('agents-stopped').hidden = true; });

// The remote window (ADR-007): beside Stop All, where nothing hides it, which devices have it unlocked.
const remoteBadge = $('remote-badge');
/** @param {{ devices?: { name: string, unlocked: boolean }[] } | undefined} r */
const showRemote = (r) => {
  const names = (r?.devices ?? []).filter((d) => d.unlocked).map((d) => d.name);
  remoteBadge.hidden = names.length === 0;
  remoteBadge.textContent = `📱 Remote: ${names.join(', ')}`;
};
remoteBadge.addEventListener('click', () => prefsPane.open('remote'));
api.remote.onChanged(showRemote);
api.remote.info().then(showRemote, () => {});

// A run's terminal, opened by main on Run: shown and brought forward.
api.term.onOpened((/** @type {any} */ t) => {
  setTerminalOpen(true);
  terminals.activate(terminals.attach(t));
});

$('confirm-run').addEventListener('click', () => answerAsk(true));
$('confirm-deny').addEventListener('click', () => answerAsk(false));
api.mcp.onConfirm((/** @type {{ id: number, command?: string, task?: string, open?: string }} */ ask) => {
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
/** @type {Map<number, { url: string, title: string, loading: boolean, canGoBack: boolean, canGoForward: boolean, pinned?: boolean, muted?: boolean }>} */
const tabState = new Map();
/** @type {number | null} */
let activeTab = null;
/** The tab being dragged along the strip. @type {number | null} */
let draggedTab = null;

/** Pinned by the user, or by the app (Cronsole's UI). @param {number} id */
const isPinned = (id) => Boolean(tabEls.get(id)?.classList.contains('pinned'));

/**
 * Show the strip in `order`, which differs from now by where tab `id` sits, and tell main, so
 * list_tabs and the saved tabs follow it.
 * @param {number[]} order @param {number} id
 */
function setTabOrder(order, id) {
  const el = tabEls.get(id);
  if (!el || order.join() === tabOrder().join()) return;
  const list = /** @type {any} */ ($('tab-list'));
  // Before the tab that now follows it, or right after the one before: Settings' tab keeps its own place in the strip.
  const i = order.indexOf(id);
  const ref = tabEls.get(order[i + 1]) ?? tabEls.get(order[i - 1])?.nextElementSibling ?? null;
  // moveBefore keeps the tab's focus and a drag going; insertBefore where a browser lacks it (the demo).
  (list.moveBefore ?? list.insertBefore).call(list, el, ref);
  api.tabs.order(order);
}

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
  el.draggable = true;
  el.innerHTML = '<img alt="" hidden draggable="false"><span class="title">New tab</span><button class="close" aria-label="Close tab">×</button>';
  el.addEventListener('click', (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest('.close')) api.tabs.close(t.id);
    else api.tabs.activate(t.id);
  });
  el.addEventListener('auxclick', (e) => { if (e.button === 1 && !el.classList.contains('pinned')) api.tabs.close(t.id); });
  el.addEventListener('contextmenu', async (e) => {
    e.preventDefault();
    const url = tabState.get(t.id)?.url || '';
    const s = tabState.get(t.id);
    const menu = tabMenu(tabOrder(), t.id, isPinned, Boolean(url), { muted: Boolean(s?.muted), fixed: isCronsoleUrl(url, cron.ui) });
    const picked = await api.menu(menu.items);
    if (picked === 'pin') api.tabs.pin(t.id, !s?.pinned);
    if (picked === 'mute') api.tabs.mute(t.id, !s?.muted);
    if (picked === 'left' && menu.moves.left) setTabOrder(menu.moves.left, t.id);
    if (picked === 'right-move' && menu.moves.right) setTabOrder(menu.moves.right, t.id);
    if (picked === 'reload') { await api.tabs.activate(t.id); api.tabs.command('reload'); }
    if (picked === 'duplicate') openUrl(url);
    if (picked === 'copy') navigator.clipboard.writeText(url).then(() => toast(`Copied ${url}`), () => toast("Couldn't copy to the clipboard"));
    if (picked === 'close') api.tabs.close(t.id);
    for (const id of picked === 'others' ? menu.others : picked === 'right' ? menu.right : []) api.tabs.close(id);
  });
  // Drag along the strip: the tab moves as it passes the middle of another, within the pinned ones or the rest.
  el.addEventListener('dragstart', (e) => {
    draggedTab = t.id;
    el.classList.add('dragging');
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', tabState.get(t.id)?.url || ''); }
  });
  el.addEventListener('dragover', (e) => {
    if (draggedTab === null || isPinned(draggedTab) !== isPinned(t.id)) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    setTabOrder(moveTab(tabOrder(), draggedTab, t.id, e.clientX > r.left + r.width / 2, isPinned), draggedTab);
  });
  el.addEventListener('drop', (e) => { if (draggedTab !== null) e.preventDefault(); });
  el.addEventListener('dragend', () => { draggedTab = null; el.classList.remove('dragging'); });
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
  const s = { ...(tabState.get(t.id) || {}), ...t };
  tabState.set(t.id, s);
  const title = t.title || t.url || 'New tab';
  /** @type {HTMLElement} */ (el.querySelector('.title')).textContent = title;
  el.title = `${title}\n${t.url}${t.agent ? '\nAttached for agents: they can ask to click and type here' : ''}${t.cookieless ? '\nOpened by an agent: none of your cookies or sign-ins, no extensions' : ''}${s.muted ? '\nMuted' : ''}`;
  el.classList.toggle('loading', Boolean(t.loading));
  el.classList.toggle('agent', Boolean(t.agent));
  if (t.cookieless !== undefined) el.classList.toggle('cookieless', Boolean(t.cookieless));
  el.classList.toggle('muted', Boolean(s.muted));
  // Pinned tabs come first in the strip, with no close button: the ones the user pinned, and a tab showing Cronsole's UI.
  const pinned = Boolean(s.pinned) || (Boolean(t.url) && isCronsoleUrl(t.url, cron.ui));
  const was = el.classList.contains('pinned');
  el.classList.toggle('pinned', pinned);
  if (pinned !== was) setTabOrder(placeTab(tabOrder(), t.id, isPinned), t.id);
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
  hidePanes();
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

/** Browser tab ids in the order the strip shows them (pinned tabs first); Settings' own tab isn't one. */
const tabOrder = () => [...$('tab-list').querySelectorAll('.tab[data-id]')].map((el) => Number(/** @type {HTMLElement} */ (el).dataset.id));

function syncNavbar() {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  if (document.activeElement !== address) address.value = s?.url && s.url !== 'about:blank' ? s.url : '';
  /** @type {HTMLButtonElement} */ (document.querySelector('[data-cmd="back"]')).disabled = !s?.canGoBack;
  /** @type {HTMLButtonElement} */ (document.querySelector('[data-cmd="forward"]')).disabled = !s?.canGoForward;
  syncStar();
}

/** The address-bar ☆: only a web page can be bookmarked, and it shows filled when it is. Not while Settings or the bookmark manager covers the page. */
function syncStar() {
  const covered = !$('prefs').hidden || !$('bmgr').hidden;
  const s = activeTab !== null && !covered ? tabState.get(activeTab) : null;
  const url = s?.url;
  const starrable = Boolean(url) && /^https?:/i.test(url);
  star.hidden = !starrable;
  if (!starrable) return;
  const store = marks.get();
  const on = Boolean(store && findUrl(store, url).length);
  star.textContent = on ? '★' : '☆';
  star.classList.toggle('starred', on);
  star.setAttribute('aria-pressed', String(on));
  star.title = on ? 'Edit this bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)';
}

// ☆ bookmarks the page at once, where the last one went, and opens a small form to rename it,
// pick another folder or remove it, as Chrome does; ★ opens the same form for the bookmark.
const starMenu = $('star-menu');
/** The bookmark the form is about. @type {{ id: string, name: string, collection: string, folder: string } | null} */
let starHit = null;

/** @param {{ collection: string, folder: string }} [place] where a new bookmark goes; where the last one went otherwise */
async function bookmarkPage(place) {
  const s = activeTab !== null ? tabState.get(activeTab) : null;
  const url = s?.url;
  if (!url || !/^https?:/i.test(url)) { if (place) toast('Open a web page in a tab first, then bookmark it'); return; }
  const store = marks.get() ?? (await marks.load());
  let hit = findUrl(store, url)[0];
  const added = !hit;
  if (!hit) {
    const at = place ?? store.last;
    const out = await marks.do({ op: 'add', collection: at.collection, folder: at.folder, name: s?.title || url, url });
    hit = out ? findUrl(out.store, url).find((h) => h.id === out.id) : undefined;
    if (!hit) return;
  }
  starHit = hit;
  renderStarMenu(added);
  starMenu.showPopover();
}

/** @param {boolean} added */
function renderStarMenu(added) {
  const hit = /** @type {NonNullable<typeof starHit>} */ (starHit);
  const store = /** @type {NonNullable<ReturnType<typeof marks.get>>} */ (marks.get());
  const form = document.createElement('form');
  form.className = 'star-form';
  const head = mk('div', 'star-head', added ? 'Bookmark added' : 'Edit bookmark');
  const name = /** @type {HTMLInputElement} */ (mk('input', 'star-name', ''));
  name.value = hit.name;
  name.setAttribute('aria-label', 'Name');
  const where = document.createElement('select');
  where.setAttribute('aria-label', 'Folder');
  for (const p of places(store)) {
    const label = p.depth === 0 ? p.label : `${'\u00a0\u00a0'.repeat(p.depth)}📁 ${p.label}`;
    where.append(new Option(label, `${p.collection}/${p.folder}`, false, p.collection === hit.collection && p.folder === hit.folder));
  }
  const nameRow = mk('label', 'star-row', 'Name');
  nameRow.append(name);
  const whereRow = mk('label', 'star-row', 'Folder');
  whereRow.append(where);
  const remove = /** @type {HTMLButtonElement} */ (mk('button', '', 'Remove'));
  remove.type = 'button';
  remove.addEventListener('click', async () => {
    starMenu.hidePopover();
    const url = activeTab !== null ? tabState.get(activeTab)?.url : '';
    const all = findUrl(store, url || '');
    // Each copy of the page, with where it was, so Undo puts them back.
    const items = all.map((h) => {
      const at = places(store).find((p) => p.collection === h.collection && p.folder === h.folder);
      return at ? { id: h.id, collection: h.collection, folder: h.folder, next: nextId(store, h.id), node: { id: h.id, name: h.name, url: /** @type {string} */ (url) } } : null;
    }).filter((x) => x !== null);
    marks.remove(/** @type {any} */ (items));
  });
  const more = /** @type {HTMLButtonElement} */ (mk('button', '', 'More…'));
  more.type = 'button';
  more.title = 'Open the bookmark manager at this folder';
  more.addEventListener('click', async () => { await save(); starMenu.hidePopover(); bookmarkManager.open({ collection: hit.collection, folder: hit.folder }); });
  const done = /** @type {HTMLButtonElement} */ (mk('button', 'primary', 'Done'));
  done.type = 'submit';
  const save = async () => {
    const [collection, folder] = where.value.split('/');
    if (name.value.trim() && name.value.trim() !== hit.name) await marks.do({ op: 'rename', id: hit.id, name: name.value });
    if (collection !== hit.collection || folder !== hit.folder) await marks.do({ op: 'move', ids: [hit.id], collection, folder });
  };
  form.addEventListener('submit', async (e) => { e.preventDefault(); await save(); starMenu.hidePopover(); });
  const buttons = mk('div', 'star-buttons', '');
  buttons.append(remove, more, done);
  form.append(head, nameRow, whereRow, buttons);
  starMenu.replaceChildren(form);
}

/** The id after this one in its list, '' when it's last; for Undo. @param {any} store @param {string} id */
function nextId(store, id) {
  /** @param {any[]} list @returns {string | null} */
  const walk = (list) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i + 1]?.id ?? '';
      if (list[i].children) { const r = walk(list[i].children); if (r !== null) return r; }
    }
    return null;
  };
  for (const c of store.collections) { const r = walk(c.items); if (r !== null) return r; }
  return '';
}

star.addEventListener('click', () => { bookmarkPage().catch((err) => toast(markError(err), null, { error: true })); });
/**
 * A menu or form of the shell's covers the page, or stops covering it: the page is a view
 * drawn above the window, so it's hidden meanwhile, unless a pane still covers it after.
 * @param {boolean} on
 */
function coverPage(on) {
  if (on) api.tabs.setHidden(true);
  else if (activeTab !== null && !bookmarkManager.showing() && !prefsPane.showing()) api.tabs.setHidden(false);
}

starMenu.addEventListener('toggle', (/** @type {any} */ e) => {
  if (e.newState === 'open') {
    coverPage(true);
    const name = /** @type {HTMLInputElement | null} */ (starMenu.querySelector('.star-name'));
    name?.focus();
    name?.select();
  } else coverPage(false);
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
  hidePanes();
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
  if (e.key === 'Enter') { e.preventDefault(); if (e.isComposing || e.keyCode === 229) return; runFind(!e.shiftKey, false); }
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

// Downloads and saved pages (main/downloads.js): a note when one starts, replaced by how it ended.
/** @type {Map<string, HTMLElement>} */
const downloading = new Map();
api.downloads.onEvent((/** @type {{ state: string, name: string, file?: string, error?: string }} */ d) => {
  downloading.get(d.name)?.remove();
  downloading.delete(d.name);
  if (d.state === 'started') downloading.set(d.name, toast(`Downloading ${d.name}…`));
  else if (d.state === 'completed' && d.file) {
    const file = d.file;
    toast(`Downloaded ${d.name}`, { label: 'Show in folder', run: () => api.downloads.show(file).catch((/** @type {unknown} */ err) => toast(errText(err))) });
  } else toast(`${d.name}: ${d.state === 'cancelled' ? 'download cancelled' : `download failed${d.error ? ` (${d.error})` : ''}`}`);
});

// ---- sidebar -----------------------------------------------------------------

const sidebar = new Sidebar({
  api, layout, openUrl, marks, openManager: (place) => bookmarkManager.open(place),
  bookmarkPage: (place) => { bookmarkPage(place).catch((err) => toast(markError(err), null, { error: true })); }, coverPage, openTerminal: (cwd) => openTerminal(cwd), viewDoc, openCronsole, openSettings: (section) => prefsPane.open(section), openHome: () => showHome(),
  // An agent session's tab: main opened it (term:opened) or it was already open.
  focusTerminal: (id) => { setTerminalOpen(true); terminals.activate(id); },
});
sidebar.setSchedule(Boolean(cron.configured));

// ---- address-bar suggestions -------------------------------------------------
// Pages from Recent, Houston's bookmarks and the browser bookmarks the sidebar shows that match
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
  const mine = marks.get()?.collections.flatMap((c) => flattenBookmarks(/** @type {any} */ (c.items))) ?? [];
  const bookmarks = [...mine, ...(sidebar.collection() ? [] : sidebar.bookmarkIndex)];
  suggestions = suggestAddresses({ recent: sidebar.recent, bookmarks }, address.value);
  suggestSel = -1;
  if (!suggestions.length) { closeSuggest(); return; }
  suggestBox.replaceChildren();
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
/** The 🧭 button's text and title for a workspace. @param {SpaceInfo} w */
function spaceLabel(w) {
  const cur = w.list.find((x) => x.id === w.active);
  spaceBtn.textContent = `🧭 ${profileName ? `${profileName} · ` : ''}${cur && w.active !== 'default' ? cur.name : 'Houston'}`;
  spaceBtn.title = `Workspace: ${cur?.name || 'Default'}${w.folder ? ` (${w.folder})` : ''}. Click to switch, add or remove a workspace.`;
  return cur;
}

async function showSpace(w) {
  space = w;
  const cur = spaceLabel(w);
  sidebar.setRoot(cur?.hubId || '', cur?.folder || '');
  terminals.showWorkspace(w.active);
  home.workspaceChanged();
  // The remote window attaches the PC's terminals instead of starting new ones there (ADR-007).
  if (w.live || !layout.terminalOpen || REMOTE) return;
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
      x.title = `Remove ${w.name} from Houston: its terminals close, the folder stays`;
      x.addEventListener('click', () => {
        if (!x.classList.contains('armed')) { x.classList.add('armed'); x.textContent = 'Remove'; return; }
        spaceMenu.hidePopover();
        menuDo(async () => {
          await api.workspace.remove(w.id);
          // Hidden terminals of a workspace that's gone could never show again.
          terminals.closeWorkspace(w.id);
        });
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
  // Profiles (H5): switching restarts Houston. Listed once there's another; New profile always (HOU-UX-001).
  const profs = prof ? profileRows(prof.list, prof.active) : [];
  if (prof) {
    const ph = mk('div', 'sm-head');
    ph.append(mk('span', '', 'Profiles'));
    const addProfile = mk('button', 'sm-add');
    addProfile.append(mk('span', 'sm-plus', '＋'), mk('span', '', 'New profile…'));
    addProfile.title = 'Make a profile: its own agents, grants, servers, secrets and sign-ins';
    addProfile.addEventListener('click', () => { spaceMenu.hidePopover(); newProfile(); });
    parts.push(mk('div', 'sm-sep'), ph, ...(profs.length > 1 ? profs.map((p) => menuRow({
      dot: p.active ? 'ok' : '', name: p.name,
      sub: [p.quarantine ? `🧪 ${QUARANTINE_NOTE}` : '', p.active ? 'this window' : 'restarts Houston'].filter(Boolean).join(' · '),
      right: p.active ? mk('span', 'sm-pill', 'current') : null,
      onPick: p.active ? null : () => api.profile.switch(p.id),
    })) : []), addProfile);
  }
  parts.push(mk('div', 'sm-foot', 'Ctrl+K lists workspaces too'));
  spaceMenu.replaceChildren(...parts);
}

let profCache = /** @type {Awaited<ReturnType<typeof api.profile.info>> | null} */ (null);

/**
 * The New profile dialog (HOU-UX-001): a name, and quarantine or not. The Core makes the id from the
 * name; Create and switch restarts Houston in it, asking first if terminals would close.
 */
function newProfile() {
  const dlg = /** @type {HTMLDialogElement} */ ($('new-profile'));
  const name = /** @type {HTMLInputElement} */ ($('new-profile-name'));
  const quarantine = /** @type {HTMLInputElement} */ ($('new-profile-quarantine'));
  const about = $('new-profile-about');
  const problem = $('new-profile-problem');
  const buttons = [$('new-profile-create'), $('new-profile-switch')].map((b) => /** @type {HTMLButtonElement} */ (b));
  const explain = () => {
    about.textContent = quarantine.checked ? `${QUARANTINE_NOTE}. Its work folder is made for it.`
      : 'Its own agents, grants, MCP servers, secrets, skills and browser sign-ins, apart from every other profile.';
  };
  name.value = '';
  quarantine.checked = false;
  problem.textContent = '';
  explain();
  quarantine.onchange = explain;
  name.oninput = () => { problem.textContent = ''; };
  /** @param {boolean} go switch to it too */
  const make = async (go) => {
    buttons.forEach((b) => { b.disabled = true; });
    try {
      const made = await api.profile.create({ name: name.value, quarantine: quarantine.checked });
      profCache = null;
      dlg.close();
      say(`Made the profile ${made.displayName}.`);
      if (go) await api.profile.switch(made.id);
      else toast(`Made the profile ${made.displayName}. Switch to it from the 🧭 menu.`);
    } catch (err) {
      problem.textContent = errText(err);
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  };
  $('new-profile-create').onclick = () => { if (name.reportValidity()) make(false); };
  $('new-profile-form').onsubmit = (/** @type {SubmitEvent} */ e) => { e.preventDefault(); make(true); };
  $('new-profile-close').onclick = $('new-profile-cancel').onclick = () => dlg.close();
  dlg.showModal();
  name.focus();
}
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

// ---- links to the docs -----------------------------------------------------------

// The sidebar footer's Docs opens the section for the panel showing; a [data-docs] button opens
// its own topic. Both open a tab here, closing the dialog they sit in first.
function shownPanel() {
  if (!$('panel-search').hidden) return 'search';
  return /** @type {HTMLElement | null} */ (document.querySelector('.side-tabs [aria-selected="true"]'))?.dataset.panel;
}
/** A docs-site page, in the tab already on the docs site if there is one, as file previews share one. @param {string} url */
async function openDocs(url) {
  const docsTab = [...tabState].find(([, t]) => t.url?.startsWith(DOCS_URL))?.[0];
  if (docsTab === undefined) return openUrl(url);
  await api.tabs.activate(docsTab);
  await api.tabs.navigate(url);
}
const docsOpen = $('docs-open');
const docsTitle = () => {
  const t = panelTopic(shownPanel());
  docsOpen.title = t === 'docs' ? 'Open the docs (F1)' : `Docs: ${DOC_TOPICS[t][1]} (F1 opens the docs)`;
};
docsOpen.addEventListener('pointerenter', docsTitle);
docsOpen.addEventListener('focus', docsTitle);
docsOpen.addEventListener('click', () => openDocs(docsUrl(panelTopic(shownPanel()))));
document.addEventListener('click', (e) => {
  const b = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest?.('[data-docs]'));
  if (!b?.dataset.docs) return;
  b.closest('dialog')?.close();
  openDocs(docsUrl(b.dataset.docs));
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
  ['Projects: repos, roadmaps and CLI runtimes', 'View menu', 'projects'],
  ['Docs: Houston documentation', 'F1', 'docs'],
  ...Object.entries(DOC_TOPICS).filter(([k]) => k !== 'docs').map(([k, [, label]]) => [`Docs: ${label}`, 'opens in a tab', `docs:${k}`]),
  ['Add a workspace…', 'pick a folder', 'add-workspace'],
  ['Bookmark this page', 'Ctrl+D', 'bookmark-page'],
  ['Bookmark manager', 'Ctrl+Shift+O', 'bookmark-manager'],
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
    icon: isContainer(node) ? '📁' : undefined,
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
// The bookmark manager is a tab the same way.
const bmTab = document.createElement('div');
bmTab.className = 'tab settings-tab';
bmTab.setAttribute('role', 'tab');
bmTab.innerHTML = '<span aria-hidden="true">🔖</span><span class="title">Bookmarks</span><button class="close" aria-label="Close the bookmark manager">×</button>';
bmTab.addEventListener('click', (e) => {
  if (/** @type {HTMLElement} */ (e.target).closest('.close')) bookmarkManager.close();
  else bookmarkManager.open();
});

/** Settings and the bookmark manager both step aside: a tab or Home is showing. */
function hidePanes() {
  prefsPane.hide();
  bookmarkManager.hide();
  for (const t of [settingsTab, bmTab]) { t.classList.remove('active'); t.setAttribute('aria-selected', 'false'); }
}

/**
 * A pane (Settings, the bookmark manager) covers the content area: its tab is the marked one.
 * @param {HTMLElement} tab @param {{ hide: () => void }} other the pane it takes over from
 */
function paneOpened(tab, other) {
  other.hide();
  api.tabs.setHidden(true);
  if (!tab.isConnected) $('tab-list').append(tab);
  for (const el of [...tabEls.values(), homeTab, settingsTab, bmTab]) { el.classList.remove('active'); el.setAttribute('aria-selected', 'false'); }
  home.hide();
  tab.classList.add('active');
  tab.setAttribute('aria-selected', 'true');
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (document.activeElement !== address) address.value = '';
  star.hidden = true;
}

/** Back to the tab the pane covered; activating it marks it and shows its view. Or to Home. @param {HTMLElement} tab */
function paneClosed(tab) {
  tab.remove();
  if (activeTab !== null) api.tabs.activate(activeTab);
  else showHome();
}

const prefsPane = createPrefs({
  api,
  openUrl,
  openHome: () => showHome(),
  onOpen: () => paneOpened(settingsTab, bookmarkManager),
  onClose: () => paneClosed(settingsTab),
  onSaved: (/** @type {any} */ p) => {
    if (p.tabLabels !== sideTabs.dataset.labels) { sideTabs.dataset.labels = p.tabLabels; sidebar.fitTabs(); }
    if (p.dotsFirst !== sidebar.dotsFirst) { sidebar.dotsFirst = p.dotsFirst; sidebar.renderFiles(); }
    if (p.browserBookmarks !== sidebar.showBrowsers) sidebar.setShowBrowsers(p.browserBookmarks);
    if (p.quickLinksShown) home.setLinks(p.quickLinksShown);
    if (p.homeSections) home.setSections(p.homeSections);
    if (p.termFontSize) terminals.setPrefs(p);
  },
  layoutPreset: (/** @type {string} */ name) => {
    const sizes = layoutPreset(name, window.innerHeight);
    if (!sizes) return;
    const { terminalOpen, ...px } = sizes;
    Object.assign(layout, px);
    document.documentElement.style.setProperty('--sidebar-w', `${layout.sidebarWidth}px`);
    document.documentElement.style.setProperty('--term-h', `${layout.terminalHeight}px`);
    document.documentElement.style.setProperty('--chat-w', `${layout.chatWidth}px`);
    api.saveLayout(px);
    if (terminalOpen && !layout.terminalOpen) setTerminalOpen(true);
    requestAnimationFrame(() => { reportBounds(); terminals.fitActive(); });
  },

});

const bookmarkManager = createBookmarkManager({
  api,
  marks,
  openUrl,
  browsers: () => sidebar.showBrowsers,
  favicon: (url) => sidebar.favicon(url),
  onOpen: () => paneOpened(bmTab, prefsPane),
  onClose: () => paneClosed(bmTab),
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
  newAgent: () => sidebar.newAgent(),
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
  if (action === 'bookmark-page') bookmarkPage().catch((err) => toast(markError(err), null, { error: true }));
  if (action === 'bookmark-manager') bookmarkManager.open();
  if (action === 'health') openUrl(HEALTH_URL);
  if (action === 'projects') openUrl(PROJECTS_URL);
  if (action === 'docs' || action.startsWith('docs:')) openDocs(docsUrl(action.slice(5) || 'docs'));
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
// The remote window (ADR-007): the PC's running terminals, each with its recent output.
if (REMOTE) {
  import('./phone.js').then((m) => m.mountPhone({ appEl, mainEl, terminals }), () => {});
  api.term.list().then((/** @type {any[]} */ list) => {
    for (const t of list) terminals.attach(t, t.backlog);
    if (list.length) setTerminalOpen(true);
  }, () => {});
}
// The remote window can't restore the PC's tabs (ADR-007), so it opens on Home.
api.tabs.restore().then((/** @type {number} */ n) => { if (!n && !tabEls.size) showHome(); }, () => { if (!tabEls.size) showHome(); });
showSpace(space);
marks.load().catch(() => {});
sidebar.load();
startChat(api);
