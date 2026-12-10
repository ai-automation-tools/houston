// Accessible names for status a sighted user reads from a colour or a badge (audit HOU-UX-008).

/** The Connections dot's name: what the colour says. @param {{ ok: boolean, state?: string }} h hub.health's answer */
export const hubLabel = (h) => `Connections: Project Hub ${h.ok ? 'ready' : `not ready (${h.state ?? 'unknown'})`}`;

/**
 * A sidebar tab's name with its badge folded in: "Cron, 3 tasks failed".
 * @param {string} name @param {number} count @param {string} one what one of them is, e.g. "task failed" @param {string} many
 */
export const tabLabel = (name, count, one, many) => (count > 0 ? `${name}, ${count} ${count === 1 ? one : many}` : name);

/** A two-click button's name while it waits for the second click. @param {string} title what the button does */
export const armedLabel = (title) => `Press again to confirm: ${title}`;

/** A log row's decision in words, for the glyph a screen reader can't read. @param {string} result */
export const resultWord = (result) => ({ allow: 'Allowed', deny: 'Denied', ask: 'Asked' })[result] ?? '';
