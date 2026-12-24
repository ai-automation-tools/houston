// The ARIA tab and tree patterns' keys (audit HOU-UX-004, HOU-UX-006): where focus goes on `key`.

/**
 * @param {string} key KeyboardEvent.key
 * @param {number} i the focused tab's index
 * @param {number} n how many tabs can take focus
 * @returns {number | null} the tab to focus, or null for a key the strip doesn't handle
 */
export function rovingIndex(key, i, n) {
  if (n <= 0) return null;
  if (key === 'ArrowRight') return (i + 1) % n;
  if (key === 'ArrowLeft') return (i - 1 + n) % n;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  return null;
}

/**
 * In a tree, from shown row `i`: Up, Down, Home and End move over the rows; Right goes into an open
 * row's first child, and Left from a closed row or a leaf to its parent (opening and closing a row
 * is the row's own).
 * @param {string} key KeyboardEvent.key
 * @param {number} i the focused row's index
 * @param {{ level: number, open: boolean }[]} rows the rows showing, top to bottom
 * @returns {number | null} the row to focus, or null to stay
 */
export function treeIndex(key, i, rows) {
  const at = rows[i];
  if (!at) return null;
  let to = -1;
  if (key === 'ArrowDown') to = i + 1;
  if (key === 'ArrowUp') to = i - 1;
  if (key === 'Home') to = 0;
  if (key === 'End') to = rows.length - 1;
  if (key === 'ArrowRight' && at.open && rows[i + 1]?.level > at.level) to = i + 1;
  if (key === 'ArrowLeft' && !at.open) to = rows.findLastIndex((r, j) => j < i && r.level < at.level);
  return rows[to] ? to : null;
}
