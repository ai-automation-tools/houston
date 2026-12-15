// The app-level IPC: app info and the shell list, the layout save, the pop-up menu, the extension
// list, the Settings pane and Project Hub's own settings. Anything that names a file (the Hub import)
// or changes a preference goes through main's dialog or prefs.js's checks, never the renderer's word
// (HOU-SEC-009). Split from main.js (HOU-ARCH-001).
import { menuItems } from '../../shared/menu.js';
import { layoutPatch } from '../../shared/prefs.js';

/** How long a closed menu waits for a click that Windows reports after the close. */
const MENU_CLICK_GRACE_MS = 100;

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   terminals: { ready: Promise<unknown>, list: () => unknown, shell: unknown },
 *   store: { settings: () => { quickLinks: unknown }, saveLayout: (patch: object) => unknown },
 *   prefs: { get: () => unknown, set: (key: unknown, value: unknown) => unknown },
 *   hub: { settings: () => unknown, folder: (input: unknown) => unknown, scanDepth: (input: unknown) => unknown },
 *   importHub: (pick: () => Promise<string | null>) => unknown,
 *   pickHubConfig: () => Promise<string | null>,
 *   showMenu: (template: Electron.MenuItemConstructorOptions[], closed: () => void) => void,
 *   extensions: () => unknown,
 *   relaunch: () => void,
 *   info: () => object,
 *   mark?: (name: string) => void,
 * }} deps `info`: what only Electron knows (versions, the pty, the screen reader, the layout at launch)
 */
export function registerAppIpc({ handle, terminals, store, prefs, hub, importHub, pickHubConfig, showMenu, extensions, relaunch, info, mark = () => {} }) {
  // Not waiting for the WSL distributions: the shell list is asked for when the menu opens (HOU-PERF-001).
  handle('app:shells', () => terminals.ready.then(() => terminals.list()));
  handle('app:info', () => Promise.resolve(({
    quickLinks: store.settings().quickLinks,
    shell: terminals.shell,
    shells: terminals.list(),
    ...info(),
  })).finally(() => mark('appInfo')));
  // Pane sizes and open panes only: a preference goes through prefs:set and its checks (HOU-SEC-009).
  handle('layout:save', (patch) => store.saveLayout(layoutPatch(patch)));

  // A native menu, so it draws over the browser view instead of under it.
  handle('menu:popup', (items) => new Promise((resolve) => {
    const template = menuItems(items).map((i) => (i === '-'
      ? { type: /** @type {const} */ ('separator') }
      : { label: i.label, click: () => resolve(i.id) }));
    // ponytail: on Windows the close callback can fire before the click, so give the
    // click a moment to win; a picked item always resolves first if it fires at all.
    showMenu(template, () => setTimeout(() => resolve(null), MENU_CLICK_GRACE_MS));
  }));

  handle('ext:list', () => extensions());

  // The Settings pane (prefs.js): each change checked there and written.
  handle('prefs:get', () => prefs.get());
  handle('prefs:set', (key, value) => prefs.set(key, value));
  // Project Hub's own settings (its folders and scan depth), changed from here only, by the
  // built-in engine; src/shared/hubsettings.js checks each request first, and the scanner checks it again.
  handle('prefs:hub', () => hub.settings());
  handle('prefs:hub-folder', (input) => hub.folder(input));
  handle('prefs:hub-depth', (input) => hub.scanDepth(input));
  // The one-time import of a separate Hub's config (ADR-005): the renderer only clicks; main
  // opens the file dialog, and nothing the renderer sends names a file.
  handle('prefs:hub-import', () => importHub(pickHubConfig));
  // An imported Project Hub is started at launch (src/main/hub.js), so the pane offers a restart.
  handle('prefs:restart', () => relaunch());
}
