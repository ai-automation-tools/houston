// The remote window's menu (ADR-007, R3): what api.menu() opens there. The app's menus are native
// (menu:popup) and would open on the PC's screen, so the device draws its own: a popover at the last
// tap or click, a sheet along the bottom on a phone (remote.css). Resolves with the picked id, or null
// when it's dismissed, as the native menu does.

import { menuItems } from '../shared/menu.js';

/** Where the last pointer went down: the menu opens there, as a native one opens at the cursor. */
const at = { x: 16, y: 16 };
addEventListener('pointerdown', (e) => { at.x = e.clientX; at.y = e.clientY; }, { capture: true, passive: true });

/**
 * @param {unknown} items `{ id, label }` or '-' for a separator, as menu:popup takes
 * @returns {Promise<string | null>}
 */
export function htmlMenu(items) {
  menuItems(items); // the same check main makes; throws on a bad list
  const list = /** @type {({ id: string, label: string } | '-')[]} */ (items);
  const back = /** @type {HTMLElement | null} */ (document.activeElement);
  const menu = document.createElement('div');
  menu.className = 'html-menu';
  menu.setAttribute('popover', 'auto');
  menu.setAttribute('role', 'menu');
  /** @type {HTMLButtonElement[]} */
  const buttons = [];
  return new Promise((resolve) => {
    let picked = /** @type {string | null} */ (null);
    for (const item of list) {
      if (item === '-') { menu.append(Object.assign(document.createElement('hr'), { role: 'separator' })); continue; }
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.tabIndex = -1;
      b.textContent = item.label;
      b.addEventListener('click', () => { picked = item.id; menu.hidePopover(); });
      buttons.push(b);
      menu.append(b);
    }
    menu.addEventListener('keydown', (e) => {
      const i = buttons.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement));
      const step = { ArrowDown: 1, ArrowUp: -1, Home: -Infinity, End: Infinity }[e.key];
      if (step === undefined || !buttons.length) return;
      e.preventDefault();
      const next = step === -Infinity ? 0 : step === Infinity ? buttons.length - 1 : (i + step + buttons.length) % buttons.length;
      buttons[next].focus();
    });
    menu.addEventListener('toggle', (/** @type {any} */ e) => {
      if (e.newState === 'open') { buttons[0]?.focus(); return; }
      menu.remove();
      back?.focus?.({ preventScroll: true });
      resolve(picked);
    });
    menu.style.setProperty('--x', `${at.x}px`);
    menu.style.setProperty('--y', `${at.y}px`);
    document.body.append(menu);
    menu.showPopover();
    // Keep it on screen: flip left of or above the point when it would run off the edge.
    const r = menu.getBoundingClientRect();
    if (r.right > innerWidth) menu.style.setProperty('--x', `${Math.max(0, at.x - r.width)}px`);
    if (r.bottom > innerHeight) menu.style.setProperty('--y', `${Math.max(0, at.y - r.height)}px`);
  });
}
