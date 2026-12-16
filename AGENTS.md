# AGENTS.md — Houston

Instructions for any agent working in this repo (every agent CLI reads this file), including the roadmap
routine that runs twice a week. Before changing code, read `docs/ROADMAP.md` and the ADR in
`docs/decisions/` for the area you touch; for product scope or the harness, also `docs/product/spec.md`
and `docs/product/harness-requirements.md`.

## What this is

A Windows desktop app: a browser, PowerShell terminals and a sidebar over the user's project folders in
one Electron window, plus an agent harness (an MCP server the app exposes and a chat pane). Project Hub's
engine is built in (`src/main/projecthub/`, ADR-005); there is no Hub server, address or token.

**The harness.** [ADR-004](docs/decisions/adr-004-core-companion-process.md) adds a companion process, the Core, under `core/`. It launches agent CLIs as identities inside OS containers, decides policy, runs the MCP gateway, holds secrets and writes audit. Houston is its client: it shows and asks, and never enforces. `core/` follows the same conventions as `src/` (plain JS ES modules with JSDoc types, `node:test`, no bundler; the preload is CommonJS). Inside `core/`: `policy` and `audit` import nothing from `runner` or `gateway`, only `vault` touches secret values, and nothing binds beyond `127.0.0.1`.

**Ship:** work on `mike_desktop`, PR into `main`. The repo is public: treat anything committed as published.

## Verify

```powershell
npm run lint     # node --check on every .js/.cjs/.mjs in src, scripts, tests
npm test         # unit tests
npm run coverage # the same tests with line/branch coverage (report-only in CI)
npm run smoke    # the real app on a throwaway profile; needs a desktop session (-- --live adds the Cronsole checks)
npm run demo     # builds the browser demo into _site/
```

`npm run lint` and `npm test` must pass on every change; CI runs both (on Windows and Ubuntu), and the org
PR sweep won't merge a red PR. Run `npm run smoke` when you touch `src/main/`, `src/preload/` or
`src/renderer/` and have a desktop session. `npm run scan:secrets` (gitleaks) before anything goes public.
`npm run gate` before a release: it passes only if the newest saved abuse run (`node abuse/run.js`, all
tests, this machine, not elevated) covered this exact code, native packages, Node major and Windows build,
with every inconclusive attempt waived in `abuse/gate.js`, and the installed Electron is the lockfile's.

## Security

Every module's full rule is in [`docs/security-invariants.md`](docs/security-invariants.md). Read its
entry before touching that module; a new surface adds its entry there in the same PR. The cross-cutting ones:

- Browser tabs are `sandbox: true` with `contextIsolation: true`; pages get no permission outside `src/shared/permissions.js`.
- Every IPC handler goes through `handle()` / `on()`, which refuse any sender but the shell view.
- No IPC message, MCP call or URL passes a shell path, a script path or arguments.
- `terminal_run`, `cron_run`, `tab_click` and `tab_fill` wait for the user's click. Don't add a way around the click.
- Nothing listens on a network port beyond the listeners ADR-004 and ADR-007 allow, all on `127.0.0.1`.
- `.env` stays gitignored and out of `process.env`; the chat's key never reaches the renderer or a terminal.
- Only the vault stores or opens a secret, and no Control API method returns one.
- No "allow always", and no approval from an MCP tool or the chat.
- Stop All stays on the navbar, unconfirmed, and the operator's alone.
- A session never inherits the user's environment (`inheritDefaultEnvironment` stays `false`).
- Nothing crosses profiles: a new query over identities, servers or secrets filters by profile.
- A new method that answers an ask, loosens a grant or writes a secret goes in `ADMIN_METHODS` in the same change.

## Standards

