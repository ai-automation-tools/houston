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
