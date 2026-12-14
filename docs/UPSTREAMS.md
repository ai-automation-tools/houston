<h1 align="center">🔭 Upstreams</h1>

<p align="center">
  <em>What the app depends on outside this repo, what the code assumes about each, and where to check.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/checked-biweekly-8B5CF6?style=for-the-badge" alt="Checked biweekly">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-docs_home-6B7280?style=for-the-badge" alt="Back to docs"></a>
</p>

---

Every external service, protocol, SDK and platform Houston depends on, what the code
assumes about each, and where to check whether that assumption still holds. The biweekly
**Houston Harness Upstream Check** routine (job `houston-upstream`) (`upstream/auto-*` PRs) works from this file. Keep it
current by hand too: a new outbound call or a new runtime dependency is a new row.

What a backend or MCP server must do to be supported at all is the [interop contract](INTEROP.md); this page tracks
whether each one still does.

**Last checked** is filled in by the routine, and only with a date it actually read the source.
`—` means never checked.

## Protocols and APIs

| Upstream | What the code assumes | Code | Check at | Last checked |
|:---|:---|:---|:---|:---|
| **Anthropic Messages API** *(chat panel)* | `POST https://api.anthropic.com/v1/messages` with `anthropic-version: 2026-10-21` and `stream: true`; the reply is server-sent events that `readStream` puts back into content blocks (`text`, `tool_use`), with `tool_result` blocks sent back. The key comes from `HOUSTON_CHAT_API_KEY` or `ANTHROPIC_API_KEY`, the model from `HOUSTON_CHAT_MODEL` or `ANTHROPIC_MODEL`; there is no default model ID | `src/shared/chat.js`, `src/main/chat.js` | platform.claude.com/docs/en/api/versioning; platform.claude.com/docs/en/build-with-claude/streaming; platform.claude.com/docs/en/about-claude/model-deprecations; platform.claude.com/docs/en/api/migration-2026-10-21 | 2026-12-03 |
| **Model Context Protocol** *(the app is an MCP server)* | Hand-written JSON-RPC 2.0 over HTTP on `127.0.0.1` with a per-launch bearer token. Dual-era: revision `2026-07-28` per request (`_meta` `io.modelcontextprotocol/protocolVersion` and `clientCapabilities`, the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers checked against the body, `server/discover`, `resultType` and `serverInfo` in every result's `_meta`, errors `-32020` and `-32022`, 404 for an unknown method), and `initialize` answering `2025-11-25`, `2025-06-18` or `2025-03-26` (echoing the client's if listed); also `ping`, `tools/list` (with `readOnlyHint` / `destructiveHint` / `openWorldHint` annotations) and `tools/call` returning `content` plus `structuredContent` | `src/shared/mcp.js`, `src/main/mcp.js` | modelcontextprotocol.io/specification (latest revision and changelog); github.com/modelcontextprotocol/modelcontextprotocol/releases | 2026-12-03 |
| **Cronsole's MCP server** *(stdio child process)* | Started from the path in `HOUSTON_CRONSOLE_MCP` on the app's own Electron binary with `ELECTRON_RUN_AS_NODE=1`; speaks newline-delimited JSON-RPC over stdio; the app calls only `initialize`, `list_tasks`, `get_task_history` (`structuredContent.runs`: `id`, `status`, `triggeredAt`, `durationMs`, `log`, `platformRunId`), `get_run_output` (its text) and `run_task` (with an id from that list), and reads `CRONSOLE_TOKEN` / `CRONSOLE_API_URL` from the environment | `src/main/cronsole.js`, `src/shared/cronsole.js` | github.com/ai-automation-tools/cronsole (`mcp-server/`, README, releases) | 2026-12-03 |
| **Project Hub's engine** *(vendored, `src/main/projecthub/`)* | `scan.mjs` and `markdown.mjs` copied from Hub at 2295a2c (MIT). The worker protocol: `{ fresh, touched }` answered with `scanPayload()`'s `{ json, gzip, meta, errs, contentSig, … }` or `{ error }`; `{ mount }` / `{ unmount }` change roots; the config is read from `--config` in the worker's argv, projects from `../projects`. Houston's only change: git through `execGit()`. A fix upstream is copied over by hand | `src/main/projecthub/`, `src/main/hub.js`, `src/shared/projecthub.js` | github.com/ai-automation-tools/project-hub (`hub/scan.mjs`, `hub/markdown.mjs`, commits since 2295a2c) | — |
| **Chrome Web Store** | `https://chromewebstore.google.com` is a default quick link; `electron-chrome-web-store` makes its "Add to Chrome" button install into the browse session and runs `updateExtensions` at start | `src/shared/settings.js`, `src/main/extensions.js` | developer.chrome.com/docs/extensions/develop/migrate (Manifest V2 to V3 timeline); github.com/samuelmaddock/electron-browser-shell/releases | 2026-12-03 |

