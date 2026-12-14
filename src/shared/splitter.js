// A splitter's keys (HOU-UX-009): the arrow that grows its pane and the opposite one, 16 px a press
// (64 with Shift), Home and End for the ends. The window's splitters in renderer/app.js use it.

export const STEP = 16;
export const BIG_STEP = 64;

/** @type {Record<string, string>} */
const OPPOSITE = { ArrowRight: 'ArrowLeft', ArrowLeft: 'ArrowRight', ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp' };

/**
 * The size a key moves a splitter to, inside its limits, or null for a key it doesn't use.
 * @param {string} key @param {boolean} shift
 * @param {{ value: number, min: number, max: number, grow: 'ArrowRight' | 'ArrowLeft' | 'ArrowUp' }} s grow: the arrow that makes the pane bigger
 * @returns {number | null}
 */
export function splitterKey(key, shift, { value, min, max, grow }) {
  const step = shift ? BIG_STEP : STEP;
  const to = key === grow ? value + step : key === OPPOSITE[grow] ? value - step : key === 'Home' ? min : key === 'End' ? max : null;
  return to === null ? null : Math.max(min, Math.min(max, to));
}

/** @typedef {'default' | 'wide-sidebar' | 'terminal'} LayoutPreset */

/** Settings' layout presets (HOU-UX-009): the pointer-free way to size the panes, labelled for its buttons. */
export const LAYOUT_PRESETS = /** @type {const} */ ([
  ['default', 'Default'],
  ['wide-sidebar', 'Wide sidebar'],
  ['terminal', 'Focus on the terminal'],
]);

/**
 * The pane sizes a preset sets, for a window `height` pixels tall. The terminal preset gives
 * the terminal panel just over half the window, inside the splitter's own limit (height - 200).
 * @param {string} name
 * @param {number} height
 * @returns {{ sidebarWidth: number, terminalHeight: number, chatWidth: number, terminalOpen?: true } | null}
 */
export function layoutPreset(name, height) {
  if (name === 'default') return { sidebarWidth: 300, terminalHeight: 280, chatWidth: 380 };
  if (name === 'wide-sidebar') return { sidebarWidth: 460, terminalHeight: 280, chatWidth: 380 };
  if (name === 'terminal') return { sidebarWidth: 240, terminalHeight: Math.max(120, Math.min(height - 200, Math.round(height * 0.55))), chatWidth: 380, terminalOpen: true };
  return null;
}
