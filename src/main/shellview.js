// The shell UI's view: its isolation, its fit to the window, and the rules that keep it the app's own
// page. Nothing in it navigates away or opens windows (links go to tabs), and only its own text fields
// get an edit menu. The view's class and the window come in as parameters, so the rules run under node:test.
// Split from main.js (HOU-ARCH-001).
import path from 'node:path';

/** The shell's webPreferences. @param {string} root the checkout */
export const shellPreferences = (root) => ({
  preload: path.join(root, 'src', 'preload', 'shell.cjs'),
  contextIsolation: true,
  nodeIntegration: false,
  // The shell loads only acc://shell files from this repo. Its preload needs
  // require() for <browser-action-list>, which a sandboxed preload can't do.
  sandbox: false,
});

/**
 * @template {{ webContents: any, setBounds: (b: { x: number, y: number, width: number, height: number }) => void }} V
 * @param {{
 *   View: new (opts: { webPreferences: object }) => V,
 *   win: { contentView: { addChildView: (v: V) => void }, getContentBounds: () => { width: number, height: number }, on: (event: string, fn: () => void) => void },
 *   root: string,
 *   openTab: (url: string) => void,
 *   showMenu: (template: Electron.MenuItemConstructorOptions[]) => void,
 * }} deps
 * @returns {V}
 */
export function createShellView({ View, win, root, openTab, showMenu }) {
  const view = new View({ webPreferences: shellPreferences(root) });
  win.contentView.addChildView(view);
  const fit = () => {
    const { width, height } = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width, height });
  };
  win.on('resize', fit);
  fit();

  const wc = view.webContents;
  wc.on('will-navigate', (/** @type {Event} */ e) => e.preventDefault());
  wc.setWindowOpenHandler((/** @type {{ url: string }} */ { url }) => {
    openTab(url);
    return { action: 'deny' };
  });
  // The shell's own text fields (address bar, search, chat, Settings) get the usual edit menu.
  // Rows and the terminal cancel their contextmenu event themselves, so they never reach this.
  wc.on('context-menu', (/** @type {unknown} */ _e, /** @type {Electron.ContextMenuParams} */ params) => {
    if (!params.isEditable) return;
    const f = params.editFlags;
    showMenu([
      { role: 'cut', enabled: f.canCut }, { role: 'copy', enabled: f.canCopy }, { role: 'paste', enabled: f.canPaste },
      { type: 'separator' }, { role: 'selectAll', enabled: f.canSelectAll },
    ]);
  });
  return view;
}
