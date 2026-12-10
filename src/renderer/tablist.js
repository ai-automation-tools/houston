// One Tab stop per tab strip, arrows within it (the ARIA tab pattern, audit HOU-UX-004).
import { rovingIndex } from './shared/tablist.js';

/**
 * Make a role="tablist" element keyboard-operable: the selected tab is its only Tab stop (kept in
 * step with aria-selected however the strip changes it); Left, Right, Home and End move focus
 * between visible tabs; Enter or Space selects the focused tab (manual activation, so selecting a
 * browser tab doesn't move focus into its page) and Delete closes it through its × button.
 * @param {HTMLElement} list
 */
export function rovingTablist(list) {
  const tabs = () => /** @type {HTMLElement[]} */ ([...list.querySelectorAll('[role="tab"]')]).filter((t) => !t.hidden && t.offsetParent !== null);
  // After Delete closes the focused tab, focus goes to the tab selected next, not the page.
  let refocus = false;
  const sync = () => {
    const all = /** @type {HTMLElement[]} */ ([...list.querySelectorAll('[role="tab"]')]);
    const sel = all.find((t) => t.getAttribute('aria-selected') === 'true' && !t.hidden) ?? tabs()[0];
    for (const t of all) {
      t.tabIndex = t === sel ? 0 : -1;
      // A tab's × is reached with Delete, not as a Tab stop of its own.
      for (const b of t.querySelectorAll('button')) /** @type {HTMLElement} */ (b).tabIndex = -1;
    }
    if (refocus && sel && !list.contains(document.activeElement)) { refocus = false; sel.focus(); }
  };
  new MutationObserver(sync).observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-selected', 'hidden'] });
  sync();
  list.addEventListener('keydown', (e) => {
    const tab = /** @type {HTMLElement} */ (e.target).closest?.('[role="tab"]');
    if (!tab || /** @type {HTMLElement} */ (e.target).closest('input')) return;
    const all = tabs();
    const next = rovingIndex(e.key, all.indexOf(/** @type {HTMLElement} */ (tab)), all.length);
    if (next !== null) { e.preventDefault(); all[next].focus(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && tab.tagName !== 'BUTTON') { e.preventDefault(); /** @type {HTMLElement} */ (tab).click(); }
    if (e.key === 'Delete') { const x = /** @type {HTMLElement | null} */ (tab.querySelector('.close')); if (x && x.offsetParent !== null) { e.preventDefault(); refocus = true; x.click(); } }
  });
}
