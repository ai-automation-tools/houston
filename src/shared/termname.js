// A terminal tab's own name, typed in place (double-click its title, or Rename on its menu).

export const TERM_NAME_MAX = 40;

/**
 * The name to show, or '' to go back to the shell's own title: one line, no control or
 * invisible characters, spaces collapsed, at most TERM_NAME_MAX characters.
 * @param {unknown} raw
 */
export function termName(raw) {
  if (typeof raw !== 'string') return '';
  return [...raw.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, TERM_NAME_MAX).join('').trim();
}
