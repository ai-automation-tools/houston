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
