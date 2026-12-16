// The remote window on a phone (ADR-007, R3). Loaded by app.js only in the remote window; the PC's
// window never runs it. Below PHONE_WIDTH the sidebar and the chat become drawers over the page
// (remote/remote.css), and on a touch screen a key row above the terminal types what a phone's
// keyboard lacks.

import { KEY_ROW, keySequence, withCtrl } from './shared/keys.js';

/** Matches the breakpoint in remote/remote.css. */
export const PHONE_WIDTH = '(max-width: 760px)';

/**
 * @param {{ appEl: HTMLElement, mainEl: HTMLElement, terminals: import('./terminal.js').TerminalPanel }} parts
 */
export function mountPhone({ appEl, mainEl, terminals }) {
  const phone = matchMedia(PHONE_WIDTH);
  drawers(appEl, mainEl, phone);
  keyRow(terminals);
}

/**
 * The sidebar and the chat as drawers: both start closed, a ☰ button opens the sidebar, and while
 * either is open the page behind is inert and a scrim, Escape or the drawer's own button closes it.
 * ponytail: no swipe to close; a scroll-snap drawer (modern-web-guidance navigation-drawer) would
 * need the sidebar moved into a wrapper the PC's layout doesn't have.
 * @param {HTMLElement} appEl @param {HTMLElement} mainEl @param {MediaQueryList} phone
 */
function drawers(appEl, mainEl, phone) {
  const open = $button('side-open', '☰', 'Open the sidebar');
  open.classList.add('icon-btn', 'phone-only');
  open.setAttribute('aria-controls', 'sidebar');
  document.getElementById('navbar')?.prepend(open);
  const scrim = document.createElement('div');
  scrim.className = 'phone-scrim';
  appEl.append(scrim);

  const isOpen = () => !appEl.classList.contains('no-sidebar') || !appEl.classList.contains('no-chat');
  const closeAll = () => { appEl.classList.add('no-sidebar', 'no-chat'); };
  open.addEventListener('click', () => { appEl.classList.remove('no-sidebar'); });
  scrim.addEventListener('click', closeAll);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && phone.matches && isOpen() && !document.querySelector('dialog[open], :popover-open')) closeAll();
  });

  let wasOpen = false;
  const sync = () => {
    const drawer = phone.matches && isOpen();
    mainEl.inert = drawer;
    open.setAttribute('aria-expanded', String(phone.matches && !appEl.classList.contains('no-sidebar')));
    // Focus back on the button that opened it, as a modal drawer would.
    if (wasOpen && !drawer && !mainEl.contains(document.activeElement)) open.focus({ preventScroll: true });
    wasOpen = drawer;
  };
  new MutationObserver(sync).observe(appEl, { attributes: true, attributeFilter: ['class'] });
  phone.addEventListener('change', sync);
  if (phone.matches) closeAll();
  sync();
}

/**
 * Esc, Tab, a latching Ctrl and the arrows, above the terminal. A tap keeps the focus (and the
 * phone's keyboard) in the terminal. Shown on a touch screen only (remote/remote.css).
 * @param {import('./terminal.js').TerminalPanel} terminals
 */
function keyRow(terminals) {
  const host = document.getElementById('term-host');
  if (!host) return;
  const row = document.createElement('div');
  row.className = 'key-row';
  row.setAttribute('role', 'toolbar');
  row.setAttribute('aria-label', 'Terminal keys');
  // Taps mustn't move the focus out of the terminal: that would close the phone's keyboard.
  row.addEventListener('pointerdown', (e) => e.preventDefault());
  /** @type {HTMLButtonElement | null} */
  let ctrl = null;
  const latch = (/** @type {boolean} */ on) => {
    ctrl?.setAttribute('aria-pressed', String(on));
    terminals.inputFilter = on ? (data) => { latch(false); return withCtrl(data); } : null;
  };
  for (const key of KEY_ROW) {
    const b = $button(`key-${key.id}`, key.label, key.name);
    if (key.id === 'ctrl') {
      ctrl = b;
      b.setAttribute('aria-pressed', 'false');
      b.addEventListener('click', () => { latch(b.getAttribute('aria-pressed') !== 'true'); terminals.focus(); });
    } else {
      b.addEventListener('click', () => { terminals.sendKey((app) => keySequence(key.id, app)); latch(false); terminals.focus(); });
    }
    row.append(b);
  }
  host.before(row);
}

/** @param {string} id @param {string} text @param {string} label */
function $button(id, text, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.textContent = text;
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
}
