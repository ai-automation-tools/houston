// Backend adapter manifests: how the Core starts an agent CLI inside a container (ADR-004).
//
// Each identity gets its own home for its CLI, under the agents folder beside the Core's data
// folder, and signs in there once. The operator's own `~/.claude` and `~/.codex` are never
// granted: besides the sign-in they hold the operator's MCP list, with tokens in its env
// blocks, hooks and history. A fresh home also means the CLI starts with no MCP servers, so
// the manifest doesn't have to replace the list (S3: Codex's `-c mcp_servers={}` merges, it
// doesn't replace, checked 2026-11-12 with `codex mcp list`). Codex's session settings go in a
// profile file of the session's own beside its sign-in (`-p`, sessionProfile), not on its command line.
//
// The CLI's own permission prompts stay on as the CLI's UX; the container is the boundary. An
// unattended run (a standing grant's prompt, `headless`) turns them off, since nobody can answer.
// Network needs are declared, not granted: the identity still needs a `net:` grant for each.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export class BackendError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'BackendError';
  }
}

/**
 * @typedef {{ home: string, appData: string, PATH: string }} Where  the operator's folders
 *
 * @typedef {object} Manifest
 * @property {string} displayName
 * @property {(w: Where) => string[]} programs  the CLI's native program, first one found wins: its own installer's
 *   place, npm's global folder, then each PATH folder (where winget links it), a link followed to its file (findProgram).
 *   Native, not a Node wrapper: Node won't start a script under the denied profile (S3).
 * @property {'file' | 'folder'} read  what of the program the container may read
 * @property {string} homeVar  the variable that points the CLI at its config folder
 * @property {string[]} args
 * @property {Record<string, string>} env
 * @property {boolean} gitBash  Claude Code on Windows runs its shell commands in Git Bash
 * @property {string[]} hosts  `host:port` it talks to; each needs a net: connect grant
 * @property {string} signIn
 * @property {{ args: string[], flags: string[] }[]} contract  the help commands to read and the flags each must list: what
 *   the arguments above and below rely on, so a CLI update that drops one shows before a run fails on it (HOU-AIMCP-003)
 * @property {(prompt: string) => string[]} [headless]  the arguments for one unattended run of a prompt (a standing
 *   grant's, H4), last on the command line, after the gateway's: no prompts of the CLI's own, since nobody is there
 *   to answer them; the container and the identity's grants are the boundary (ADR-004). A backend without it can't
 *   run unattended.
 * @property {{ api: 'chat' | 'responses' | 'messages', args: (url: string, model: string) => string[], env: (url: string, model: string, token: string) => Record<string, string> }} [localModel]
 *   how it uses a local runtime (runtimes.js, H6): the API it speaks, and the arguments and variables that point it at
 *   the session's relay `url` (ending /v1) with `model`; the session's token is its key
 * @property {(s: { mcpUrl: string | null, runtimeUrl: string | null }) => string} [profile]  settings for one session,
 *   as a TOML file in its home that the CLI layers over its own config (sessionProfile): the gateway's `mcpUrl` and the
 *   relay's `runtimeUrl` when the session has them. Never a secret: the token stays in HOUSTON_MCP_TOKEN
 */

/** The PATH's absolute folders, in order. @param {Where} w */
const pathFolders = (w) => w.PATH.split(';').map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => path.win32.isAbsolute(d));
/** Codex's native program under an npm folder, for each Windows architecture. @param {string} npmDir */
const codexUnder = (npmDir) => ['x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc'].map((t) => path.win32.join(
  npmDir, 'node_modules', '@openai', 'codex', 'node_modules', '@openai', `codex-win32-${t.startsWith('x86') ? 'x64' : 'arm64'}`, 'vendor', t, 'bin', 'codex.exe'));
