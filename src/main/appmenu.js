// The application menu's template: File, Edit, View, Go, Terminal, Extensions and Help, laid out
// like VS Code's. Most items send the shell a shortcut action; a few act here. No Electron import,
// so its keys can be checked in a test. Split from main.js (HOU-ARCH-001).

/** The hotkey for Stop All; the toolbar button's title in index.html names it too. */
export const STOP_ALL_KEY = 'CmdOrCtrl+Shift+Backspace';

/**
 * @param {{
 *   shortcut: (action: string) => void, closeToTray: boolean, setCloseToTray: (on: boolean) => void,
 *   stopAll: () => void, saveDiagnostics: () => void, shellDevTools: () => void,
 *   extensions?: Electron.MenuItemConstructorOptions[],
 * }} o `shortcut`: hands the shell an action by name; `extensions`: the Extensions submenu, once they're set up
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
export function menuTemplate({ shortcut, closeToTray, setCloseToTray, stopAll, saveDiagnostics, shellDevTools, extensions = [{ label: 'Loading…', enabled: false }] }) {
  /** @param {string} label @param {string | undefined} accelerator @param {string} action */
  const item = (label, accelerator, action) => ({ label, accelerator, click: () => shortcut(action) });
  /** Edit's items name their keys but don't take them (registerAccelerator: false): Ctrl+C has to stay a terminal's interrupt. @param {string} label @param {string} accelerator @param {Electron.MenuItemConstructorOptions['role']} role */
  const edit = (label, accelerator, role) => ({ label, accelerator, role, registerAccelerator: false });
  return [
    {
      label: 'File',
      submenu: [
        // Ctrl+L and Ctrl+R are left off the menus on purpose: in PowerShell they clear
        // the screen and search history. Browser tabs map them in tabs.js instead.
        item('New Tab', 'CmdOrCtrl+T', 'new-tab'),
        item('Reopen Closed Tab', 'CmdOrCtrl+Shift+T', 'reopen-tab'),
        { type: 'separator' },
        item('Add a Workspace…', undefined, 'add-workspace'),
        { type: 'separator' },
        item('Save Page As…', 'CmdOrCtrl+S', 'save-page'),
        { type: 'separator' },
        item('Bookmark This Page…', 'CmdOrCtrl+D', 'bookmark-page'),
        item('Bookmark Manager', 'CmdOrCtrl+Shift+O', 'bookmark-manager'),
        { type: 'separator' },
        item('Settings', 'CmdOrCtrl+,', 'settings'),
        { type: 'separator' },
        item('Close Tab', 'CmdOrCtrl+W', 'close-tab'),
        { id: 'close-to-tray', label: 'Close to Tray', type: 'checkbox', checked: closeToTray, click: (mi) => setCloseToTray(mi.checked) },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        edit('Undo', 'CmdOrCtrl+Z', 'undo'),
        edit('Redo', 'CmdOrCtrl+Y', 'redo'),
        { type: 'separator' },
        edit('Cut', 'CmdOrCtrl+X', 'cut'),
        edit('Copy', 'CmdOrCtrl+C', 'copy'),
        edit('Paste', 'CmdOrCtrl+V', 'paste'),
        edit('Select All', 'CmdOrCtrl+A', 'selectAll'),
        { type: 'separator' },
        item('Find in Page', 'CmdOrCtrl+F', 'find'),
        item('Search Everything', 'CmdOrCtrl+Shift+F', 'focus-search'),
      ],
    },
    {
      label: 'View',
      submenu: [
        item('Command Palette…', 'CmdOrCtrl+K', 'palette'),
        { type: 'separator' },
        item('Sidebar', 'CmdOrCtrl+B', 'toggle-sidebar'),
        item('Terminal', 'CmdOrCtrl+`', 'toggle-terminal'),
        item('Chat', 'CmdOrCtrl+Shift+L', 'toggle-chat'),
        { type: 'separator' },
        item('Projects', undefined, 'projects'),
        { type: 'separator' },
        item('Reload Page', 'F5', 'reload'),
        { type: 'separator' },
        item('Zoom In', 'CmdOrCtrl+=', 'zoom-in'),
        { ...item('Zoom In', 'CmdOrCtrl+Plus', 'zoom-in'), visible: false },
        item('Zoom Out', 'CmdOrCtrl+-', 'zoom-out'),
        item('Reset Zoom', 'CmdOrCtrl+0', 'zoom-reset'),
      ],
    },
    {
      label: 'Go',
      submenu: [
        item('Back', undefined, 'back'),
        item('Forward', undefined, 'forward'),
        item('Go to Address Bar', 'Alt+D', 'focus-address'),
        { type: 'separator' },
        item('Next Tab', 'Ctrl+Tab', 'next-tab'),
        item('Previous Tab', 'Ctrl+Shift+Tab', 'prev-tab'),
        {
          label: 'Switch to Tab',
          // Chrome's rule: Ctrl+1 to Ctrl+8 pick that tab, Ctrl+9 the last.
          submenu: [...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => item(`Tab ${n}`, `CmdOrCtrl+${n}`, `tab-${n}`)), item('Last Tab', 'CmdOrCtrl+9', 'tab-last')],
        },
      ],
    },
    {
      label: 'Terminal',
      submenu: [
        item('New Terminal', 'CmdOrCtrl+Shift+`', 'new-terminal'),
        { type: 'separator' },
        { id: 'stop-all', label: 'Stop All Agent Sessions', accelerator: STOP_ALL_KEY, click: stopAll },
      ],
    },
    { label: 'Extensions', submenu: extensions },
    {
      label: 'Help',
      submenu: [
        item('Houston Docs', 'F1', 'docs'),
        { type: 'separator' },
        item('Connections', undefined, 'connections'),
        item('Health', undefined, 'health'),
        { label: 'Save Diagnostics Bundle', click: saveDiagnostics },
        { type: 'separator' },
        item('Toggle Page Developer Tools', 'F12', 'devtools'),
        { label: 'Toggle Shell Developer Tools', accelerator: 'CmdOrCtrl+Shift+I', click: shellDevTools },
      ],
    },
  ];
}
