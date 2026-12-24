// The sidebar's small parts, shared by its panels (sidebar.js and sidebar-*.js): a row, a note, a
// button, the inline confirm, the toast, and mixin, which adds a panel's methods to Sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { treeIndex } from './shared/tablist.js';
import { pausableTimer, toastMs } from './shared/toast.js';

/**
 * Give `target` (Sidebar) each method of the panel classes, as if written in it: a panel's methods
 * keep `this`, the sidebar.
 * @param {Function} target @param {...Function} panels
 */
export function mixin(target, ...panels) {
  for (const P of panels) {
    for (const k of Object.getOwnPropertyNames(P.prototype)) {
      if (k === 'constructor') continue;
      if (Object.hasOwn(target.prototype, k)) throw new Error(`${P.name}.${k} is already on ${target.name}`);
      Object.defineProperty(target.prototype, k, /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(P.prototype, k)));
    }
  }
}

/** A folder's last name. @param {string} p */
export function baseName(p) { return p.split(/[\\/]/).filter(Boolean).pop() || p; }

/** @param {HTMLElement} el @param {string} sel */
export function q(el, sel) { return /** @type {HTMLElement} */ (el.querySelector(sel)); }

/** A row with an icon, name, note and a place for buttons (.acts). @param {string} cls @param {string} pad @param {string} icon @param {string} name @param {string} sub @param {string} [title] */
export function line(cls, pad, icon, name, sub, title = '') {
  const row = document.createElement('div');
  row.className = `row dev-server ${cls}`;
  row.style.paddingLeft = pad;
  row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
  q(row, '.icon').textContent = icon;
  q(row, '.name').textContent = name;
  q(row, '.sub').textContent = sub;
  row.title = title;
  return row;
}

/**
 * A row that takes focus, outside a tree: a button when a click does something (Enter and Space
 * press it), a group when it's only there to be read. Named by its icon, name and note, without
 * the buttons in it; its tooltip is the description. Call it once those are filled in.
 * @param {HTMLElement} row @param {boolean} [acts]
 */
export function keyRow(row, acts = true) {
  const text = (/** @type {string} */ sel) => row.querySelector(sel)?.textContent?.trim() ?? '';
  row.tabIndex = 0;
  row.setAttribute('role', acts ? 'button' : 'group');
  row.setAttribute('aria-label', [`${text('.icon')} ${text('.name')}`.trim(), text('.sub')].filter(Boolean).join(', '));
  if (acts) row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
}

/**
 * A tree of rows with one Tab stop: the row last focused (roving tabindex), the first at render
 * (HOU-UX-006). Arrow keys move between rows (the rows' own handlers).
 * @param {HTMLElement} list @param {string} label
 */
export function rovingTree(list, label) {
  list.setAttribute('role', 'tree');
  list.setAttribute('aria-label', label);
  const items = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll('[role=treeitem]')]);
  if (!items().some((r) => r.tabIndex === 0) && items()[0]) items()[0].tabIndex = 0;
  if (list.dataset.roving) return;
  list.dataset.roving = '1';
  list.addEventListener('focusin', (e) => {
    const row = /** @type {HTMLElement} */ (e.target);
    if (row.getAttribute('role') !== 'treeitem') return;
    for (const r of items()) if (r !== row && r.tabIndex === 0) r.tabIndex = -1;
    row.tabIndex = 0;
  });
  // The arrows, Home and End over the rows a reader can see, for every tree (Files, Bookmarks).
  // A row that opened or closed itself on Left or Right has said so with preventDefault.
  list.addEventListener('keydown', (e) => {
    const row = /** @type {HTMLElement} */ (e.target);
    if (e.defaultPrevented || row.getAttribute('role') !== 'treeitem') return;
    const shown = items().filter((r) => r.offsetParent);
    const to = treeIndex(e.key, shown.indexOf(row), shown.map((r) => ({ level: Number(r.getAttribute('aria-level')), open: r.getAttribute('aria-expanded') === 'true' })));
    if (to === null) return;
    e.preventDefault();
    shown[to].focus();
  });
}

/** @param {string} text @param {boolean} [bad] */
export function note(text, bad = false) {
  const d = document.createElement('div');
  d.className = `panel-note${bad ? ' bad' : ''}`;
  d.style.whiteSpace = 'pre-line';
  d.textContent = text;
  return d;
}

/**
 * One ask an agent made (terminal_run, cron_run): what it asked, where, and how it stands.
 * @param {import('./shared/activity.js').WorkRow} w
 */
export function workRow(w) {
  const row = document.createElement('div');
  row.className = `row work ${w.state}`;
  row.style.paddingLeft = '10px';
  row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
  q(row, '.icon').textContent = w.icon;
  q(row, '.name').textContent = w.text;
  q(row, '.sub').textContent = w.label;
  row.title = [
    w.text,
    w.where,
    w.label,
    `Asked ${new Date(w.askedAt).toLocaleString()}`,
    w.endedAt && `Ended ${new Date(w.endedAt).toLocaleString()}`,
    w.error,
  ].filter(Boolean).join('\n');
  // A command's row opens its run; one that never ran is only there to read.
  keyRow(row, w.run !== null);
  return row;
}