## Runtime and platform

| Upstream | What the code assumes | Code | Check at | Last checked |
|:---|:---|:---|:---|:---|
| **Electron** | `^45.5.0` (45.6.1 is `latest` on npm, 2026-12-03; 46 is alpha only); one `BaseWindow`, a shell `WebContentsView` plus a sandboxed `WebContentsView` per tab; `ELECTRON_RUN_AS_NODE` for Cronsole's server; the main process runs ESM | `src/main/*.js`, `package.json`, `scripts/smoke.js` | releases.electronjs.org/release/stable; electronjs.org/docs/latest/tutorial/electron-timelines (supported majors) | 2026-12-03 |
| **Ad blocking** | `@ghostery/adblocker-electron` `^2.20.3` (MPL-2.0) and its prebuilt ads-and-tracking engine, downloaded from Ghostery's CDN and cached in `adblock-engine.bin` for a week; it holds the browse session's only `webRequest` `onBeforeRequest`/`onHeadersReceived` listeners | `src/main/adblock.js`, `src/main/main.js` | github.com/ghostery/adblocker/releases | 2026-12-03 |
| **Chrome extension support** | `electron-chrome-extensions` `^4.10.0` and `electron-chrome-web-store` `^0.13.0` (both MIT since 4.10; Houston stays GPL-3.0-or-later by choice, D-05); `adm-zip` is pinned to `^0.6.1` by `overrides` in `package.json` because of a transitive advisory | `src/main/extensions.js`, `package.json` | github.com/samuelmaddock/electron-browser-shell/releases; github.com/advisories (adm-zip) | 2026-12-03 |
| **node-pty** | `^1.1.0`; prebuilt N-API binaries and the bundled `conpty.dll` on Windows; `pty.spawn(file, args, …)` with a fixed shell per profile; install scripts allowed for `node-pty`, unpinned so a Dependabot bump keeps them (`allowScripts`; koffi's is denied, as its prebuilt binary comes from `@koromix/koffi-win32-x64`) | `src/main/terminal.js`, `src/shared/shells.js`, `package.json` | github.com/microsoft/node-pty/releases | 2026-12-03 |
| **xterm.js** | `@xterm/xterm` `^6.0.0`, `@xterm/addon-fit` `^0.11.0` and `@xterm/addon-search` `^0.16.0`, loaded by the shell renderer and the demo | `src/renderer/`, `src/demo/`, `package.json` | github.com/xtermjs/xterm.js/releases | 2026-12-03 |
| **Git** | The `git` on PATH, any recent version: `rev-parse --show-toplevel`, `status --porcelain=v2 --branch -z` (v2 format, `# branch.*` headers), and `diff` with `--no-ext-diff`, `--no-textconv`, `--cached` and `--no-index` against `/dev/null`; `-c core.fsmonitor=false -c diff.external=` on each | `src/main/git.js`, `src/shared/git.js` | git-scm.com/docs/git-status (porcelain v2); github.com/git/git/tree/master/Documentation/RelNotes | 2026-12-03 |
| **PowerShell 7** | Terminal profiles launch fixed executables with fixed arguments; Windows is the only target | `src/shared/shells.js` | github.com/PowerShell/PowerShell/releases | 2026-12-03 |
| **Node.js** | CI runs Node 24 on `ubuntu-latest` and `windows-latest`; tests use `node:test`, no TypeScript build; the Core uses the built-in `node:sqlite` (`DatabaseSync`, `PRAGMA locking_mode = EXCLUSIVE` as its single-instance lock), so check that module's stability notes on a Node major bump | `.github/workflows/ci.yml`, `package.json`, `core/db.js` | nodejs.org/en/about/previous-releases (EOL dates) | 2026-12-03 |
| **Microsoft Execution Containers** *(harness: the SDK is imported at runtime by `core/runner.js` and `core/gateway.js`, and by `spikes/`; `core/launch.js` builds its request shape)* | `@microsoft/mxc-sdk` `^1.1.0` (MIT), a runtime dependency (since 2026-12-09; `tests/deps.test.js` fails if a package `core/` or `src/` imports isn't one). **1.1.0** (2026-11-14, re-run here 2026-12-02, [result](decisions/spikes/2026-12-02-mxc-1.1.0-rerun.md)): ProcessContainer's legacy filesystem-broker and host-permission fallbacks are gone, and none was in use, so every request `core/launch.js` builds still starts; errors are JSON on the executor's stderr, which the SDK throws as an `MxcError` (code, Windows status, fix), all shown by `launchFailure()`; denial capture works un-elevated, writing its report to the path `outputMetadata.captureDenials.outputPath` names, not the one asked for (on a terminal, `spawnWithPty`, `outputMetadata` stays empty and the path is printed into the terminal, so `identity.learn` reads the report from the session's own folder, [2026-12-06](decisions/spikes/2026-12-06-h7-learning-run.md)); supported Windows builds collect four Required diagnostic events per container whatever the consent choice, which Settings names; the `/v1` entry point; the process container backend on Windows 11 Home with no admin rights; `ui: { disable: false }` is needed for Node, Git and Python to start; `runtimeConfig.networkProxy` needs `egress.default: 'deny'` with no rules and `ingress` `default` and `hostLoopback` both `allow`; denial capture failed with `0x80004001` on 1.0.1, elevated or not (2026-11-12), and works on 1.1.0, so the criterion can go back to naming the path. It installs `koffi`, whose install script is not allowed and is not needed. Telemetry is never requested; the owner declined the optional diagnostic data on 2026-11-12, answered on this machine with the SDK's `requestTelemetryConsent` (stored and effective state `denied`). The required diagnostic data that official builds send is not covered by that choice; Settings names it as **Container diagnostic data** (ADR-004) | `spikes/`, `core/launch.js`, `core/egress.js`, `package.json`, [spike results](decisions/spikes/2026-11-12-h0-spike-results.md) | github.com/microsoft/mxc (releases, `docs/schema.md`) | 2026-12-02 |
| **Claude Code CLI** *(harness backend)* | Launched by `core/backends.js` as an identity in a container. `--mcp-config <file>` takes the session's `houston-mcp.json` (`{ mcpServers: { houston: { type: 'http', url, headers } } }`, `${HOUSTON_MCP_TOKEN}` expanded in `headers`); `--strict-mcp-config` loads only that file; an unattended run is `-p <prompt> --dangerously-skip-permissions`. An entry with a `url` and no `type` is skipped The flags it relies on are its manifest's `contract`, checked against `claude --help` by `backend.check` (2.1.341 lists them all) | `core/backends.js` | code.claude.com/docs/en/cli-reference; code.claude.com/docs/en/mcp; github.com/anthropics/claude-code/releases | 2026-12-10 |
| **Codex CLI** *(harness backend)* | Launched by `core/backends.js` in a container. MCP comes in as `-c mcp_servers.houston.url=…`, `bearer_token_env_var=HOUSTON_MCP_TOKEN`, `tool_timeout_sec=300` (a `-c mcp_servers={}` merges, it doesn't replace); `--sandbox danger-full-access` (the container is the boundary); `-c check_for_update_on_startup=false -c analytics.enabled=false`; an unattended run is `exec --skip-git-repo-check -- <prompt>`. `check_for_update_on_startup` and `analytics.enabled` are confirmed in Codex's `codex-rs/core/config.schema.json` (2026-12-03), and `url`, `bearer_token_env_var` and `tool_timeout_sec` on the MCP page The flags it relies on are its manifest's `contract`, checked against `codex --help` and `codex exec --help` by `backend.check` (0.174.0 lists them all) | `core/backends.js` | learn.chatgpt.com/docs/extend/mcp; learn.chatgpt.com/docs/developer-commands (formerly developers.openai.com/codex/…); github.com/openai/codex/releases; github.com/openai/codex (`codex-rs/core/config.schema.json`) | 2026-12-10 |

## CI and hosting

| Upstream | What the code assumes | Where | Check at | Last checked |
|:---|:---|:---|:---|:---|
| **GitHub Actions** | `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-pages-artifact@v3`, `actions/deploy-pages@v4`; Dependabot raises the grouped bumps | `.github/workflows/ci.yml`, `.github/workflows/pages.yml` | github.com/actions/setup-node/releases; github.com/actions/deploy-pages/releases | 2026-11-19 |
| **GitHub Pages** | `pages.yml` builds the demo (`npm run demo`, with `BUILD_SHA` stamped into `<meta name="build">`) and publishes `_site/` to `https://houston-demo.ai-automation-tools.dev/` on every push to `main` (offline from 2026-11-12 to 2026-11-27 while the harness was built) | `.github/workflows/pages.yml`, `scripts/demo.js` | docs.github.com/en/pages; github.blog/changelog | — |
| **npm audit** | The CI `audit` job runs `npm audit --omit=dev` and must stay green | `.github/workflows/ci.yml` | docs.npmjs.com/cli/commands/npm-audit | 2026-12-03 |

Flag breaking majors, EOL runtimes, protocol revisions and security advisories only. Routine bumps
are Dependabot's job. `src/demo/` makes no network calls and has no upstream.

---

<p align="center">
  <a href="README.md">← Docs home</a> ·
  <a href="ROADMAP.md">Roadmap →</a>
</p>
