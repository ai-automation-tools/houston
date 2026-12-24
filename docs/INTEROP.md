<h1 align="center">🔌 Houston interop contract v1</h1>

<p align="center">
  <em>What an agent CLI or an MCP server must do to run under Houston's Core, and which ones do today.</em>
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-docs_home-6B7280?style=for-the-badge" alt="Back to docs"></a>
</p>

---

Houston runs agents in Windows containers it controls, reaches MCP servers only through its own gateway, and
injects every credential itself. A backend or server that can't work inside those three rules can't be supported,
however good it is. Each MUST below names the code that relies on it. The manifests in
[`core/backends.js`](../core/backends.js) are the source; the [Upstreams](UPSTREAMS.md) page tracks the outside
facts each one assumes (*Audit 2026-12-09, HOU-AIMCP-010*).

## Backend MUSTs

A backend is an agent CLI that the Core starts in a contained terminal or runs unattended on a standing grant.

1. **A native program, not a Node wrapper.** The container denies the user profile, and Node won't start a script
   from there (spike S3). The manifest's `programs` lists the `.exe`.
2. **One environment variable sets its config home.** Each identity signs in to its own home under
   `houston-agents\`, set by `homeVar` (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). The operator's own sign-in is never
   reused.
3. **MCP over Streamable HTTP with a bearer header taken from an environment variable**, given by a config file or
   flags (`gatewayArgs` and `sessionProfile` in `core/backends.js`; Codex's is a profile file for the session, chosen
   with `-p`, since its `-c` is deprecated). The gateway is the only MCP server it sees: a workspace's own MCP
   config must be ignorable (Claude Code's `--strict-mcp-config`).
4. **A non-interactive mode for one prompt**, which exits when done and never stops to ask (`headless`). Without it,
   a backend can't run on a standing grant.
5. **A device-code or paste-code sign-in.** A loopback callback can't reach into a container. The manifest's
   `signIn` says what to do.
6. **`--help` lists the flags Houston starts it with** (`contract`), so a CLI update that drops one fails the check
   on Integrations before a run fails. `--version` prints a version.
7. **It declares the hosts it talks to** (`hosts`). Each needs a `net:` connect grant, and the egress proxy refuses
   everything else.

Optional: **a hook that runs before each shell command**, so the Core can check it against the identity's
`command:` grants (D-09). Claude Code's `PreToolUse` hook, given with `--settings`, posts each Bash or PowerShell
command to the session's gateway (`commandHookSettings` in `core/backends.js`). Best effort: the agent's own CLI
runs it. A backend without one has its command grants checked only against the command a session starts.

## Upstream MCP server MUSTs

An upstream is an MCP server registered with `mcp.add`, which sessions reach through the gateway.

1. **stdio, ideally contained, or Streamable HTTP on loopback.** A POST may be answered with JSON or an event
   stream (`connectHttp` in `core/upstream.js`); the GET stream for messages sent unasked isn't opened, and a
   remote https server isn't supported yet.
2. **Tools only.** A request from the server to the client (sampling, roots, elicitation) is refused
   (`core/upstream.js`).
3. **The tool list stays as pinned.** Any change in names, descriptions, schemas or annotations moves the server to
   `needs_review`, and its calls are refused until it is pinned again (AT-08).
4. **Credentials come from the vault** as `secret:<name>` in its env, each with a use grant. A literal credential is
   refused at `mcp.add`.
5. **No Python asyncio inside a container.** Its event loop needs a loopback socket pair that the container blocks.
   Such a server runs on the host, unconfined and marked as such (Roundtable does).

## Compatibility matrix

One row per manifest in `BACKENDS`. `tests/core/backends.test.js` fails if a manifest has no row here.
**Contract check** is what `backend.check` reads from the installed CLI's help, and Integrations shows its result.

| Backend | Config home | Program read as | Hosts | Unattended | Local model API | Contract check (flags its help must list) |
|:---|:---|:---|:---|:---|:---|:---|
| `claude-code` | `CLAUDE_CONFIG_DIR` | file | `api.anthropic.com:443`, `platform.claude.com:443` | yes (`-p`) | Messages | `--strict-mcp-config`, `--mcp-config`, `--settings`, `--print`, `--dangerously-skip-permissions` |
| `codex` | `CODEX_HOME` | folder | `chatgpt.com:443`, `auth.openai.com:443`, `api.openai.com:443` | yes (`exec`) | Responses | `--sandbox`, `--profile`, `--model`; `exec`: `--skip-git-repo-check` |

## Not yet

- **A weekly conformance run.** The plan is to start each backend headless and contained with "list your MCP
  tools", then check that its `tools/list` reached the gateway and that it exited 0. Until that runs on a schedule,
  `backend.check` and `npm run smoke` are the checks.
- **Remote MCP servers** (https beyond loopback), and the GET stream a server uses for messages it sends unasked.
- **A third backend.** [OPEN-QUESTIONS.md](OPEN-QUESTIONS.md) holds new ones until a week of H2 use. One that meets
  every MUST above needs only a manifest and a row in this table.
