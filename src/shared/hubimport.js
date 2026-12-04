// Bringing a separate Project Hub's config into the profile, once (ADR-005, Milestone E3):
// its folders, base, scan depth, folder icons, projects and favorites. Pure; src/main/hub.js
// reads the files the user picked and writes what these return.

/** Keys only Hub's own server read: its port, the hosts it answered to and the pages that could frame it. Not carried (ADR-005). */
export const SERVER_KEYS = ['port', 'allowedHosts', 'frameAncestors'];

/**
 * JSON text as Hub wrote it (a byte-order mark allowed).
 * @param {string} text
 * @returns {unknown}
 */
export function parseHubJson(text) {
  return JSON.parse(String(text).replace(/^﻿/, ''));
}

/**
 * Hub's hub.config.json as the profile's: every key but the server's own. The scanner checks
 * the rest when it loads it (loadConfig in src/main/projecthub/scan.mjs).
 * @param {unknown} json
 * @returns {Record<string, unknown>}
 */
export function importedConfig(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error("That isn't a Project Hub config");
  const out = Object.fromEntries(Object.entries(json).filter(([k]) => !SERVER_KEYS.includes(k)));
  if (typeof out.base !== 'string' || !out.base.trim()) throw new Error("That config has no base folder, so it isn't Project Hub's hub.config.json");
  return out;
}

/**
 * A project folder's name to copy into the profile's projects folder: a plain folder name,
 * nothing that could leave it, or null.
 * @param {unknown} name
 * @returns {string | null}
 */
export function projectFolder(name) {
  if (typeof name !== 'string' || name === '.' || name === '..' || name.length > 100) return null;
  return /^[^\\/:*?"<>|\u0000-\u001f]+$/.test(name) && !/[. ]$/.test(name) ? name : null;
}
