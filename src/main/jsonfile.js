// Reading one of the app's JSON files. A missing file is the fallback; an unreadable one is set
// aside as <name>.bad-<time> before the fallback is used, so the next save can't overwrite the
// only copy of someone's workspaces or bookmarks (HOU-QUALITY-001). No Electron here, so a test
// can run it.

import fs from 'node:fs';

/**
 * @param {string} file
 * @param {unknown} fallback
 * @param {(err: Error, keptAs: string | null) => void} [onBad] told once per unreadable file
 * @returns {any}
 */
export function readJsonFile(file, fallback, onBad = () => {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') onBad(/** @type {Error} */ (e), null);
    return fallback;
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    const keptAs = `${file}.bad-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try { fs.renameSync(file, keptAs); } catch { onBad(/** @type {Error} */ (e), null); return fallback; }
    onBad(/** @type {Error} */ (e), keptAs);
    return fallback;
  }
}
