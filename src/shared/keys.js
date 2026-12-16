// The terminal key row the remote window shows on a touch screen (ADR-007, R3): the keys a phone's
// keyboard lacks, as the bytes a terminal expects. No DOM, so they run under `node --test`.

/** @typedef {{ id: string, label: string, name: string }} RowKey */

/** In order, left to right. Ctrl latches: it changes the next key typed, then lets go. */
export const KEY_ROW = /** @type {readonly RowKey[]} */ (Object.freeze([
  { id: 'esc', label: 'Esc', name: 'Escape' },
  { id: 'tab', label: 'Tab', name: 'Tab' },
  { id: 'ctrl', label: 'Ctrl', name: 'Control: the next key typed is sent with Ctrl' },
  { id: 'left', label: '←', name: 'Left arrow' },
  { id: 'up', label: '↑', name: 'Up arrow' },
  { id: 'down', label: '↓', name: 'Down arrow' },
  { id: 'right', label: '→', name: 'Right arrow' },
]));

const ARROWS = /** @type {Record<string, string>} */ ({ up: 'A', down: 'B', right: 'C', left: 'D' });

/**
 * The bytes for a key in the row; arrows follow the terminal's cursor-key mode (`ESC O` in
 * application mode, which full-screen programs such as vim set, `ESC [` otherwise).
 * @param {string} id
 * @param {boolean} [appCursor]
 * @returns {string} '' for Ctrl, which has no bytes of its own, and for an unknown id
 */
export function keySequence(id, appCursor = false) {
  if (id === 'esc') return '\x1b';
  if (id === 'tab') return '\t';
  if (ARROWS[id]) return `\x1b${appCursor ? 'O' : '['}${ARROWS[id]}`;
  return '';
}

/**
 * One typed character as Ctrl sends it: Ctrl+C is 0x03, Ctrl+[ is Escape, Ctrl+Space is NUL. Text
 * that isn't one character (a paste, a soft keyboard's word) goes through unchanged.
 * @param {string} data
 */
export function withCtrl(data) {
  if (data.length !== 1) return data;
  if (data === ' ') return '\x00';
  if (data === '?') return '\x7f';
  const code = data.toUpperCase().charCodeAt(0);
  return code >= 64 && code <= 95 ? String.fromCharCode(code & 0x1f) : data;
}
