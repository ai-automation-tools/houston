// The window's controls outside the page: bringing it forward, the nudge when a card waits unseen
// (HOU-UX-002), close to tray, the menu bar's mode and the tray's own menu. Electron's pieces come
// in as parameters, so the rules here run under node:test. Split from main.js (HOU-ARCH-001).

/** A notification's body is cut here: Windows shows little more, and a card's text can be long. */
const NUDGE_MAX = 200;

/**
 * @typedef {{
 *   isMinimized: () => boolean, restore: () => void, show: () => void, hide: () => void, focus: () => void,
 *   isDestroyed: () => boolean, isVisible: () => boolean, isFocused: () => boolean,
 *   flashFrame: (on: boolean) => void, once: (event: string, fn: () => void) => void,
 *   setAutoHideMenuBar: (on: boolean) => void, setMenuBarVisibility: (on: boolean) => void,
 * }} Win
 */

/**
 * @param {{
 *   win: () => Win | null,
 *   store: { layout: () => { closeToTray: boolean }, saveLayout: (patch: { closeToTray: boolean }) => void },
 *   stopAll: () => unknown,
 *   remoteOff?: () => unknown,
 *   quit: () => void,
 *   buildMenu: (template: Electron.MenuItemConstructorOptions[]) => unknown,
 *   appMenuItem: (id: string) => { checked: boolean } | null | undefined,
 *   notification: (opts: { title: string, body: string }) => { on: (event: string, fn: () => void) => void, show: () => void } | null,
 *   tray: () => Promise<{ setToolTip: (t: string) => void, setContextMenu: (m: unknown) => void, on: (event: string, fn: () => void) => void, destroy: () => void }>,
 * }} deps `notification`: returns null where Windows can't show one; `tray`: makes the tray icon;
 *   `remoteOff`: turns the remote window off (ADR-007), at once and without a confirm
 */
export function createWindowControls({ win, store, stopAll, quit, buildMenu, appMenuItem, notification, tray: makeTray, remoteOff }) {
  /** @type {Awaited<ReturnType<typeof makeTray>> | null} */
  let tray = null;
  // Set on a real quit (File → Quit, the tray's Quit, a smoke run's app.quit()), so the
  // window's close goes through instead of hiding to the tray.
  let quitting = false;

  const showWindow = () => {
    const w = win();
    if (!w) return;
    if (w.isMinimized()) w.restore();
    w.show();
    w.focus();
  };

  /**
   * A bar is waiting and the window isn't in front: flash the taskbar button and show a Windows
   * notification, so a card doesn't deny unseen (HOU-UX-002). It has no buttons: the answer
   * stays in the window, and clicking it only brings the window forward.
   * @param {string} body
   */
  const nudge = (body) => {
    const w = win();
    if (!w || w.isDestroyed() || (w.isVisible() && w.isFocused())) return;
    w.flashFrame(true);
    w.once('focus', () => win()?.flashFrame(false));
    // ponytail: Windows shows the toast only for an app with a Start-menu AppUserModelID, which an
    // unpackaged run lacks; the flash always works. The installer (HOU-RELEASE-004) sets one.
    const n = notification({ title: 'Houston is waiting for your answer', body: body.length > NUDGE_MAX ? `${body.slice(0, NUDGE_MAX - 1)}…` : body });
    if (!n) return;
    n.on('click', showWindow);
    n.show();
  };

  const trayMenu = () => buildMenu([
    { label: 'Show Houston', click: showWindow },
    { label: 'Stop all agent sessions', click: () => stopAll() },
    ...(remoteOff ? [{ label: 'Turn off remote window', click: () => remoteOff() }] : []),
    { label: 'Close to tray', type: 'checkbox', checked: store.layout().closeToTray, click: (mi) => setCloseToTray(mi.checked) },
    { type: 'separator' },
    { label: 'Quit Houston', click: () => quit() },
  ]);

  /**
   * Closing the window hides it to the tray (layout.json's closeToTray, on by default), or quits.
   * @param {boolean} on
   */
  const setCloseToTray = (on) => {
    store.saveLayout({ closeToTray: on });
    const item = appMenuItem('close-to-tray');
    if (item) item.checked = on;
    tray?.setContextMenu(trayMenu());
  };

  /**
   * Shows or hides the window's menu bar (layout.json's menuBar). Hidden or not, the menu stays
   * set, so its shortcuts keep working; only Alt's showing it changes.
   * @param {import('../shared/prefs.js').LayoutPrefs['menuBar']} mode
   */
  const applyMenuBar = (mode) => {
    const w = win();
    if (!w) return;
    w.setAutoHideMenuBar(mode === 'alt');
    w.setMenuBarVisibility(mode === 'always');
  };

  const createTray = async () => {
    tray = await makeTray();
    tray.setToolTip('Houston');
    tray.setContextMenu(trayMenu());
    tray.on('click', showWindow);
  };

  return {
    showWindow, nudge, setCloseToTray, applyMenuBar, createTray,
    /** The window's close hides it instead: terminals, dev servers and the MCP server keep running. */
    hidesOnClose: () => !quitting && tray !== null && store.layout().closeToTray,
    beginQuit: () => { quitting = true; },
    destroyTray: () => { tray?.destroy(); tray = null; },
  };
}
