// The Settings pane's preferences (2026-11-27): the app's own choices, each with the file it's
// saved in and the check a new value must pass. Only these keys change from the window. The
// agent and security controls stay read-only (src/shared/scopes.js): the Core enforces them,
// and a checkbox here would be a toggle pretending to be a control.

import { MAX_LABEL, MAX_LINKS, feedPath, httpUrl, newsSource } from './settings.js';
import { HOME_SECTIONS } from './home.js';

/** Home's section ids. */
const SECTION_IDS = HOME_SECTIONS.map(([id]) => id);

export const THEMES = /** @type {const} */ (['system', 'light', 'dark']);
export const START_TABS = /** @type {const} */ (['restore', 'start']);
/** How the sidebar's tab buttons show: icon only, name only, or both. */
export const TAB_LABELS = /** @type {const} */ (['icons', 'names', 'both']);
/** The window's menu bar: shown while Alt is held (Windows' usual for a hidden menu), always, or never. */
export const MENU_BARS = /** @type {const} */ (['alt', 'always', 'never']);
/**
 * Settings › Terminal. Right-click with nothing selected: a menu that shows what would be
 * pasted; paste at once (Windows Terminal's way), still asking before several lines when
 * termConfirmPaste says to; or paste at once and never ask.
 */
export const TERM_RIGHT_CLICKS = /** @type {const} */ (['menu', 'paste', 'paste-now']);
export const TERM_CURSORS = /** @type {const} */ (['block', 'bar', 'underline']);
export const TERM_FONT_SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24];
export const TERM_SCROLLBACKS = [1000, 5000, 10000, 50000];
/** xterm's screen-reader mode (HOU-UX-015): auto follows whether Windows reports an assistive technology running. */
export const TERM_SCREEN_READERS = /** @type {const} */ (['auto', 'on', 'off']);
/** The terminal's preferences as they are before Settings changes one. */
export const TERM_DEFAULTS = Object.freeze({ termRightClick: 'menu', termCopyOnSelect: false, termConfirmPaste: true, termFontSize: 13, termCursor: 'block', termCursorBlink: true, termScrollback: 5000, termScreenReader: 'auto' });

/** The rows of scopes.js's controls() that the pane edits, so its read-only list leaves them out. */
export const PANE_ROWS = new Set(['Close to tray', 'Ad blocking', 'Project Hub', 'Quick links', 'News sources', 'Feed index']);

/** @typedef {{ termRightClick: typeof TERM_RIGHT_CLICKS[number], termCopyOnSelect: boolean, termConfirmPaste: boolean, termFontSize: number, termCursor: typeof TERM_CURSORS[number], termCursorBlink: boolean, termScrollback: number, termScreenReader: typeof TERM_SCREEN_READERS[number] }} TermPrefs */
/** @typedef {{ theme: typeof THEMES[number], startTab: typeof START_TABS[number], startTerminal: boolean, defaultShell: string, tabLabels: typeof TAB_LABELS[number], menuBar: typeof MENU_BARS[number], terminalFolder: string, dotsFirst: boolean, browserBookmarks: boolean, homeSections: string[] } & TermPrefs} LayoutPrefs */

/** The layout keys the renderer may save on its own: pane sizes, what's open, the Bookmarks source. Anything else goes through prefChange() (HOU-SEC-009). */
const LAYOUT_SIZES = ['sidebarWidth', 'terminalHeight', 'chatWidth'];
const LAYOUT_FLAGS = ['chatOpen', 'terminalOpen'];

/**
 * What layout:save keeps of the renderer's patch: only the keys above, each of the right type.
 * @param {unknown} patch
 * @returns {Record<string, number | boolean | string>}
 */
export function layoutPatch(patch) {
  /** @type {Record<string, number | boolean | string>} */
  const out = {};
  if (!patch || typeof patch !== 'object') return out;
  const p = /** @type {Record<string, unknown>} */ (patch);
  for (const k of LAYOUT_SIZES) if (typeof p[k] === 'number' && Number.isFinite(p[k])) out[k] = Math.min(10_000, Math.max(0, Math.round(/** @type {number} */ (p[k]))));
  for (const k of LAYOUT_FLAGS) if (typeof p[k] === 'boolean') out[k] = /** @type {boolean} */ (p[k]);
  if (typeof p.bookmarkSource === 'string' && p.bookmarkSource.length <= 200) out.bookmarkSource = p.bookmarkSource;
  return out;
}

