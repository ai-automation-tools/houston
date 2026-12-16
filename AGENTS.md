# AGENTS.md — Houston

Instructions for any agent working in this repo (Claude Code, Codex, opencode and Antigravity all read this file), including the roadmap routine that runs twice a week.
Read `docs/ROADMAP.md`, `docs/product/spec.md`, `docs/product/harness-requirements.md` and `docs/decisions/` before changing code.

## What this is

A Windows desktop app that puts a browser, PowerShell terminals and a sidebar over the
user's project folders into one Electron window, with an agent harness: an MCP server
the app exposes, plus a chat pane on the right with named conversations. Workspaces tie a
folder to its tabs, terminals and conversations, Ctrl+K opens a command palette over all of
it, Connections shows what's working, a read-only Git tab shows the workspace repo's
changes, a Dev tab starts and stops the workspace's dev servers, an Agents tab starts agent identities in contained sessions through the Core, a News tab lists headlines from the feeds `settings.json` names, and View › Projects shows Project Hub's overview of the repos and agent CLIs it scans. The sidebar's tree comes from
Project Hub's engine, built into Houston since ADR-005 (`src/main/projecthub/`): there is no Hub server, address or token. It was a public `ai-automation-tools` project from 2026-10-18; on 2026-11-12 the repo was re-created private to grow it into an agent harness (the old one is archived as `houston-legacy`), and it went public again on 2026-11-27, once the H7 release gate passed. The roadmap routine works the items under `## After public release`, where the `Harness H0` to `H7` milestones now come first.

**The harness.** [ADR-004](docs/decisions/adr-004-core-companion-process.md) adds a companion process, the Core, under `core/`. The Core launches agent CLIs as identities inside OS containers, decides policy, runs the MCP gateway, holds secrets and writes audit. Houston is its client: it shows and asks, and never enforces. `core/` follows the same conventions as `src/` (ES modules, JSDoc types, `node:test`, no bundler). Inside `core/`: `policy` and `audit` import nothing from `runner` or `gateway`, only `vault` touches secret values, and nothing binds beyond `127.0.0.1`.

## Stack

| Part | What |
|:---|:---|
| Runtime | Electron 45, one `BaseWindow`: a shell `WebContentsView` plus one sandboxed `WebContentsView` per browser tab |
| Extensions | electron-chrome-extensions 4.10 + electron-chrome-web-store 0.13 (both MIT) |
| Ad blocking | @ghostery/adblocker-electron 2.20 (MPL-2.0), owns the browse session's `webRequest` `onBeforeRequest`/`onHeadersReceived` |
| Terminal | node-pty 1.1 (prebuilt N-API binaries, bundled ConPTY) + xterm.js 6 |
| Code | Plain JavaScript ES modules with JSDoc types. No bundler, no TypeScript build, no framework. The preload is CommonJS. |
| Tests | `node:test` over the pure helpers in `src/shared/` |

## Verify

```powershell
npm run lint     # node --check on every .js/.cjs/.mjs in src, scripts, tests
npm test         # unit tests (count in tests/README.md)
npm run coverage # the same tests with Node's line/branch coverage; counts only files the tests load (CI prints it on Windows, report-only)
npm run smoke    # the real app on a throwaway profile: named checks, .smoke/summary.json, exit 1 on a failure (needs a desktop session; -- --live adds the Cronsole checks)
npm run demo     # builds the browser demo (renderer + src/demo's fake window.acc) into _site/
```

`npm run lint` and `npm test` must pass on every change, and CI (`.github/workflows/ci.yml`)
runs both on every push; the org PR sweep won't merge a PR with a red check, and the
Graduate stage needs a green run on `main`. Run `npm run smoke` when you touch `src/main/`, `src/preload/`
or `src/renderer/` and you have a desktop session. `npm run scan:secrets` (gitleaks)
before anything goes public, and `npm run gate` before a release: it passes only if the newest
saved abuse run (`node abuse/run.js`, all tests, on this machine, not elevated) covered this exact code,
the same native packages, Node major and Windows build, with every inconclusive attempt waived in
`abuse/gate.js`, and the installed Electron is the lockfile's (`npm run smoke` warns when it isn't).

## Standards

