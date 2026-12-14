// The window's side of profiles (H5): which one is active, where its files and browser storage
// live, and what the 🧭 menu offers. The Core owns the list (profile.list); the window keeps
// only which one it runs as, in profile.json. Switching relaunches the app, so every file, the
// browser partition and every Core query start over in the new profile. No Node imports: the
// browser demo loads it too.

export const DEFAULT_PROFILE = 'default';
export const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** @param {unknown} v @returns {string} */
export function profileId(v) {
  if (typeof v !== 'string' || !PROFILE_ID.test(v)) throw new Error('a profile id is lower-case letters, digits, - and _, up to 40');
  return v;
}

/** The active profile from profile.json's contents; the default for anything else. @param {unknown} json */
export function activeFrom(json) {
  const a = json && typeof json === 'object' ? /** @type {any} */ (json).active : undefined;
  return typeof a === 'string' && PROFILE_ID.test(a) ? a : DEFAULT_PROFILE;
}

/**
 * Where a profile's window files live, as path parts under the app's userData folder. The
 * default's are where they always were, so nothing moves.
 * @param {string} id
 */
export const profileParts = (id) => (id === DEFAULT_PROFILE ? [] : ['profiles', profileId(id)]);

/** The browser storage (cookies, sign-ins, cache) for a profile: never shared with another. @param {string} id */
export const browsePartition = (id) => (id === DEFAULT_PROFILE ? 'persist:browse' : `persist:browse-${profileId(id)}`);

/**
 * The profiles the 🧭 menu lists, the active one marked. When the Core is down its list is
 * empty, and the active one still shows.
 * @param {{ id: string, displayName: string, preset?: string | null }[]} list
 * @param {string} active
 */
export function profileRows(list, active) {
  const all = list.some((p) => p.id === active) ? list : [{ id: active, displayName: active }, ...list];
  return all.map((p) => ({ id: p.id, name: p.displayName, active: p.id === active, quarantine: p.preset === 'quarantine' }));
}

/** What a quarantine profile holds to, where the 🧭 menu lists it (HOU-UX-012; core/README.md, The quarantine preset). */
export const QUARANTINE_NOTE = 'Trial profile: no secrets, one host per network grant, servers run in their own container';

/**
 * The confirm before switching profiles relaunches Houston, or null when nothing would close
 * (HOU-UX-012). Agent sessions run in the Core, so they carry on in their own profile.
 * @param {{ name: string, terminals: number, devServers: number }} p
 * @returns {{ message: string, detail: string } | null}
 */
export function switchWarning({ name, terminals, devServers }) {
  const closing = [terminals && `${terminals} terminal${terminals === 1 ? '' : 's'}`, devServers && `${devServers} dev server${devServers === 1 ? '' : 's'}`].filter(Boolean);
  if (!closing.length) return null;
  return {
    message: `Switch to "${name}"?`,
    detail: `Houston restarts in that profile, and ${closing.join(' and ')} open now will close. Agent sessions keep running in their own profile.`,
  };
}

/**
 * A new profile from what the window's New profile dialog says (HOU-UX-001): an id made from the
 * name, kept apart from the ones taken, and the quarantine preset when asked for. The Core checks it again.
 * @param {{ name?: unknown, quarantine?: unknown }} input
 * @param {string[]} taken the ids profile.list gave
 * @returns {{ id: string, displayName: string, preset: 'quarantine' | null }}
 * @throws {Error} a name the dialog shows next to the field
 */
export function newProfileSpec({ name, quarantine } = {}, taken = []) {
  const displayName = typeof name === 'string' ? name.trim() : '';
  if (!displayName) throw new Error('Give the profile a name.');
  if (displayName.length > 80) throw new Error('A profile name is at most 80 characters.');
  const base = displayName.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 36).replace(/[-_]+$/, '') || 'profile';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return { id: profileId(id), displayName, preset: quarantine === true ? 'quarantine' : null };
}
