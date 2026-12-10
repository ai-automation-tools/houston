// settings.json in the app's userData folder: the few things that differ from one
// machine to the next. Missing or broken values fall back to neutral defaults, so a
// fresh install needs no file at all. Pure; src/main/store.js reads the file.

export const MAX_LINKS = 12;
export const MAX_LABEL = 40;

/** @typedef {{ quickLinks: { label: string, url: string }[], newsSources: { label: string, url: string }[], feedIndex: string | null }} Settings */

/**
 * A News source: an http(s) feed or Markdown address, or an absolute path to a local
 * `.md` file (only settings.json can name one; the renderer never does). Null otherwise.
 * @param {unknown} value
 */
export function newsSource(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (/^[a-z]:[\\/][^\0]*\.md$/i.test(v) && !/(^|[\\/])\.\.([\\/]|$)/.test(v)) return v;
  // Not httpUrl(): a feed's trailing slash can matter.
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * An http(s) URL with no trailing slash, or null.
 * @param {unknown} value
 */
export function httpUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/**
 * The Feed's index.json (H6): a local file a scheduled job writes; an absolute path to a .json, no `..`. Null otherwise.
 * @param {unknown} value
 */
export function feedPath(value) {
  const f = typeof value === 'string' ? value.trim() : '';
  return /^[a-z]:[\\/][^\0]*\.json$/i.test(f) && !/(^|[\\/])\.\.([\\/]|$)/.test(f) ? f : null;
}

/**
 * @param {unknown} raw the parsed file, or anything else
 * @returns {Settings}
 */
export function settingsFrom(raw) {
  const d = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  /** @type {{ label: string, url: string }[]} */
  const quickLinks = [];
  for (const l of Array.isArray(d.quickLinks) ? d.quickLinks : []) {
    const url = httpUrl(l?.url);
    const label = typeof l?.label === 'string' ? l.label.trim().slice(0, MAX_LABEL) : '';
    if (url && label) quickLinks.push({ label, url });
    if (quickLinks.length === MAX_LINKS) break;
  }
  /** @type {{ label: string, url: string }[]} */
  const newsSources = [];
  for (const n of Array.isArray(d.newsSources) ? d.newsSources : []) {
    const url = newsSource(n?.url);
    const label = typeof n?.label === 'string' ? n.label.trim().slice(0, MAX_LABEL) : '';
    if (url && label) newsSources.push({ label, url });
    if (newsSources.length === MAX_LINKS) break;
  }
  const feedIndex = feedPath(d.feedIndex);
  return {
    newsSources,
    feedIndex,
    quickLinks: quickLinks.length ? quickLinks : [{ label: 'Chrome Web Store', url: 'https://chromewebstore.google.com' }],
  };
}
