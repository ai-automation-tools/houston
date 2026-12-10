// Secrets by shape: the patterns the Core's transcripts redact with (transcripts.js), and the
// app's terminal_read and run_status. No imports, so the app can use it without loading the Core.

/** How many secrets a session's transcript remembers to catch their wrapped pieces. */
const SEEN_MAX = 200;

/** @type {[string, RegExp, (m: string, ...g: string[]) => string][]} */
const SECRETS = [
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}/g, () => '[REDACTED:anthropic-key]'],
  ['openai-key', /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, () => '[REDACTED:openai-key]'],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})/g, () => '[REDACTED:github-token]'],
  ['stripe-key', /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, () => '[REDACTED:stripe-key]'],
  ['npm-token', /\bnpm_[A-Za-z0-9]{36}\b/g, () => '[REDACTED:npm-token]'],
  ['huggingface-token', /\bhf_[A-Za-z0-9]{30,}/g, () => '[REDACTED:huggingface-token]'],
  ['pypi-token', /\bpypi-[A-Za-z0-9_-]{50,}/g, () => '[REDACTED:pypi-token]'],
  ['gitlab-token', /\bglpat-[A-Za-z0-9_-]{20,}/g, () => '[REDACTED:gitlab-token]'],
  ['sendgrid-key', /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, () => '[REDACTED:sendgrid-key]'],
  ['google-oauth', /\bya29\.[A-Za-z0-9_-]{20,}/g, () => '[REDACTED:google-oauth]'],
  ['slack-token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, () => '[REDACTED:slack-token]'],
  ['aws-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => '[REDACTED:aws-key]'],
  ['google-key', /\bAIza[0-9A-Za-z_-]{35}/g, () => '[REDACTED:google-key]'],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, () => '[REDACTED:jwt]'],
  ['auth-header', /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{16,}/gi, (_m, scheme) => `${scheme} [REDACTED:credential]`],
  // user:password@ in a URL; the user name stays.
  ['url-password', /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}@/gi, (_m, head) => `${head}[REDACTED:password]@`],
  ['cookie', /\b((?:Set-)?Cookie:\s*)[^\r\n]+/gi, (_m, head) => `${head}[REDACTED:cookie]`],
  // NAME=value and NAME: value where the name says it's a secret; the name stays readable.
  ['named-secret', /\b((?:[A-Za-z_][A-Za-z0-9_.-]*)?(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|AUTH|CREDENTIALS?))(["']?\s*[=:]\s*["']?)(?!\[REDACTED)[^\s"',;]{6,}/gi, (_m, name, sep) => `${name}${sep}[REDACTED:secret]`],
];
/** A variable or header name that says its value is a credential. */
export const SECRET_NAME = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|PWD|AUTH|AUTHORIZATION|CREDENTIALS?)$/i;
/** A vault reference (`secret:<name>`, or `Bearer secret:<name>` in a header) is a name, not a value. */
export const VAULT_REF = /^(Bearer )?secret:[a-z0-9][a-z0-9_-]{0,62}$/;
export const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
export const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY-----/;

/**
 * One line with every secret it holds replaced by a marker.
 * ponytail: patterns for well-known key formats and NAME=value; a secret with no telltale shape
 * gets through by shape; `exact` (the vault's redact) replaces every stored vault value too.
 * A secret wrapped before it was ever seen whole still splits past the patterns.
 * @param {string} line
 * @param {Map<string, string>} [seen] gets each secret found, with its marker, for redactEdges on later lines
 */
export function redact(line, seen) {
  let out = line;
  for (const [kind, re, to] of SECRETS) {
    out = out.replace(re, /** @type {any} */ ((/** @type {string} */ m, /** @type {string[]} */ ...g) => {
      if (seen && seen.size < SEEN_MAX) seen.set(m, `[REDACTED:${kind}]`);
      return /** @type {any} */ (to)(m, ...g);
    }));
  }
  return out;
}

/**
 * Plain text with every secret redact() finds replaced, and each private key block, however
 * many lines, as one `[REDACTED:private-key]` (to the end of the text if it never closes).
 * @param {string} text
 */
export function redactText(text) {
  const pem = new RegExp(`${PEM_BEGIN.source}[\\s\\S]*?(?:${PEM_END.source}|$)`, 'g');
  return text.replace(pem, '[REDACTED:private-key]').split('\n').map((l) => redact(l)).join('\n');
}

/**
 * A JSON value with redactText() applied to every string in it, keys left as they are: a saved
 * chat conversation (HOU-AIMCP-004), anything whose strings could hold a pasted credential.
 * @template T @param {T} value @returns {T}
 */
export function redactDeep(value) {
  return JSON.parse(JSON.stringify(value), (_k, v) => (typeof v === 'string' ? redactText(v) : v));
}