/** Claude Code's native program under an npm folder: npm 2.x installs bin\claude.exe, not a Node script. @param {string} npmDir */
const claudeUnder = (npmDir) => [path.win32.join(npmDir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe')];

/** @type {Record<string, Manifest>} */
export const BACKENDS = {
  'claude-code': {
    displayName: 'Claude Code',
    programs: (w) => [path.win32.join(w.home, '.local', 'bin', 'claude.exe'), ...claudeUnder(path.win32.join(w.appData, 'npm')),
      ...pathFolders(w).flatMap((d) => [path.win32.join(d, 'claude.exe'), ...claudeUnder(d)])],
    read: 'file',
    homeVar: 'CLAUDE_CONFIG_DIR',
    // Only servers from --mcp-config, which is the session's gateway (gatewayArgs): a workspace .mcp.json adds nothing.
    args: ['--strict-mcp-config'],
    // No telemetry, error reports or self-update (its program is read-only anyway).
    env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' },
    gitBash: true,
    // The model, and the sign-in's token exchange and refresh. The sign-in page itself opens in the operator's browser.
    hosts: ['api.anthropic.com:443', 'platform.claude.com:443'],
    signIn: 'Run /login in the session and paste the code from the browser.',
    contract: [{ args: ['--help'], flags: ['--strict-mcp-config', '--mcp-config', '--settings', '--print', '--dangerously-skip-permissions'] }],
    // Print mode, one prompt and out; its permission prompts off (the operator's choice, 2026-11-13).
    headless: (prompt) => ['-p', prompt, '--dangerously-skip-permissions'],
    // Anthropic's Messages API at the runtime (Ollama 0.14 and later serve it); the token as its key.
    localModel: {
      api: 'messages', args: () => [],
      env: (url, model, token) => ({ ANTHROPIC_BASE_URL: url.replace(/\/v1$/, ''), ANTHROPIC_AUTH_TOKEN: token, ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model }),
    },
  },
  codex: {
    displayName: 'Codex',
    programs: (w) => [...codexUnder(path.win32.join(w.appData, 'npm')), ...pathFolders(w).flatMap((d) => [path.win32.join(d, 'codex.exe'), ...codexUnder(d)])],
    // Its folder: codex.exe starts codex-code-mode-host.exe beside it.
    read: 'folder',
    homeVar: 'CODEX_HOME',
    // Codex's own Windows sandbox can't be set up inside a container; the container is the sandbox. Approvals stay at its default.
    // Its other settings are the session's profile file (below): `-c` is deprecated since 0.175.0.
    args: ['--sandbox', 'danger-full-access'],
    env: {},
    gitBash: false,
    // ChatGPT sign-in (chatgpt.com, auth.openai.com) or an API key (api.openai.com).
    hosts: ['chatgpt.com:443', 'auth.openai.com:443', 'api.openai.com:443'],
    signIn: 'Choose device sign-in in the session (or run `codex login --device-auth`) and enter the code in the browser.',
    // The profile file's keys aren't in its help; a change there shows as the gateway missing in a session.
    contract: [{ args: ['--help'], flags: ['--sandbox', '--profile', '--model'] }, { args: ['exec', '--help'], flags: ['--skip-git-repo-check'] }],
    // exec: one prompt and out, never asking (its approval policy is "never"); the options before it carry over, the
    // sandbox among them. A workspace needn't be a git repo; `--` so a prompt starting with - is still the prompt.
    headless: (prompt) => ['exec', '--skip-git-repo-check', '--', prompt],
    // The provider is in the session's profile (below); Codex speaks only the Responses API now (`wire_api = "chat"` is refused).
    localModel: { api: 'responses', args: (url, model) => ['-m', model], env: () => ({}) },
    profile: ({ mcpUrl, runtimeUrl }) => [
      // No update check (GitHub) or analytics: the first contained start reached for both and was denied.
      'check_for_update_on_startup = false',
      // A provider of its own for the session, keyed by the session's token.
      ...(runtimeUrl ? ['model_provider = "houston-local"'] : []),
      '', '[analytics]', 'enabled = false',
      // The tool timeout covers an approval card's two minutes.
      ...(mcpUrl ? ['', '[mcp_servers.houston]', `url = ${tomlString(mcpUrl)}`, 'bearer_token_env_var = "HOUSTON_MCP_TOKEN"', 'tool_timeout_sec = 300'] : []),
      ...(runtimeUrl ? ['', '[model_providers.houston-local]', 'name = "Houston local runtime"', `base_url = ${tomlString(runtimeUrl)}`,
        'env_key = "HOUSTON_MCP_TOKEN"', 'wire_api = "responses"'] : []),
      '',
    ].join('\n'),
  },
};

/** A TOML basic string: JSON's escapes are TOML's. @param {string} s */
const tomlString = (s) => JSON.stringify(s);

/** The flags a contract wants that the help texts don't list, in order. @param {Manifest['contract']} contract @param {string[]} helps one per entry */
export const contractMissing = (contract, helps) =>
  contract.flatMap((c, i) => c.flags.filter((f) => !new RegExp(`(^|[\\s,])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s,=<\\[]|$)`, 'm').test(helps[i] ?? '')));

/** The first x.y.z in a --version line. @param {string} text */
export const parseVersion = (text) => text.match(/\d+\.\d+\.\d+/)?.[0] ?? null;

/** @param {string} file @param {string[]} args @returns {Promise<string>} what it printed, both streams */
const runHelp = (file, args) => new Promise((resolve, reject) => {
  execFile(file, args, { timeout: 20_000, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
    // Some CLIs print help to stderr or exit non-zero after it; the text is what counts.
    const out = `${stdout}${stderr}`;
    if (err && !out.trim()) reject(err); else resolve(out);
  });
});

/** @typedef {{ name: string, ok: boolean, program: string | null, version: string | null, missing: string[], error?: string, checkedAt: string }} BackendCheck */

/** Checks by program file and its modification time: a CLI update is a new key. @type {Map<string, BackendCheck>} */
const checks = new Map();

/**
 * Read a backend's version and its help on the host, and say which contract flags are missing.
 * Runs `--version` and `--help` only, never a prompt. Cached until the program file changes.
 * `ok` is false only for a known break (a missing flag) or no program; a check that couldn't run says so in `error`.
 * @param {string} name a key of BACKENDS
 * @param {Where} where
 * @param {{ isFile?: (p: string) => boolean, run?: (file: string, args: string[]) => Promise<string>, stamp?: (p: string) => string, now?: () => Date }} [opts]
 * @returns {Promise<BackendCheck>}
 */
export async function checkBackend(name, where, { isFile = exists, run = runHelp, stamp = (p) => String(fs.statSync(p).mtimeMs), now = () => new Date() } = {}) {
  const m = Object.hasOwn(BACKENDS, name) ? BACKENDS[name] : null;
  if (!m) throw new BackendError(`unknown backend '${name}'; one of ${Object.keys(BACKENDS).join(', ')}`);
  const program = findProgram(m, where, isFile);
  if (!program) return { name, ok: false, program, version: null, missing: [], error: `${m.displayName} is not installed`, checkedAt: now().toISOString() };
  let key = '';
  try { key = `${program}|${stamp(program)}`; } catch { /* unstatable: don't cache */ }
  const hit = key && checks.get(key);
  if (hit) return hit;
  /** @type {BackendCheck} */
  let result;
  try {
    const [version, ...helps] = await Promise.all([run(program, ['--version']), ...m.contract.map((c) => run(program, c.args))]);
    const missing = contractMissing(m.contract, helps);
    result = { name, ok: missing.length === 0, program, version: parseVersion(version), missing, checkedAt: now().toISOString() };
  } catch (e) {
    result = { name, ok: true, program, version: null, missing: [], error: `couldn't read its help: ${/** @type {Error} */ (e).message}`, checkedAt: now().toISOString() };
  }
  if (key) checks.set(key, result);
  return result;
}

/** @param {string} p */
const exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

/**
 * A backend's program: the first of its places that holds a file, a link (winget's in WinGet\Links) followed to the
 * file itself, so the container is given the real file or folder to read (HOU-AIMCP-003).
 * @param {Manifest} m @param {Where} where @param {(p: string) => boolean} isFile
 * @param {(p: string) => string} [real]
 * @returns {string | null}
 */
export function findProgram(m, where, isFile, real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } }) {
  const found = m.programs(where).find(isFile);
  return found ? real(found) : null;
}