- **The demo stays fake.** `src/demo/` answers every `window.acc` call from made-up data. A new call in `src/preload/shell.cjs` needs an answer in `src/demo/acc.js` (`tests/demo.test.js` fails otherwise).
- **Nothing personal in tracked files.** Per-machine values live in `%APPDATA%\ai-command-center\settings.json`, read with neutral defaults by `src/shared/settings.js`. Tests use `example.com` hosts.
- **Logic goes in `src/shared/`, with a test.** Main and renderer code stays thin enough for the smoke run to cover.
- **Keyboard.** Ctrl+L and Ctrl+R belong to PowerShell when a terminal has focus; don't add them to the menu. A focused terminal keeps every Ctrl+letter but Ctrl+K and Ctrl+T; what it lets through is `appKey()` in `src/shared/menu.js`.
- **Docs move with code.** Update `README.md`, `src/README.md`, `docs/` and this file when a change makes them untrue. Every ticked roadmap item gets a `docs/CHANGELOG.md` line in the same commit, tagged with its phase in italics.
- **Commits:** plain imperative sentences, no Conventional Commit prefixes. Outside contributors sign off under the DCO (`git commit -s`; CI's `dco` job checks).
- **Licence:** GPL-3.0-or-later. A new runtime dependency needs a GPL-3.0-compatible licence; say which in the PR body.
- **Never commit** `.env*`, `node_modules/`, `.smoke/`, or any absolute local path.

## Docs site

The user docs live at [houston.ai-automation-tools.dev/docs/](https://houston.ai-automation-tools.dev/docs/), in the
`ai-automation-tools/houston-site` repo's `docs/` (cloned beside this one as `../houston-site`). A change a user
can see is not finished until the page that describes it is true. That means a feature or behaviour change; a
bug the docs describe; a setting, `.env` variable, file location, command, shortcut, menu item, MCP tool or
argument added, renamed or removed; or a change to what the security model allows.

| The change touches | Page in `houston-site/docs/` |
|:---|:---|
| Install, the launcher, `settings.json`, files and logs · the Core at logon | `setup.html` · `core-at-logon.html` |
| The window (tray, sidebar row, menu bar, theme) · Home, browser, terminals, workspaces, profiles | `window.html` · `home.html`, `browser.html`, `terminals.html`, `workspaces.html`, `profiles.html` |
| Command palette · Settings · chat · Health, Connections, Projects | `command-palette.html` · `settings.html` · `chat.html` · `health.html`, `connections.html`, `projects.html` |
| A sidebar tab | Its page (`files`, `bookmarks`, `recent`, `news`, `feed`, `mcp-tab`, `cronsole`, `git`, `dev-servers`, `agents`, `logs`, `integrations`) |
| A new part of the window or sidebar tab | A page of its own, a card on `features.html` and the intro page, and a topic in `src/shared/helpdocs.js` named for its `data-panel` |
| What a page, an agent or the app's processes may do | `security-model.html` |
| MCP tools and their arguments · registering with an agent CLI · branches, checks, the routine | `mcp-server.html` (and `claude-code.html`'s tool list) · `claude-code.html` · `contributing.html` |

**How:** edit the HTML by hand in `../houston-site` per that repo's `AGENTS.md` and the `docs-site` skill. A
scheduled run works in a worktree of the site and names its branch exactly as its own (`roadmap/auto-<date>`):
the org PR sweep pairs the two by name and merges the site PR first. Link the two PRs both ways and merge the
site PR when this one merges, not before. Every PR here says **`Docs site:`** in its body: the site PR's
link, or `no change` with the reason. A run that can't reach `../houston-site` lists the pages and changes
under that line and leaves the item `- [ ]` with a note.

## Won't

These stay out unless a new ADR in `docs/decisions/` says otherwise:

- Forking Chromium or BrowserOS, or leaving Electron. A bundler, a TypeScript build step, React or any UI framework.
- A hosted backend, accounts, sync, or telemetry of any kind.
- Rebuilding what Cronsole does: integrate over its MCP server.
- An editor of our own (the IDE pane embeds code-server or OpenVSCode Server), or patching Chrome extensions to make them run.
- A built-in agent loop, model router or prompt framework (agent CLIs are governed backends), or a home-made sandbox (containment is the OS's).
- Chat-channel gateways (Telegram, Discord, Slack).
- Installing or running anything straight from a feed or catalogue item: discover, install, attach and run are separate steps.
- A prompt or a UI toggle as a security control: every control names what enforces it.
- An Electron major bump without rerunning `npm run spike:extensions` and recording the result in ADR-001.

## Dependencies and done

`node_modules/` in a routine worktree is a junction to the real checkout. Don't run `npm ci` or `npm install`
there: it would wipe the real checkout's packages, Electron included. An item that needs a dependency change
gets `- [!]` with the reason, for Mike to install by hand.

A roadmap item is done when its code is in, lint and tests pass, the docs it made untrue are fixed (the
site's pages included, with the `Docs site:` line filled in), the changelog has its line, and the item is
`- [x]` with a dated note.