- **Security invariants.** Don't weaken any of these:
  - Browser tabs are `sandbox: true`, `contextIsolation: true`, and get no preload from this app but the extension-API ones, which act only on `chrome-extension://` pages, and (with ad blocking on) Ghostery's cosmetic-filter preload, which asks main for the CSS that hides ad slots (`preload/extension-browser.cjs`).
  - Pages get no permission that isn't in `src/shared/permissions.js` (fullscreen, pointer lock, sanitized clipboard writes). Don't add media, location, notifications or devices to that list without an ADR.
  - Every IPC handler in `src/main/main.js` goes through `handle()` / `on()`, which refuse any sender but the shell view.
  - Tabs refuse navigation outside `isAllowedNavigation()` (`src/shared/url.js`). A `file:` URL reaches a tab only as a path on a drive of this machine (`isLocalFileUrl()`), and the browse session's `file:` handler refuses one with a host for every request, a page's image included: on Windows that host gets an SMB sign-in carrying the user's NTLM hash.
  - The shell view runs with `sandbox: false` only because its preload loads the extensions toolbar (owner's call 2026-11-27, ADR-004). That's acceptable only while it loads nothing but `acc://shell` files with `script-src 'self'`: don't load remote scripts or pages into it, and don't give its preload more than `contextBridge` and `ipcRenderer`.
  - Each terminal shell is a fixed executable with fixed arguments in `src/shared/shells.js`. The renderer only picks a starting folder and a profile id. No IPC message, MCP call or URL may pass a shell path or arguments.
  - `terminal_run` is a managed run (ADR-003's 2026-10-21 update): only after the user clicks Run on the confirm bar does main open the run's own PowerShell session in the folder the bar named. That session's arguments are the fixed `RUN_SCRIPT` from `src/shared/runs.js`; the confirmed command reaches it only in `ACC_RUN_COMMAND`, which the script reads and removes, never as an argument. Only main sets that variable, from the command it held since the ask (`Terminals.create({ run })`); no IPC message can pass one. The click's answer is just yes or no. `commandArg()` refuses newlines, control and invisible characters. A run's result is its session's exit code, never its output text. Don't add a way around the click.
  - `acc://shell/` serves mapped folders only, with a path-escape check. Don't widen the map.
  - `acc://doc/` is served on the browse session only (`src/main/docs.js`): ids from Hub's index only, `DOC_HEADERS` on every response (no scripts, no framing), image bytes only to a document referrer, and `isAllowedNavigation()` refuses it from any page that isn't itself a document. `acc://run/<task>/<run>` (a Cronsole run's output) is served the same way, only for a task in `list_tasks` and a run in its history, and opens from the app only: no page may navigate to it, and a request with any referrer but another run page is refused. `acc://git/<path>?area=…` (a file's diff) follows the same rules, served only for a file `git status` lists now with that kind of change, and so does `acc://runlog/<id>` (a `terminal_run` run's output), only for a run in the history. `acc://projects/` (Project Hub's overview, `src/shared/projects.js`) opens from the app only and only shows; it links only to ids in the scan Hub's index comes from (an `acc://doc/` page may open from it, nothing else) and to http(s) sites.
  - The chat panel's API key and model are read from `.env` or the environment by the main process (`src/main/env.js`, `src/main/chat.js`). `.env` stays gitignored and out of `process.env`, so the key never goes to the renderer, the terminals, Cronsole's child process, the app's own files or the repo, and there is no default model ID. The chat's tools go through the MCP server with its token, never around it.
  - The Git tab (`src/main/git.js`) is read-only and runs only the command lines fixed in `src/shared/git.js`, through `execFile` with `childEnv`, never a shell, and by git's full path from PATH's absolute entries (a bare `git` on Windows is looked up in the repo folder first). Each starts with `--no-optional-locks` (so `status` never takes `index.lock`) and keeps fsmonitor, external diff and textconv off, a repo whose own `.git/config` defines a `filter.*` is refused with the reason before status runs (`filterRefusal()`), and a path goes after `--` and must come from `git status`. Anything that writes (stage, commit, push) needs its own confirm design first.
  - Cronsole's MCP server (`src/main/cronsole.js`) runs on the app's own Electron binary (`ELECTRON_RUN_AS_NODE`) with the script path from `HOUSTON_CRONSOLE_MCP` in `.env` or the environment. No IPC message, MCP call or URL may name that script or pass it arguments, and the app calls only its read-only `list_tasks`, `get_task_history` and `get_run_output` and, after the user clicks Run on the confirm bar, `run_task` with an id from that list (`cron_run`).
  - The Dev tab (`src/main/devservers.js`) runs `<npm|pnpm|yarn> run <script>` only on a click, in the active workspace's folder (never a folder the renderer names), for a script `devScripts()` finds in that folder's `package.json` at that moment and `isScriptName()` passes, since it goes on cmd's command line. The manager runs by its full path from PATH's absolute entries (`onPath()` in `src/main/env.js`), with `childEnv`. Stop and Restart kill a process tree only by the pid `spawn` returned, only while that child is still running; nothing finds or kills a process by name or port. No MCP tool starts one without a confirm design first. `acc://dev/<id>` (its log) is served like run pages, only for a server in this run's list.
  - The Agents tab (`src/main/agents.js`) only asks the Core: the renderer names an identity or a session id and nothing else. The folder is the active workspace's, the command is the identity's backend manifest or the fixed `SHELL_COMMAND` in `src/shared/agents.js`, and the only other thing sent is `toolchainPath()`'s `PATH` folders, which grant nothing. The Core decides and enforces; the window never starts, reads into or widens a session itself. A session's terminal comes over the Control API's `session.attach`, never a port.
  - The approval bar (`src/main/approvals.js`) only relays: it lists what the Core's inbox holds and sends back an approval id and `once`, `session` or `deny` (`isAnswer()`), nothing else. The Core holds the request and denies it at its timeout, so the window can never make an ask succeed by failing. Deny keeps the focus, and focus goes back where it was once no bar is waiting. The card shows every argument (`ARGS_SHOWN_MAX` in `core/approvals.js`; a longer call is denied without asking), and a session answer on a tool call covers only the same arguments (`args_hash`). Don't add an "allow always", a way to answer from an MCP tool or the chat, or an action button on the notification that tells a background window a card is waiting.
  - Only the paired window, or a paired remote device with a passkey step-up for that one answer, answers approvals or changes policy (HOU-SEC-004, ADR-007): every method in `ADMIN_METHODS` (`core/client.js`) needs the request's `window` key, whose hash the Core keeps (`window_pairing`), or the operator's Run on a card for it in the window (`confirmInWindow()` in `core/control.js`). A remote device's answer still reaches the Core through the window's main process and its key; `approval.decide` then carries `via` (the device), which the Core takes only from the window. A new method that answers an ask, loosens a grant, installs or pins a server, writes a secret, skill or memory, or deletes audit or transcripts goes in that list in the same change. The key stays sealed in the window's own profile (`src/main/window-key.js`): never write it, or anything it can be rebuilt from, into the Core's data folder, a log, `.env` or a terminal's environment. A control card allows once, never for a session.
  - Stop All (`stopAllSessions()` in `src/main/main.js`) stays on the navbar, which nothing hides, keeps its hotkey and tray item, runs in the main process and asks nothing first. It stops only the Core's sessions. When the Core doesn't answer in `STOP_ALL_DEADLINE_MS` (5 s), `endCore()` ends the Core's process tree, and only a pid whose command line `isCoreCommandLine()` (`src/shared/stopall.js`) accepts; never kill by name, since another app's containers use the same broker. Don't put a confirm in front of it, move it somewhere that can be hidden, or let an MCP tool or the chat reach it (it's the operator's).
  - A session's environment is Windows' own variables (`SYSTEM_ENV` in `core/launch.js`) plus what the launch sets, never the user's: `inheritDefaultEnvironment` stays `false`, because the user's environment holds their API keys and tokens. AT-07 checks it.
  - Nothing crosses profiles (`core/profiles.js`): a session's gateway serves only its identity's profile's MCP servers, a server gets only its profile's secrets, and every profile's folder is a global deny. A new query over identities, servers or secrets filters by profile. AT-01 checks the folder.
  - Profile export (`core/profile-export.js`) carries a secret's name, never its value, and runs every string through the vault's redaction. Restore writes no row itself: it goes through the operator's own create calls, so every check applies, and what it brings back waits for the operator (draft identities, discovered servers, paused standing grants).
  - `harness.recall` serves approved memory only (`core/memory.js`), from the session's own profile; never serve a pending item, however it's asked for.
  - A quarantine profile's rules live in `core/quarantine.js` and are checked where each thing is made (registry, vault, gateway, standing); add a rule there, never in the window.
  - A broad-access (unconfined) identity is marked wherever it appears and holds a standing grant only with `standing_allowed`; never let an unconfined start look contained.
  - Only the operator installs a skill (`core/skills.js`); a session gets one read-only, by grant, and never one whose files changed since install.
  - Only the Core makes a sub-agent (`core/delegate.js`): its grants are what its parent's cover, never wider, plus every parent deny, and it never outlives its parent's session. Change `intersect` only with a test that tries to widen it; AT-10 checks it in containers.
  - Standing grants (`core/standing.js`) are made and changed only through the Control API, and a run is always unattended: every `ask` is a deny. `core/harness.js` sends the Core nothing but the grant's id. A backend's `headless` start (`core/backends.js`) is the only place its CLI's permission prompts are turned off, and only for a standing grant's prompt. Stop All pauses them before it stops sessions; nothing resumes one but `standing.resume`.
  - The Integrations tab (`integrations` in `src/main/agents.js`) sends the Core a server name, and to pin, the tools hash the tab showed, a secret's name to delete it, or a standing grant's id to pause, resume or revoke it (`serverName()`, `toolsHashArg()`, `secretName()`, `standingId()` in `src/shared/integrations.js`), nothing else. What can't be undone (Remove, Delete, Revoke) takes a second click. Registering a server and setting a secret stay with `ctl`: no command line or secret value goes through the window.
  - The Logs tab (`logs()` in `src/main/agents.js`) only reads, through `audit.query`; the renderer sends nothing but `logFilter()`'s identity, session and decision. No way to edit, delete or export the audit log from the window.
  - The MCP gateway (`core/gateway.js`) answers only a session's own token on that session's own port, checks Host and Origin, and makes one policy check per `tools/call` before the server hears of it. Only a pinned server serves, and a changed tool list sends it to review. Servers run in their own containers as their own `local:mcp/<name>` identities, never in the agent's; a `host` or `http` registration runs outside one, and its identity must stay marked `unconfined`. A host server gets only its registration's env, never the Core's. Never forward an agent's token upstream or an upstream credential to an agent; results always go through `shapeResult()` (vault values redacted, marked untrusted, capped).
  - The vault (`core/vault.js`) is the only module that stores or opens a secret, and only the gateway calls `reveal()`, to put a value into a server's environment after a `secret:` use grant. No Control API method returns a value, no audit event holds one or its hash, and a value is never passed on a command line (`ctl` reads it from stdin).
  - Transcripts (`core/transcripts.js`) are redacted before write, never after, and only the Core writes or deletes them; retention (`core/logs.js`) deletes the oldest finished transcripts first and only then whole audit segments, never the open one, and audits each; deleting or exporting logs is the operator's, from `ctl`, never the window. The window only reads one through `transcript.get` (`acc://transcript/<id>`, opened from the app, never a web page). Don't add a path that stores a session's output unredacted.
  - The Settings pane (`src/renderer/prefs.js`) changes only the app's own preferences: the keys `prefChange()` in `src/shared/prefs.js` knows, each checked in main before it's saved (owner's call 2026-11-27). Besides those, it changes two of Project Hub's own settings from main (owner's call 2026-11-27), in the built-in engine's config: the folders Hub shows next to Projects and its scan depths (`hub.folder()` and `hub.scanDepth()` in `src/main/hub.js`). The renderer sends only what `hubFolderChange()` and `scanDepthChange()` in `src/shared/hubsettings.js` accept: a folder on a drive of this machine (never a network path, which would have Hub sign in to that server with the user's account, a whole drive or a `..`) or a folder's name, and a depth from 1 to 32 for the default or a workspace Hub lists; the scanner checks each again. Its one other Hub action is the one-time import (`importHub()`): the renderer only clicks, main opens Windows' file dialog, and a profile whose Project Hub already has folders or workspaces refuses it. It never changes an agent or security control; it lists those read-only, with where each is set. The `acc://settings/` page (`src/shared/scopes.js`) only shows. A new control gets a row in `controls()` with its scope from harness-requirements.md's scope table and where it's changed; a new preference gets a `prefChange()` key with a test that a bad value is refused. No secret, grant, policy or Core limit becomes a preference, and never show a secret's value, only whether it's set.
  - The Health page (`acc://health/`, `src/shared/health.js`) only shows, and `core.health` only reads. The diagnostics bundle is written from a menu click to the app's own `diagnostics` folder and nowhere else, every string through `scrub()` (the user folder, the app's keys) and the Core's log through the vault's redaction; nothing uploads it. Add a field to it only if it passes the same scrub.
  - The built-in Project Hub (`src/main/projecthub/`) runs on a worker thread and listens on nothing. Its scanner runs git only by the full path main passes (`onPath()`), with `childEnv` and the Git tab's switches (fsmonitor, external diff and textconv off), and writes only inside the profile's `projecthub` folder: its config, its projects' configs, `favorites.json` and `scan.json.gz`. A file's HTML or a path to open comes only for a node id the scanner's `resolveId()` maps inside its roots (`calls` in `worker.js`), never a path the renderer names. Open in VS Code, Reveal in Explorer and Open with default app run Windows PowerShell by its full path with `childEnv`, a fixed script and the path only in the environment (`projecthub/open-native.mjs`). The import (`projecthub/import.js`) copies a Hub's config without its server keys (port, hosts, frame ancestors), its projects and its favorites (web links only), each checked with the scanner's loaders, and writes the config last.
  - The browser demo (`src/demo/`) loads only modules with no Node imports (a test walks them), makes no network calls, and shows only made-up data. Publishing it is the owner's call.
  - Downloads and Save page as (`src/main/downloads.js`) never open or run a file. A download is saved to the Downloads folder under `downloadName()`'s free name, overwriting nothing, and keeps the mark of the web. **Show in folder** only selects a file in Explorer, and only one Recent got from `downloads.js`: `recent:add` refuses a `download` entry from the renderer.
  - The News tab fetches only the sources in `settings.json` (`newsSources`: http(s), or an absolute local `.md` path), from main with Node's fetch, a deadline and a size cap; no IPC message, MCP call or URL names a source. Only a plain-text title and an http(s) link leave `src/shared/news.js`, and the sidebar sets the title as text.
  - Nothing the app itself runs listens on a network port except the Phase 2 MCP server, which binds `127.0.0.1` and requires a per-launch token, and the remote window ([ADR-007](docs/decisions/adr-007-remote-window.md), `src/main/remote.js`), off by default, which binds `127.0.0.1` at the port Settings names for `tailscale serve` to put on the tailnet. The Core adds the one listener ADR-004 allows: a per-session egress proxy (`core/egress.js`), bound to `127.0.0.1`, which only the session's container can use as its way out, and which also serves that session's MCP gateway.
  - The remote window answers only a request whose Host is the configured MagicDNS name and whose `Tailscale-User-Login` is the configured login; past the unlock page, only one that carries a paired device's `__Host-houston` cookie (the profile's `remote.json` keeps its SHA-256 and the device's passkey, never the token) from a device unlocked with its passkey; and a `POST` or the event stream only from that origin. Every IPC channel and event has a class in `CHANNEL_CLASS` and `EVENT_CLASS` (`src/shared/remote.js`): one not listed is refused, and `tests/remote.test.js` fails until a new channel is classified. Only the classes in `SERVED` run (all three since R4). An *elevated* call runs only with a passkey step-up made for this device, this channel and these exact arguments (`/api/stepup/options`; its challenge carries their hash), used once within 60 seconds; a mismatched or badly signed one counts toward the 5-failure lockout, and each one that runs notifies the PC. The `remote:changed` event (it carries the pairing code) and the `remote:*` channels that pair, configure, sign everyone out or read `remote:info` are *pc*: a device may only take access away (`remote:revoke`, `remote:turnOff`) and list the devices without the code (`remote:devices`). The PC's window state is *pc* too (`tabs:restore`, `layout:save`), and the remote window never resizes the PC's terminals (`src/remote/acc.js`) and wires a replayed terminal to its PTY only after the replay is parsed (`attach()` in `src/renderer/terminal.js`), so the shell's old queries aren't answered as typing. The native menu and Windows' folder dialog open on the PC's screen, so the remote window answers `menu:popup`, `workspace:pick` and `agents:pickFolder` itself and never sends them; its picker offers only the Files tree's folders. `logs/remote.log` names the device, channel, class and outcome, never an argument.
  - MCP tools that look (`list_tabs`, `list_terminals`, `terminal_read`, `run_status`, `sidebar_search`, `recent`) need no click; `open_tab` waits for one on every new address (its URL is capped at 2,048 characters) and opens the tab in the agent partition (`AGENT_PARTITION` in `src/main/main.js`: in memory, none of the browse session's cookies, no extensions or app pages, the same permission and `file:` rules), as is every tab that tab opens; `read_tab` reads such a tab or the attached one at once and waits for a click before it reads any other tab, once per page (`tabReadableUnasked()` in `src/shared/tools.js`); anything that acts on the machine (`terminal_run`, `cron_run`) or on a page (`tab_click`, `tab_fill`) waits for one. `list_terminals` and `terminal_read` see only `terminal_run`'s runs and terminals the user shared from the tab's menu (`agentReadable()`, `Terminals.setShared()`), never a contained session, and `terminal_read` and `run_status` redact secrets by shape (`core/redact.js`). The chat's + page and + terminal are the user's click, so they read the showing tab and terminal without asking (`attachRead` in `src/main/chat.js`); don't route anything else that way. `read_tab`, `terminal_read`, `tab_elements` and `tab_screenshot` return untrusted content and their descriptions say so.
  - Browser actions (`src/shared/pageactions.js`) reach only the one tab the user attached in its right-click menu, while it shows a web page. Their page scripts run in an isolated world, never the page's, and act on an element only if it is still the one the bar named and nothing covers it. A fill never presses Enter.
- **The demo stays fake.** `src/demo/` answers every `window.acc` call from made-up data: no network call, no secret, and the source bar stays on. It stores one thing, the Light | Dark choice as `houston.theme` in localStorage (`src/demo/theme.js`, owner's roadmap item); nothing else, and no user data. A new call in `src/preload/shell.cjs` needs an answer in `src/demo/acc.js` (`tests/demo.test.js` fails otherwise), and renderer paths stay relative so the same files serve under `acc://shell/` and on Pages.
- **Nothing personal in tracked files.** Per-machine values (the quick links, News sources, the Feed index) live in `%APPDATA%\ai-command-center\settings.json`, read with neutral defaults by `src/shared/settings.js`. Tests use `example.com` hosts.
- **Logic goes in `src/shared/`, with a test.** Main and renderer code stays thin enough to be covered by the smoke run.
- **Keyboard.** Ctrl+L and Ctrl+R belong to PowerShell when the terminal has focus. Don't add them to the app menu. Everything else a browser expects (Ctrl+T/W/F, Ctrl+Tab, Ctrl+1 to 9, zoom) is in the menu. A focused terminal keeps every Ctrl+letter key but Ctrl+K and Ctrl+T (owner's call 2026-12-03); the menu shortcuts it lets through, Stop All's included, are `appKey()` in `src/shared/menu.js`.
- **Docs move with code.** Update `README.md`, `src/README.md`, `docs/` and this file when a change makes them untrue, and the user docs on the site too ([Docs site](#docs-site) below). Keep the root README short: one-line descriptions, commands and tables; detail goes in the site's docs. Every ticked roadmap item gets a `docs/CHANGELOG.md` line in the same commit, tagged with its phase in italics.
- **Commits:** plain imperative sentences, no Conventional Commit prefixes. An outside contributor signs off each one under the DCO (`git commit -s`); CI's `dco` job checks their pull requests (`scripts/check-dco.sh`), and a pull request from a branch in this repo or from a bot is exempt.
- **Licence:** GPL-3.0-or-later. A new runtime dependency must have a GPL-3.0-compatible licence (MIT, BSD, Apache-2.0, LGPL, GPL); say which in the PR body.
- **Never commit** `.env*`, `node_modules/`, `.smoke/`, or any absolute local path (a user profile or workspace drive path). The repo was public and is meant to be again, so treat anything committed as published.

## Docs site

The user docs live at [houston.ai-automation-tools.dev/docs/](https://houston.ai-automation-tools.dev/docs/), in the
`ai-automation-tools/houston-site` repo's `docs/` (cloned beside this one as `../houston-site`). This repo has no user
guide any more, so a change a user can see is not finished until the page that describes it is true.

**A change needs a docs update when it** adds a feature or changes how one behaves; fixes a bug the docs describe,
work around or list as a known limit; adds, renames or removes a setting, `.env` variable, file location, command,
keyboard shortcut, menu item, MCP tool or tool argument; or changes what the security model allows. A refactor,
a test or a change no user can notice needs none.

| The change touches | Page in `houston-site/docs/` |
|:---|:---|
| Install, the launcher, `settings.json`, where files and logs live | `setup.html` |
| Registering the MCP server with an agent CLI | `claude-code.html` |
| The window: tray, sidebar row, menu bar, small windows, theme, links into the docs | `window.html` |
| Home, the browser, terminals, workspaces, profiles | `home.html`, `browser.html`, `terminals.html`, `workspaces.html`, `profiles.html` |
| The command palette and the sidebar's search box | `command-palette.html` |
| The Settings tab and the controls page | `settings.html` |
| The chat pane | `chat.html` |
| Health and the diagnostics bundle; Connections; the Projects page | `health.html`; `connections.html`; `projects.html` |
| A sidebar tab: Files, Bookmarks, Recent, News, Feed, MCP, Cron, Git, Dev, Agents, Logs, Integrations | `files.html`, `bookmarks.html`, `recent.html`, `news.html`, `feed.html`, `mcp-tab.html`, `cronsole.html`, `git.html`, `dev-servers.html`, `agents.html`, `logs.html`, `integrations.html` |
| A new part of the window or a new sidebar tab | A page of its own, a card on `features.html` and the intro page, and a topic in `src/shared/helpdocs.js` named for its `data-panel` (the site's `AGENTS.md` says how) |
| What a page, an agent or the app's processes may do | `security-model.html` |
| The Core running at logon, `core.log` | `core-at-logon.html` |
| MCP tools, their arguments and the variables they read | `mcp-server.html` (and the tool list in `claude-code.html`) |
| Branches, checks, the roadmap routine | `contributing.html` |

**How:**

1. Edit the page's HTML by hand in `../houston-site` on a `docs/<topic>` branch. A scheduled run works in a worktree of the site, not its checkout, and names the site branch exactly as its own (`roadmap/auto-<date>`): the org PR sweep pairs the two by that name and merges the site PR first. A new `h2`/`h3` needs an `id`,
   `tabindex="-1"` and an entry in the page's "On this page" list; a new page goes in every page's sidebar (that
   repo's `AGENTS.md`, and the `docs-site` skill where it's installed, say how).
2. Open the site PR, link it from this repo's PR and back, and merge it when this one merges, not before: the
   docs describe `main`.
3. Every PR here says **`Docs site:`** in its body: the site PR's link, or `no change` with the reason.
   A scheduled run that can't reach `../houston-site` lists the pages and what to change under that line instead,
   and leaves the item `- [ ]` with a note, so the docs update isn't lost.

## Won't

These stay out unless a new ADR in `docs/decisions/` says otherwise:

- Forking Chromium or BrowserOS, or switching the runtime away from Electron.
- A bundler, a TypeScript build step, React or any UI framework.
- A hosted backend, accounts, sync, or telemetry of any kind.
- Rebuilding what Cronsole already does. Integrate over its MCP server. (Project Hub's engine is part of Houston since [ADR-005](docs/decisions/adr-005-project-hub-built-in.md).)
- Writing an editor. The IDE pane embeds code-server or OpenVSCode Server.
- Workarounds that patch or monkey-patch Chrome extensions to make them run.
- A built-in agent loop, model router or prompt framework. Agent CLIs are governed backends (ADR-004).
- A home-made sandbox. Containment is the operating system's.
- Chat-channel gateways (Telegram, Discord, Slack).
- Installing or running anything straight from a feed or catalogue item. Discover, install, attach and run are separate steps.
- A prompt or a UI toggle as a security control. Every control names what enforces it.
- Bumping Electron's major version without rerunning `npm run spike:extensions` and recording the result in ADR-001.

## Dependencies

`node_modules/` in a routine worktree is a junction to the real checkout. **Don't run
`npm ci` or `npm install` there**: `npm ci` deletes `node_modules`, which would wipe the
real checkout's copy, including the Electron binary. An item that needs a dependency
change gets `- [!]` with the reason, for Mike to install by hand.

## Done means

A roadmap item is done when its code is in, `npm run lint` and `npm test` pass, the docs
it made untrue are fixed (the site's pages included, with the PR's `Docs site:` line filled
in; see [Docs site](#docs-site); a new part of the window or a new sidebar tab gets a page of its own), the changelog has its line, and the item is `- [x]` with a
dated note.

## Claude Code only

To try the app's MCP server from Claude Code, see [MCP server](https://houston.ai-automation-tools.dev/docs/mcp-server.html) in the docs.