/**
 * layout.json's preference keys, each checked on read, so a hand-edited file can't break the app.
 * @param {Record<string, any>} d the parsed file
 * @returns {LayoutPrefs}
 */
export function layoutPrefs(d) {
  return {
    theme: THEMES.includes(d.theme) ? d.theme : 'system',
    startTab: START_TABS.includes(d.startTab) ? d.startTab : 'restore',
    startTerminal: d.startTerminal !== false,
    defaultShell: typeof d.defaultShell === 'string' ? d.defaultShell : '',
    tabLabels: TAB_LABELS.includes(d.tabLabels) ? d.tabLabels : 'both',
    menuBar: MENU_BARS.includes(d.menuBar) ? d.menuBar : 'alt',
    terminalFolder: d.terminalFolder === 'home' ? 'home' : folderPath(d.terminalFolder) ?? '',
    dotsFirst: d.dotsFirst === true,
    // Chrome, Edge and Brave's bookmarks in the Bookmarks tab, read through Hub: on unless turned off.
    browserBookmarks: d.browserBookmarks !== false,
    // Every section unless a list was saved; an empty list (all turned off) stays empty.
    homeSections: Array.isArray(d.homeSections) ? SECTION_IDS.filter((id) => d.homeSections.includes(id)) : [...SECTION_IDS],
    termRightClick: TERM_RIGHT_CLICKS.includes(d.termRightClick) ? d.termRightClick : TERM_DEFAULTS.termRightClick,
    termCopyOnSelect: d.termCopyOnSelect === true,
    termConfirmPaste: d.termConfirmPaste !== false,
    termFontSize: TERM_FONT_SIZES.includes(d.termFontSize) ? d.termFontSize : TERM_DEFAULTS.termFontSize,
    termCursor: TERM_CURSORS.includes(d.termCursor) ? d.termCursor : TERM_DEFAULTS.termCursor,
    termCursorBlink: d.termCursorBlink !== false,
    termScrollback: TERM_SCROLLBACKS.includes(d.termScrollback) ? d.termScrollback : TERM_DEFAULTS.termScrollback,
    termScreenReader: TERM_SCREEN_READERS.includes(d.termScreenReader) ? d.termScreenReader : TERM_DEFAULTS.termScreenReader,
  };
}

/**
 * The xterm.js options Settings › Terminal sets, for a new terminal and for open ones.
 * @param {TermPrefs} p
 * @param {{ reducedMotion?: boolean, screenReader?: boolean }} [env] what Windows says now: fewer animations, an assistive technology running
 */
export function termOptions(p, env = {}) {
  return {
    fontSize: p.termFontSize, cursorStyle: p.termCursor, scrollback: p.termScrollback,
    // Windows set to show fewer animations: the cursor never blinks, whatever Settings says.
    cursorBlink: p.termCursorBlink && !env.reducedMotion,
    // Off unless asked for, or a screen reader runs: it keeps an accessible copy of the screen, which costs on heavy output.
    screenReaderMode: p.termScreenReader === 'on' || (p.termScreenReader !== 'off' && Boolean(env.screenReader)),
  };
}

/**
 * An absolute folder path on a drive of this machine, or null: no network path, no `..`.
 * @param {unknown} value
 */
function folderPath(value) {
  const f = typeof value === 'string' ? value.trim() : '';
  return f.length <= 400 && /^[a-z]:[\\/][^\0-\x1f]*$/i.test(f) && !/(^|[\\/])\.\.([\\/]|$)/.test(f) ? f : null;
}

/**
 * Where a new terminal starts when nothing names a folder (layout.json's terminalFolder):
 * '' is the sidebar's first folder, 'home' the home folder, anything else that path.
 * @param {string} pref
 * @param {{ dir: string }[]} roots the sidebar's top-level folders (rootFolders())
 * @param {string} home
 */
export function terminalStart(pref, roots, home) {
  if (pref === 'home') return home;
  return pref || roots[0]?.dir || home;
}

/**
 * A list of { label, url } rows from the pane, each checked; the first bad row throws.
 * @param {unknown} value
 * @param {(url: unknown) => string | null} check
 * @param {string} what
 */
