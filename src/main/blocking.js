// Ad and tracker blocking's on/off and the Extensions menu it sits at the top of. The engine loads
// in the background (adblock.js: a first run downloads the lists), so until then the menu item says
// so and can't be clicked; the setting is honoured once it arrives. Split from main.js (HOU-ARCH-001).

/** @typedef {{ enableBlockingInSession: (s: any) => void, disableBlockingInSession: (s: any) => void }} Blocker */

/**
 * @param {{
 *   session: unknown,
 *   store: { layout: () => { adBlock: boolean }, saveLayout: (patch: { adBlock: boolean }) => void },
 *   load: () => Promise<Blocker>,
 *   buildMenu: (items: Electron.MenuItemConstructorOptions[]) => void,
 *   extensionItems: () => Electron.MenuItemConstructorOptions[],
 *   log?: (...args: unknown[]) => void,
 *   defer?: (fn: () => void) => void,
 * }} deps `defer`: a tick later, since during 'extension-unloaded' the extension is still in the list
 */
export function createBlocking({ session, store, load, buildMenu, extensionItems, log = console.error, defer = setImmediate }) {
  /** @type {Blocker | null} */
  let blocker = null;
  /** @param {boolean} on */
  const set = (on) => { if (on) blocker?.enableBlockingInSession(session); else blocker?.disableBlockingInSession(session); };
  /** @returns {Electron.MenuItemConstructorOptions} */
  const item = () => ({
    label: blocker ? 'Block ads and trackers' : 'Block ads and trackers (loading lists…)',
    type: 'checkbox',
    checked: store.layout().adBlock,
    enabled: blocker !== null,
    click: (/** @type {Electron.MenuItem} */ mi) => { store.saveLayout({ adBlock: mi.checked }); set(mi.checked); },
  });
  const rebuild = () => defer(() => buildMenu([item(), { type: 'separator' }, ...extensionItems()]));
  const ready = load().then((b) => {
    blocker = b;
    if (store.layout().adBlock) b.enableBlockingInSession(session);
    rebuild();
  }, (err) => log('[adblock] filter lists failed to load; browsing without blocking:', err));
  rebuild();
  /** The Settings pane changed it: the pref is already written. @param {boolean} on */
  const apply = (on) => { set(on); rebuild(); };
  return { rebuild, apply, ready };
}
