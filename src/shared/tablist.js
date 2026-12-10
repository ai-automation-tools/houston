// The ARIA tab pattern's keys (audit HOU-UX-004): where focus goes from tab `i` of `n` on `key`.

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
