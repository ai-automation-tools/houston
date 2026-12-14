// The Settings pane's preferences (src/renderer/prefs.js): what it shows, and each change, checked
// by prefChange() before it's written to settings.json or layout.json. The agent and security
// controls come back read-only, from the acc://settings/ page's data. Split from main.js (HOU-ARCH-001).
import os from 'node:os';
import { PANE_ROWS, prefChange } from '../shared/prefs.js';
import { controls } from '../shared/scopes.js';

/**
 * @param {{
 *   store: { layout: () => any, rawSettings: () => any, settings: () => any, saveSetting: (key: string, value: unknown) => void, saveLayout: (patch: object) => void },
 *   terminals: { list: () => { id: string }[] },
 *   hub: { importable: () => Promise<boolean> },
 *   sidebarFolders: () => Promise<unknown[]>,
 *   settingsData: () => Promise<any>,
 *   applied: (change: { file: string, key: string, value: unknown }) => void,
 * }} deps `applied`: what the window does once a change is written (theme, menu bar, ad blocking, the tray's tick)
 */
export function createPrefs({ store, terminals, hub, sidebarFolders, settingsData, applied }) {
  const get = async () => {
    const l = store.layout();
    const raw = store.rawSettings();
    const s = store.settings();
    return {
      closeToTray: l.closeToTray, adBlock: l.adBlock, theme: l.theme, startTab: l.startTab, startTerminal: l.startTerminal, tabLabels: l.tabLabels, menuBar: l.menuBar, dotsFirst: l.dotsFirst, browserBookmarks: l.browserBookmarks, homeSections: l.homeSections,
      termRightClick: l.termRightClick, termCopyOnSelect: l.termCopyOnSelect, termConfirmPaste: l.termConfirmPaste, termFontSize: l.termFontSize, termCursor: l.termCursor, termCursorBlink: l.termCursorBlink, termScrollback: l.termScrollback, termScreenReader: l.termScreenReader,
      defaultShell: terminals.list().some((t) => t.id === l.defaultShell) ? l.defaultShell : terminals.list()[0]?.id ?? '',
      shells: terminals.list(),
      terminalFolder: l.terminalFolder, terminalFolders: await sidebarFolders(), home: os.homedir(),
      hubImportable: await hub.importable(),
      quickLinks: Array.isArray(raw.quickLinks) ? s.quickLinks : [],
      quickLinksShown: s.quickLinks,
      newsSources: s.newsSources,
      feedIndex: s.feedIndex ?? '',
      readOnly: controls(await settingsData()).filter((c) => !PANE_ROWS.has(c.label)),
    };
  };
  return {
    get,
    /** One change from the pane: checked, written, applied; the pane's new state. @param {unknown} key @param {unknown} value */
    set: async (key, value) => {
      const c = prefChange(String(key), value, { shells: terminals.list().map((t) => t.id) });
      if (c.file === 'settings') store.saveSetting(c.key, c.value);
      // closeToTray is written by the window's own setter, which also ticks the menu and the tray.
      else if (c.key !== 'closeToTray') store.saveLayout({ [c.key]: c.value });
      applied(c);
      return get();
    },
  };
}
