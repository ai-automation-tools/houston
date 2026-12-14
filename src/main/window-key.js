// The window's pairing key for the Core (HOU-SEC-004, core/control.js): 32 random bytes, made once
// and kept sealed by Windows (Electron safeStorage, DPAPI) in this app's own profile, never in the
// Core's data folder, so a program that reads that folder still can't answer an approval.

import crypto from 'node:crypto';
import fs from 'node:fs';

/**
 * @param {{ file: string, storage: Pick<Electron.SafeStorage, 'isAsyncEncryptionAvailable' | 'encryptStringAsync' | 'decryptStringAsync'> }} o
 * @returns {() => Promise<string | undefined>} the key, read or made at the first call; undefined when Windows can't seal it
 */
export function windowKeyLoader({ file, storage }) {
  /** @type {Promise<string | undefined> | undefined} */
  let key;
  const load = async () => {
    if (!(await storage.isAsyncEncryptionAvailable())) return undefined;
    let sealed;
    try { sealed = fs.readFileSync(file); } catch (e) { if (/** @type {any} */ (e).code !== 'ENOENT') throw e; }
    if (sealed) {
      // A key that won't open throws: making a new one would unpair this window from the Core.
      const { result, shouldReEncrypt } = await storage.decryptStringAsync(sealed);
      if (shouldReEncrypt) fs.writeFileSync(file, await storage.encryptStringAsync(result));
      return result;
    }
    const made = crypto.randomBytes(32).toString('base64url');
    fs.writeFileSync(file, await storage.encryptStringAsync(made), { flag: 'wx' });
    return made;
  };
  // A failure is retried at the next call, not kept.
  return () => (key ??= load().catch((e) => { key = undefined; throw e; }));
}