/** @param {string} id e.g. local:dev-codex @returns {string} a folder name */
const slug = (id) => id.replace(/^local:/, '').replaceAll('/', '+'); // ids can't hold '+'

/**
 * Turn an identity's backend into what the runner needs. Finds the program on disk now.
 *
 * @param {string} name a key of BACKENDS
 * @param {{ identity: string, agentsRoot: string, where: Where, isFile?: (p: string) => boolean, prompt?: string }} opts
 *   prompt: run it unattended (the manifest's headless start) instead of the interactive CLI
 * @returns {{ command: string, tail: string, readonly: string[], readwrite: string[], pathDirs: string[], env: Record<string, string>, hosts: string[], home: string, program: string }}
 *   tail: the unattended start's arguments, quoted, to go after anything added to command ('' when interactive)
 * @throws {BackendError} for an unknown backend or a program that isn't installed
 */
export function resolveBackend(name, { identity, agentsRoot, where, isFile = exists, prompt }) {
  const m = Object.hasOwn(BACKENDS, name) ? BACKENDS[name] : null;
  if (!m) throw new BackendError(`unknown backend '${name}'; one of ${Object.keys(BACKENDS).join(', ')}`);
  if (prompt !== undefined && !m.headless) throw new BackendError(`${m.displayName} has no unattended start yet`);
  const program = findProgram(m, where, isFile);
  if (!program) throw new BackendError(`${m.displayName} is not installed (looked for ${m.programs({ ...where, PATH: '' }).join(', ')}, then on PATH)`);

  const home = path.win32.join(agentsRoot, slug(identity), name);
  const readonly = [m.read === 'file' ? program : path.win32.dirname(program)];
  const pathDirs = [path.win32.dirname(program)];
  /** @type {Record<string, string>} */
  const env = { ...m.env, [m.homeVar]: home };
  if (m.gitBash) {
    const git = where.PATH.split(';').filter((d) => path.win32.isAbsolute(d)).map((d) => path.win32.join(d, 'git.exe')).find(isFile);
    // <Git>\cmd\git.exe or <Git>\bin\git.exe; bash is <Git>\bin\bash.exe either way.
    const root = git && path.win32.dirname(path.win32.dirname(git));
    const bash = root && path.win32.join(root, 'bin', 'bash.exe');
    if (!root || !bash || !isFile(bash)) throw new BackendError(`${m.displayName} needs Git for Windows (Git Bash), and git.exe isn't on PATH`);
    readonly.push(root);
    pathDirs.push(path.win32.join(root, 'cmd'));
    env.CLAUDE_CODE_GIT_BASH_PATH = bash;
  }
  const tail = prompt !== undefined && m.headless ? m.headless(prompt).map(quote).join(' ') : '';
  return { command: [program, ...m.args].map(quote).join(' '), tail, readonly, readwrite: [home], pathDirs, env, hosts: m.hosts, home, program };
}

