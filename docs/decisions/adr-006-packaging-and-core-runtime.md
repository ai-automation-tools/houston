<h1 align="center">📦 ADR-006: Packaging and the Core Runtime</h1>

<p align="center">
  <em>Which Node the packaged Core runs on, where its files live, and how an update replaces the app while the Core keeps sessions running.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-accepted-22C55E?style=for-the-badge" alt="Status: accepted">
  <img src="https://img.shields.io/badge/door-one--way_once_an_installer_ships-F59E0B?style=for-the-badge" alt="One-way once an installer ships">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-decisions-6B7280?style=for-the-badge" alt="Back to decisions"></a>
</p>

---

**Date:** 2026-12-10 · **Decided by:** the owner, 2026-12-10 (build it unsigned until there is a certificate) · **Serves:** the installer and signed-update items in the [roadmap](../ROADMAP.md) · **Audit:** 2026-12-09, HOU-RELEASE-004

## Context

Today the Core runs as `node core/main.js` from a checkout: Houston starts it with the `node` on `PATH`, and [`Register-HoustonCore.ps1`](../../scripts/Register-HoustonCore.ps1) registers a logon task that runs the same `node.exe` under `conhost --headless`. An installed Houston can't assume Node is on the machine, so before any packager PR this decides:

1. **Which Node runs the Core.** The Core needs Node 24: `node:sqlite` (the database), `koffi` (Windows APIs), and `@microsoft/mxc-sdk` (containers).
2. **Where the Core's files live**, given that the Core outlives the window (it runs at logon, and sessions keep running with the window closed, [ADR-004](adr-004-core-companion-process.md)).
3. **How an update replaces the app while the Core runs.** Windows won't overwrite a running `.exe` or a loaded `.node` file.

Facts checked on 2026-12-10, on this machine:

- Electron 45.6.1's own Node, run with `ELECTRON_RUN_AS_NODE=1`, is v24.23.0, and has `node:sqlite`. `koffi` and `@microsoft/mxc-sdk` load in it.
- The Core started on it (`electron.exe core/main.js` with `ELECTRON_RUN_AS_NODE=1`), migrated a fresh database to schema 15, and opened its pipe.
- With the abuse suite run on it, so the Core ran on Electron's Node, AT-01 (private folders) and AT-04 (hosts) passed. AT-10 failed its control only because the test's sub-agent script runs `process.execPath` inside the container without `ELECTRON_RUN_AS_NODE`, so it got the Electron GUI binary. That is the test's choice of executable, not the Core. A packaged build would set `HOUSTON_NODE` for agent scripts, or keep a Node toolchain grant as it does today.
- Cronsole already runs this way (`src/main/cronsole.js`, `ELECTRON_RUN_AS_NODE`).

## Options considered

| | A. Electron's Node, from the app's own install folder | B. A bundled `node.exe` in a runtime folder outside the app | C. Require Node on PATH |
|:---|:---|:---|:---|
| **Size** | Nothing extra | About 80 MB more | Nothing extra |
| **Node version** | Moves with Electron; a Core that needs a newer Node waits for Electron | Chosen and updated on its own | The user's; can be anything |
| **Update while the Core runs** | The installer must stop the Core first, or install each version in its own folder | The app updates freely; the runtime folder updates only when the Core is stopped | The app updates freely |
| **Logon task** | Points at `Houston.exe` with `ELECTRON_RUN_AS_NODE` (Cronsole's pattern) | Points at the runtime folder's `node.exe` | As today |
| **Signing** | One signed binary | Two (Node's own signature is Node's, not ours) | Not ours |
| **Supply chain** | One runtime to patch | Two runtimes to patch | Not ours to patch, so not ours to vouch for |

C is ruled out: an installer that needs a separate Node install isn't an installer.

## Decision

**A, with per-version install folders and a stop-then-swap update:**

- The Core runs on Electron's Node with `ELECTRON_RUN_AS_NODE=1`, from the installed version's folder. One runtime, one signature, one thing to patch.
- The Core's data stays where it is (`%LOCALAPPDATA%\houston-core` and its siblings; the rename is [DEVEX-002](../ROADMAP.md)'s call, made before the first installer). Only code lives in the install folder.
- An update never replaces files under a running Core. The updater asks the Core (`core.status`) whether any session is running. If none is, it stops the Core (`Stop-ScheduledTask`, the same graceful stop as today), installs, and starts the new Core. If one is, it waits and says so on the Health page. This is the roadmap's "never apply while a session runs" rule.
- The logon task is rewritten by the installer to point at the installed `Houston.exe`, never at a checkout.
- Agents that need Node get it through the toolchain grant they have today (`program.pathDirs`), not from `process.execPath`.