function rows(value, check, what) {
  if (!Array.isArray(value)) throw new Error(`${what} must be a list`);
  if (value.length > MAX_LINKS) throw new Error(`At most ${MAX_LINKS} ${what}`);
  return value.map((r, i) => {
    const label = typeof r?.label === 'string' ? r.label.trim() : '';
    const url = check(r?.url);
    if (!label) throw new Error(`Row ${i + 1} needs a name`);
    if (label.length > MAX_LABEL) throw new Error(`Row ${i + 1}'s name is over ${MAX_LABEL} characters`);
    if (!url) throw new Error(`Row ${i + 1}'s address isn't one ${what} can use`);
    return { label, url };
  });
}

/**
 * One change from the Settings pane, checked. Throws a message the pane shows next to the field.
 * A `value` of undefined means "back to the default": the key is removed from its file.
 * @param {string} key
 * @param {unknown} value
 * @param {{ shells: string[] }} ctx the shells on this machine
 * @returns {{ file: 'layout' | 'settings', key: string, value: unknown }}
 */
export function prefChange(key, value, ctx) {
  /** @param {unknown} v */
  const layout = (v) => ({ file: /** @type {const} */ ('layout'), key, value: v });
  /** @param {unknown} v */
  const settings = (v) => ({ file: /** @type {const} */ ('settings'), key, value: v });
  switch (key) {
    case 'closeToTray':
    case 'adBlock':
    case 'startTerminal':
    case 'dotsFirst':
    case 'browserBookmarks':
    case 'termCopyOnSelect':
    case 'termConfirmPaste':
    case 'termCursorBlink':
      if (typeof value !== 'boolean') throw new Error('Expected on or off');
      return layout(value);
    case 'termScreenReader':
      if (!TERM_SCREEN_READERS.includes(/** @type {any} */ (value))) throw new Error(`Screen reader support is one of ${TERM_SCREEN_READERS.join(', ')}`);
      return layout(value);
    case 'theme':
      if (!THEMES.includes(/** @type {any} */ (value))) throw new Error(`Theme is one of ${THEMES.join(', ')}`);
      return layout(value);
    case 'startTab':
      if (!START_TABS.includes(/** @type {any} */ (value))) throw new Error(`Start with one of ${START_TABS.join(', ')}`);
      return layout(value);
    case 'tabLabels':
      if (!TAB_LABELS.includes(/** @type {any} */ (value))) throw new Error(`Sidebar tabs show one of ${TAB_LABELS.join(', ')}`);
      return layout(value);
    case 'menuBar':
      if (!MENU_BARS.includes(/** @type {any} */ (value))) throw new Error(`Menu bar is one of ${MENU_BARS.join(', ')}`);
      return layout(value);
    case 'terminalFolder': {
      if (value === '' || value === undefined) return layout(undefined);
      if (value === 'home') return layout('home');
      const f = folderPath(value);
      if (!f) throw new Error('An absolute folder path on this machine, like D:\\Projects');
      return layout(f);
    }
    case 'termRightClick':
      if (!TERM_RIGHT_CLICKS.includes(/** @type {any} */ (value))) throw new Error(`Right-click is one of ${TERM_RIGHT_CLICKS.join(', ')}`);
      return layout(value);
    case 'termCursor':
      if (!TERM_CURSORS.includes(/** @type {any} */ (value))) throw new Error(`The cursor is one of ${TERM_CURSORS.join(', ')}`);
      return layout(value);
    case 'termFontSize':
    case 'termScrollback': {
      // The pane's lists send their choice as text.
      const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
      const ok = key === 'termFontSize' ? TERM_FONT_SIZES : TERM_SCROLLBACKS;
      if (typeof n !== 'number' || !ok.includes(n)) throw new Error(`One of ${ok.join(', ')}`);
      return layout(n);
    }
    case 'homeSections':
      if (!Array.isArray(value) || value.some((v) => !SECTION_IDS.includes(v)) || new Set(value).size !== value.length) {
        throw new Error(`Home's sections are some of ${SECTION_IDS.join(', ')}`);
      }
      return layout(SECTION_IDS.filter((id) => value.includes(id)));
    case 'defaultShell':
      if (typeof value !== 'string' || !ctx.shells.includes(value)) throw new Error('Not a shell found on this machine');
      return layout(value);
    case 'quickLinks':
      return settings(rows(value, httpUrl, 'quick links'));
    case 'newsSources':
      return settings(rows(value, newsSource, 'News sources'));
    case 'feedIndex': {
      if (value === '' || value === undefined) return settings(undefined);
      const f = feedPath(value);
      if (!f) throw new Error('An absolute path to a .json file, like D:\\feeds\\index.json');
      return settings(f);
    }
    default:
      throw new Error(`${key} can't be changed from Settings`);
  }
}
