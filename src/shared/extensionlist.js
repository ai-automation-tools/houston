// The Chrome extensions Houston supports (D-02, audit 2026-12-09). Only these install from the
// Web Store or load at start: an extension runs in every browse tab, and the shell view runs
// unsandboxed so its toolbar can host them. Add one with a PR that says why. MV3 ad blockers
// (AdBlock) aren't here: they need declarativeNetRequest, which Houston lacks, and its own
// blocker covers ads and trackers.

/** @type {ReadonlyMap<string, string>} Web Store id → name */
export const SUPPORTED_EXTENSIONS = new Map([
  ['hdokiejnpimakedhajhdlcegeplioahd', 'LastPass'],
  ['chhjbpecpncaggjpdakmflnfcopglcmi', 'Rakuten'],
]);

/**
 * The loaded extensions that aren't on the list.
 * @template {{ id: string }} E
 * @param {E[]} loaded
 * @returns {E[]}
 */
export const unsupportedExtensions = (loaded) => loaded.filter((e) => !SUPPORTED_EXTENSIONS.has(e.id));

/**
 * What an extension's manifest lets it do, as one sorted list: its API permissions, the sites
 * it may reach (host_permissions, and MV2's hosts in permissions) and the pages its content
 * scripts run in. Optional permissions are left out: Chrome asks for those when they're used.
 * @param {any} manifest
 * @returns {string[]}
 */
export function extensionPermissions(manifest) {
  const list = [
    ...(Array.isArray(manifest?.permissions) ? manifest.permissions : []),
    ...(Array.isArray(manifest?.host_permissions) ? manifest.host_permissions : []),
    ...(Array.isArray(manifest?.content_scripts) ? manifest.content_scripts.flatMap((/** @type {any} */ c) => (Array.isArray(c?.matches) ? c.matches : [])) : []),
  ].filter((p) => typeof p === 'string');
  return [...new Set(list)].toSorted();
}

/** What `now` asks for that `was` didn't. @param {string[]} was @param {string[]} now */
export const addedPermissions = (was, now) => now.filter((p) => !was.includes(p));

/**
 * The permissions, in words a person can weigh: every site first, then the rest.
 * @param {string[]} perms
 */
export function permissionText(perms) {
  const all = perms.filter((p) => p === '<all_urls>' || /^\*:\/\/\*\/\*$|^https?:\/\/\*\/\*$/.test(p));
  const sites = perms.filter((p) => !all.includes(p) && /:\/\//.test(p));
  const apis = perms.filter((p) => !all.includes(p) && !sites.includes(p));
  return [
    ...(all.length ? ['Read and change every site you visit'] : []),
    ...(sites.length ? [`Read and change ${sites.join(', ')}`] : []),
    ...(apis.length ? [`Use: ${apis.join(', ')}`] : []),
  ].join('\n') || 'No special permissions';
}