/**
 * For a tab that needs a folder when the workspace has none: opens the workspace menu,
 * whose last item points to Files. The tab stays selected, so a switch lands back here.
 */
export function chooseWorkspace() {
  const d = document.createElement('div');
  d.className = 'panel-note';
  d.append(button('Choose a workspace', 'Switch to a workspace with a folder, or add one from Files', () => document.getElementById('workspace')?.click()));
  return d;
}

/** @param {string} text */
export function groupTitle(text) {
  const d = document.createElement('div');
  d.className = 'group-title';
  d.textContent = text;
  return d;
}

/**
 * Named by its label, with the title as the description; a sign or an emoji is named by the title.
 * @param {string} label @param {string} title @param {() => void} fn
 */
export function button(label, title, fn) {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  if (!/\p{L}/u.test(label)) b.setAttribute('aria-label', title);
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
}

/** Say something through the window's status region. @param {string} text */
export function say(text) {
  const live = document.getElementById('sr-status');
  if (live) live.textContent = text;
}

/**
 * A button for what can't be undone (HOU-UX-013): a click opens a sentence under the row saying
 * what will happen, with the action and Cancel. It stays until one is pressed or Esc, with no
 * timer; focus goes to Cancel, and back to the row when it closes.
 * @param {HTMLElement} row @param {string} label @param {string} title @param {string} sentence @param {() => void} fn
 */
export function confirmInline(row, label, title, sentence, fn) {
  return button(label, title, () => askInline(row, label, title, sentence, fn));
}

/**
 * The sentence confirmInline asks in, under the row, focus on Cancel; asking again while it shows focuses it.
 * @param {HTMLElement} row @param {string} label @param {string} title @param {string} sentence @param {() => void} fn
 */
export function askInline(row, label, title, sentence, fn) {
  const open = row.nextElementSibling;
  if (open?.classList.contains('confirm-inline')) { /** @type {HTMLElement} */ (q(/** @type {HTMLElement} */ (open), '.cancel')).focus(); return; }
  const bar = document.createElement('div');
  bar.className = 'confirm-inline';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', title);
  const text = document.createElement('span');
  text.textContent = sentence;
  const close = () => { bar.remove(); row.tabIndex = -1; row.focus(); say('Cancelled.'); };
  const yes = button(label, title, () => { bar.remove(); fn(); });
  yes.classList.add('danger');
  const no = button('Cancel', 'Keep it', close);
  no.classList.add('cancel');
  bar.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
  bar.append(text, yes, no);
  row.after(bar);
  say(sentence);
  no.focus();
}

/** @param {string} text */
export function copy(text) {
  navigator.clipboard.writeText(text).then(() => toast(`Copied ${text}`), () => toast("Couldn't copy to the clipboard"));
}

/** @param {HTMLElement} row @param {1 | -1} dir */
export function nextRow(row, dir) {
  const rows = [...document.querySelectorAll('.panel:not([hidden]) .row')].filter((r) => /** @type {HTMLElement} */ (r).offsetParent);
  const i = rows.indexOf(row);
  return rows[i + dir];
}

/** @param {unknown} err */
export function errText(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

/** @param {number} at */
export function ago(at) {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

/**
 * A note in the bottom left, above the sidebar's footer; several stack instead of covering each
 * other. Each has a close button, and its timer stops while the pointer or focus is on it. An
 * error, or a result passed as `sticky` (Stop All's), stays until it's closed (HOU-UX-016). An
 * action adds one button (Show in folder) and keeps the note up a little longer. The stack
 * (index.html) is a polite status region from load; an error is said at once through the alert
 * region instead (HOU-UX-007), and its text is hidden from screen readers so it isn't read twice.
 * @param {string} text
 * @param {{ label: string, run: () => void } | null} [action]
 * @param {{ error?: boolean, sticky?: boolean }} [opts]
 */
export function toast(text, action, { error = false, sticky = false } = {}) {
  const stack = /** @type {HTMLElement} */ (document.getElementById('toasts'));
  const t = document.createElement('div');
  t.className = error ? 'toast error' : 'toast';
  const body = document.createElement('span');
  body.className = 'toast-text';
  body.textContent = text;
  t.append(body);
  if (error) {
    body.setAttribute('aria-hidden', 'true');
    const alert = document.getElementById('sr-alert');
    if (alert) alert.textContent = text;
  }
  const ms = toastMs({ error, sticky, action: !!action });
  const timer = ms === null ? null : pausableTimer(() => t.remove(), ms);
  const remove = () => { timer?.cancel(); t.remove(); };
  if (action) {
    const b = button(action.label, action.label, () => { action.run(); remove(); });
    b.className = 'toast-action';
    t.append(b);
  }
  const x = button('×', 'Dismiss', remove);
  x.className = 'toast-close';
  x.setAttribute('aria-label', 'Dismiss');
  t.append(x);
  if (timer) {
    t.addEventListener('pointerenter', () => timer.pause());
    t.addEventListener('pointerleave', () => { if (!t.contains(document.activeElement)) timer.resume(); });
    t.addEventListener('focusin', () => timer.pause());
    t.addEventListener('focusout', (e) => { if (!t.contains(/** @type {Node | null} */ (e.relatedTarget)) && !t.matches(':hover')) timer.resume(); });
  }
  stack.append(t);
  return t;
}
