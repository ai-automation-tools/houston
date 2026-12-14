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
