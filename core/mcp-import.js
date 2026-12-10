// `npm run ctl -- mcp.import from=<.mcp.json or ~/.claude.json>` (HOU-AIMCP-009): turn another MCP
// client's server list into proposed mcp.add registrations, for ctl to ask about one at a time.
// Pure: no Core, no disk. Every env value and header becomes a secret: reference, because a value
// read from a config file can't be told apart from a credential; ctl prints the secret.set lines to
// run, and no value is ever echoed.

import path from 'node:path';
import { quote } from './backends.js';
import { SERVER_NAME } from './gateway.js';

/**
 * @typedef {{ name: string, from: string }} SecretToSet  name: the vault name; from: the env key or header it came from
 * @typedef {{ name: string, spec?: Record<string, unknown>, secrets: SecretToSet[], skip?: string }} Proposal
 */

/** A vault name from a server and a key: lower-case, the vault's characters only. @param {string} server @param {string} key */
const secretName = (server, key) => `${server}-${key}`.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 63);

/**
 * @param {unknown} config the parsed file: `{ mcpServers: { name: { command, args, env } | { type, url, headers } } }`
 * @param {string[]} [only] just these server names
 * @returns {Proposal[]}
 */
export function importPlan(config, only = []) {
  const servers = /** @type {any} */ (config)?.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw new Error('no mcpServers object in that file');
  return Object.entries(servers)
    .filter(([n]) => !only.length || only.includes(n))
    .map(([raw, s]) => {
      const name = raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 40);
      /** @type {SecretToSet[]} */
      const secrets = [];
      if (!SERVER_NAME.test(name)) return { name: raw, secrets, skip: 'its name has no letters or digits Houston can use' };
      if (!s || typeof s !== 'object') return { name, secrets, skip: 'not a server entry' };
      /** @param {Record<string, unknown>} vars @param {boolean} bearer */
      const refs = (vars, bearer) => Object.fromEntries(Object.entries(vars ?? {}).map(([k, v]) => {
        const sn = secretName(name, k);
        secrets.push({ name: sn, from: k });
        return [k, bearer && /^Bearer /i.test(String(v)) ? `Bearer secret:${sn}` : `secret:${sn}`];
      }));
      if (s.url || s.type === 'http' || s.type === 'sse') {
        let u;
        try { u = new URL(String(s.url)); } catch { return { name, secrets, skip: 'its url is not a URL' }; }
        if (s.type === 'sse') return { name, secrets, skip: 'an SSE server: not supported (Streamable HTTP answering with JSON only)' };
        if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return { name, secrets, skip: `${u.origin} is not on loopback: remote servers are not supported yet (docs/INTEROP.md)` };
        return { name, secrets, spec: { name, transport: 'http', url: u.href, env: refs(s.headers, true) } };
      }
      if (typeof s.command !== 'string' || !s.command.trim()) return { name, secrets, skip: 'no command and no url' };
      const args = Array.isArray(s.args) ? s.args.map(String) : [];
      // An absolute program's folder is the one we know it needs; npx and friends need theirs added by hand.
      const pathDirs = path.win32.isAbsolute(s.command) ? [path.win32.dirname(s.command)] : [];
      return { name, secrets, spec: { name, transport: 'container', command: [s.command, ...args].map(quote).join(' '), env: refs(s.env, false), pathDirs } };
    });
}
