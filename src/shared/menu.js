// Native context menus for the shell UI. The renderer lists `{ id, label }` items and
// '-' separators; main pops up an Electron Menu and answers with the id picked.

const MAX_ITEMS = 40;
const MAX_LABEL = 200;
const PREVIEW = 40;

// The app menu's Ctrl shortcuts that skip a focused terminal, by physical key (`code`).
// Ctrl+letter stays with the shell (PSReadLine, readline and TUIs use them), except
// these Ctrl+Shift ones and Ctrl+K and Ctrl+T (owner's call 2026-12-03: the palette and
// Home have to open from anywhere; readline loses kill-line and transpose there).
// The rest have no meaning a shell relies on.
const APP_KEYS = new Set([
  'Backquote', 'Shift+Backquote', // toggle terminal, new terminal
  'Shift+Backspace', // Stop All: it has to work from an agent session's terminal
  'Tab', 'Shift+Tab', 'Comma',
  'KeyK', 'KeyT', // command palette, new tab (Home)
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Digit${n}`),
  'Shift+KeyF', 'Shift+KeyL', 'Shift+KeyT', 'Shift+KeyI',
]);

/**
 * Whether a key in a focused terminal belongs to the app menu instead. xterm turns
 * every Ctrl chord into a control character and cancels the event, so the menu's
 * accelerator never fires unless the terminal leaves it alone.
 * @param {{ ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean, code: string }} e
 */
export function appKey(e) {
  if (!e.ctrlKey || e.altKey || e.metaKey) return false;
  return APP_KEYS.has(`${e.shiftKey ? 'Shift+' : ''}${e.code}`);
}

/**
 * Checked in main before the menu is built. `&` is doubled because a Windows menu
 * reads a single one as a mnemonic and hides it.
 * @param {unknown} value
 * @returns {({ id: string, label: string } | '-')[]}
 */
export function menuItems(value) {
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new Error(`menu must be a list of at most ${MAX_ITEMS} items`);
  return value.map((i) => {
    if (i === '-') return '-';
    if (!i || typeof i.id !== 'string' || typeof i.label !== 'string' || !i.label || i.label.length > MAX_LABEL) {
      throw new Error('a menu item needs a string id and a label');
    }
    return { id: i.id, label: i.label.replaceAll('&', '&&') };
  });
}

/**
 * The text with its trailing line breaks cut, in one pass. `/(\r\n|\r|\n)+$/` backtracks
 * exponentially on a run of CRLFs that doesn't end the text, and the clipboard is anyone's.
 * @param {string} text
 */
function trimBreaks(text) {
  const s = String(text || '');
  let end = s.length;
  while (end && (s[end - 1] === '\n' || s[end - 1] === '\r')) end--;
  return s.slice(0, end);
}

/**
 * How many lines a paste would type, a trailing line break left out: each but the last is a
 * command the shell runs on its own, which is why Settings › Terminal can ask first.
 * @param {string} text
 */
export function pasteLines(text) {
  return trimBreaks(text).split(/\r\n|\r|\n/).length;
}

/**
 * The terminal's Paste item, showing what would go in: the first line, clipped, and how
 * many lines (each one a command the shell runs). '' when there's nothing to paste.
 * @param {string} text
 */
export function pasteLabel(text) {
  const lines = trimBreaks(text).split(/\r\n|\r|\n/);
  if (!lines.join('').trim()) return '';
  // Control and invisible characters would hide what the line really is.
  const first = lines[0].replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  const shown = first.length > PREVIEW ? `${first.slice(0, PREVIEW)}…` : first;
  return lines.length > 1 ? `Paste ${lines.length} lines: ${shown}` : `Paste: ${shown}`;
}

/** The terminal tab's menu item that shares it with agents, and the one that stops (HOU-SEC-002); tools.js names it to MCP clients. */
export const SHARE_TERMINAL = 'Let agents read this terminal';
export const UNSHARE_TERMINAL = 'Stop letting agents read this terminal';
