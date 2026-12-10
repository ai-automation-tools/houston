// The one-time import of a separate Project Hub into a profile (ADR-005, Milestone E3): its
// hub.config.json (all but the server's own keys), the projects beside it and its favorites,
// each checked with Hub's own loaders as the worker will load them. It goes only over a
// profile config with no folders and no projects (the empty one a new profile starts with);
// the config is written last, so a failed import leaves the profile as it was. src/main/hub.js calls this with the
// file the user picked in Windows' own dialog and the profile's config path.

import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, loadProjectConfig, projectsDir } from './scan.mjs';
import { cleanTree } from './webmarks.mjs';
import { importedConfig, parseHubJson, projectFolder } from '../../shared/hubimport.js';

/**
 * @param {string} from a separate Hub's hub.config.json
 * @param {string} target the profile's projecthub/config/hub.config.json: missing, or with no folders and no projects
 * @returns {Promise<{ folders: number, projects: number, favorites: boolean }>}
 */
export async function importHubConfig(from, target) {
  if (hasOwnHub(target)) throw new Error('This profile already has its own Project Hub folders.');
  const read = (/** @type {string} */ file) => parseHubJson(fs.readFileSync(file, 'utf8'));
  const config = importedConfig(read(from));
  const configDir = path.dirname(target);
  fs.mkdirSync(configDir, { recursive: true });
  const staged = `${target}.import`;
  fs.writeFileSync(staged, JSON.stringify(config, null, 2) + '\n');
  try {
    const loaded = loadConfig(staged);
    // Hub's projects live in projects/ beside its config's folder; the profile's do too.
    const srcProjects = projectsDir(path.dirname(path.dirname(from)));
    const dstProjects = path.join(path.dirname(configDir), 'projects');
    let projects = 0;
    /** @type {fs.Dirent[]} */
    let entries = [];
    try { entries = fs.readdirSync(srcProjects, { withFileTypes: true }); } catch { /* a Hub with no projects */ }
    for (const e of entries.filter((d) => d.isDirectory())) {
      const name = projectFolder(e.name);
      const file = path.join(srcProjects, e.name, 'hub.config.json');
      if (!name || !fs.existsSync(file)) continue;
      loadProjectConfig(file);
      fs.mkdirSync(path.join(dstProjects, name), { recursive: true });
      fs.copyFileSync(file, path.join(dstProjects, name, 'hub.config.json'));
      projects++;
    }
    let favorites = false;
    const favFile = path.join(path.dirname(from), 'favorites.json');
    if (fs.existsSync(favFile)) {
      const roots = cleanTree(read(favFile));
      if (roots) {
        fs.writeFileSync(path.join(configDir, 'favorites.json'), JSON.stringify(roots, null, 1));
        favorites = true;
      }
    }
    fs.renameSync(staged, target);
    return { folders: loaded.sharedRoots.length, projects, favorites };
  } catch (err) {
    fs.rmSync(staged, { force: true });
    throw err;
  }
}

/**
 * Whether the profile's config already holds folders or the profile has projects: an import
 * would replace them. A config that can't be read counts as one, so it is never overwritten.
 * @param {string} target
 */
export function hasOwnHub(target) {
  if (!fs.existsSync(target)) return false;
  try {
    const j = /** @type {any} */ (parseHubJson(fs.readFileSync(target, 'utf8')));
    if (Array.isArray(j?.sharedRoots) && j.sharedRoots.length) return true;
  } catch {
    return true;
  }
  try {
    return fs.readdirSync(projectsDir(path.dirname(path.dirname(target))), { withFileTypes: true }).some((d) => d.isDirectory());
  } catch {
    return false;
  }
}