What A costs: the Core can't use a Node feature until Electron ships it, and an update waits for a quiet moment. Both are acceptable while Electron tracks Node's current line, as it does today (Electron 45 on Node 24).

**Revisit if** Electron's Node falls behind a feature the Core needs, or if users report updates that wait too long because a session is always running. B is then the way out: the Core's code is already plain ES modules with no build step, so moving it to a separate runtime folder is a packaging change, not a code change.

## As built (2026-12-10)

- **One install folder, not one per version.** The installer stops the Core before it copies anything, and refuses while a session runs, so files are never replaced under a running Core and a second folder buys nothing. It installs per user, with no admin, to `%LOCALAPPDATA%\Programs\ai-command-center` (the package name, kept with the data folders until DEVEX-002's rename).
- **The logon task** runs `conhost --headless cmd /c "set ELECTRON_RUN_AS_NODE=1&& Houston.exe core\main.js --exit-with-parent"`. A task can't set an environment variable, so `cmd` does, and because `cmd` outlives a killed conhost, the Core watches `cmd`'s parent (conhost) instead (`core/main.js`, `processInfo`). Checked: ending the task stops the Core with `core.stop` "its parent process ended".
- **The installer** is electron-builder's one-click NSIS (`npm run dist`, `scripts/dist.mjs`), with `build/installer.nsh` calling `Register-HoustonCore.ps1`: `-StopForUpdate` before an update (exit 2 and a message while a session runs; a Core it can't ask is treated as busy), `-StartNow` after install, `-Unregister` and an offer to delete the data on uninstall. electron-builder is pinned in `dist.mjs` and fetched by `npx`, not kept in the lockfile: it never ships, and its dependency tree would fail `npm audit` for code no user runs.
- **`asar` is off and native modules aren't rebuilt.** The Core reads its own files and loads `koffi` and `node-pty` from disk on Electron's Node; both ship prebuilt binaries for it.
- **A backup before each update, and a way back** (2026-12-28). After the files are copied and before the new Core starts, the installer runs `Register-HoustonCore.ps1 -BackupForUpdate`: the database and the window's own files go to `backups\pre-update-<time>` in the Core's data folder, the newest three kept. `-RestoreBackup` puts one back after the older installer has run, keeping what it replaces, and the Core's next start records a `db.restored` audit event ([core/README.md](../../core/README.md#backup-before-an-update-and-the-way-back)). Tested on throwaway folders, not through a real install.
- **The icon** (2026-12-28) is `build/icon.ico`, which electron-builder puts on `Houston.exe` and the installer; it ships in the package too, for the window and the tray.
- **Not yet:** a code-signing certificate (the owner's), and an install and uninstall on a clean machine (the uninstaller's *delete data* answer is untested here, because on the build machine it would delete real data).

## Consequences

- The packager PR (electron-builder, roadmap) follows this ADR, accepted 2026-12-10.
- `Register-HoustonCore.ps1` keeps its checkout mode for development and gains an installed mode.
- The Core already records the Node version it runs on in its `core.start` event and log line (HOU-RELEASE-004), so a mismatch shows up in the audit log and the diagnostics bundle.

---

<p align="center">
  <a href="README.md">← Decisions</a> ·
  <a href="../ROADMAP.md">Roadmap →</a>
</p>