/**
 * One argument for a Windows command line, as the C runtime (and CommandLineToArgvW) reads it back:
 * quoted when it has a space, tab or quote or is empty; a quote escaped, and the backslashes before
 * a quote, or before the closing quote, doubled. A prompt's own quotes and backslashes survive.
 * @param {string} a
 */
export function quote(a) {
  if (a && !/[\s"]/.test(a)) return a;
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** Where a session's gateway answers a CLI's command hook, beside `/mcp` on the same port (gateway.js). */
export const COMMAND_HOOK_PATH = '/hook/command';

/**
 * Claude Code's settings for a session: a PreToolUse hook that asks the gateway before each Bash or PowerShell
 * command (D-09). Claude Code runs a hook in Git Bash, where Git's curl is on PATH, with the hook's JSON on stdin;
 * the token comes from the session's environment. The gateway answers a deny or nothing; anything else (no answer,
 * an HTTP error) exits 2, which refuses the command. Best effort: the agent's own CLI runs it (gateway.js).
 * @param {string} url the session's gateway, ending /mcp
 */
export function commandHookSettings(url) {
  const hookUrl = url.replace(/\/mcp$/, COMMAND_HOOK_PATH);
  // The curl deadline covers an approval card's two minutes (approvals.js); the hook's is longer, so curl says why.
  const command = `curl -sS --fail-with-body -m 150 -H "Authorization: Bearer $HOUSTON_MCP_TOKEN" -H 'Content-Type: application/json' --data-binary @- '${hookUrl}'`
    + ` || { echo "Refused by Houston: the Core didn't answer its command check" >&2; exit 2; }`;
  return { hooks: { PreToolUse: [{ matcher: 'Bash|PowerShell', hooks: [{ type: 'command', command, timeout: 180 }] }] } };
}

/**
 * Point a backend's CLI at the session's gateway (H3): the arguments to add to its command
 * line, quoted. The token stays in HOUSTON_MCP_TOKEN, never on the command line, which the
 * session.start event records. Claude Code also gets the command hook above.
 * @param {string} name a key of BACKENDS
 * @param {string} url the session's gateway
 * @param {string} dir a folder the session can read (its temp folder), for a config file
 * @returns {string} '' for a backend with no way in
 */
export function gatewayArgs(name, url, dir) {
  if (name === 'claude-code') {
    const file = path.win32.join(dir, 'houston-mcp.json');
    // Claude Code expands ${VAR} in an MCP config's headers.
    fs.writeFileSync(file, JSON.stringify({ mcpServers: { houston: { type: 'http', url, headers: { Authorization: 'Bearer ${HOUSTON_MCP_TOKEN}' } } } }));
    const settings = path.win32.join(dir, 'houston-settings.json');
    fs.writeFileSync(settings, JSON.stringify(commandHookSettings(url)));
    return ['--mcp-config', file, '--settings', settings].map(quote).join(' ');
  }
  return ''; // Codex's way in is its session profile (sessionProfile)
}

/**
 * Write a backend's settings for one session (its manifest's `profile`) to `<home>/houston-<session>.config.toml`,
 * which Codex layers over the identity's own config.toml when started with `-p houston-<session>`. One file a session,
 * so two sessions of one identity never share one; the runner removes it when the session ends.
 * @param {string} name a key of BACKENDS
 * @param {string} home the identity's CLI home (resolveBackend)
 * @param {string} session the session id: letters, digits and dashes, as Codex wants a profile name
 * @param {{ mcpUrl: string | null, runtimeUrl: string | null }} s
 * @returns {{ file: string, args: string } | null} the file and the arguments to add, quoted; null for a backend with none
 */
export function sessionProfile(name, home, session, s) {
  const make = Object.hasOwn(BACKENDS, name) ? BACKENDS[name].profile : undefined;
  if (!make) return null;
  if (!/^[A-Za-z0-9-]+$/.test(session)) throw new BackendError(`a session id can't name a profile: ${session}`);
  const profile = `houston-${session}`;
  const file = path.win32.join(home, `${profile}.config.toml`);
  fs.writeFileSync(file, make(s));
  return { file, args: ['-p', profile].map(quote).join(' ') };
}

/** What the Control API's `backend.list` shows: the manifests, and whether each program is installed here. @param {Where} where */
export function listBackends(where, isFile = exists) {
  return Object.entries(BACKENDS).map(([name, m]) => ({
    name, displayName: m.displayName, hosts: m.hosts, signIn: m.signIn, installed: m.programs(where).some(isFile),
  }));
}
