// The menus a smoke run saw instead of drawing them (main.js's popup). Its own module, so the app
// can record them without loading the smoke harness on every launch (HOU-ARCH-002).

/** @type {string[][]} */
export const smokeMenus = [];

/** Labels a smoke run picks, in order: the next menu clicks its first item that starts with the first of them. */
/** @type {string[]} */
export const smokePicks = [];

/** The message boxes it saw instead (their message), each answered with its last button. */
/** @type {string[]} */
export const smokeDialogs = [];

/**
 * A smoke run's stand-in for a native menu: records its items (label or role, a disabled one
 * marked), clicks the next pick if one matches, and closes it at once instead of drawing a menu
 * nothing could click.
 * @param {Electron.MenuItemConstructorOptions[]} template
 * @param {() => void} [closed]
 */
export function smokeMenu(template, closed) {
  smokeMenus.push(template.map((i) => (i.type === 'separator' ? '-' : `${i.label ?? i.role}${i.enabled === false ? ' (off)' : ''}`)));
  const pick = smokePicks.length ? smokePicks.shift() : undefined;
  const item = pick === undefined ? undefined : template.find((i) => i.label?.startsWith(pick));
  if (item?.click) /** @type {any} */ (item.click)();
  closed?.();
}
