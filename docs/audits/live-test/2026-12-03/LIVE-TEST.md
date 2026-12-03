# Live test — 2026-12-03

Hands-on testing of Houston on `mike_desktop`, starting at `3ba0b94` (level with `origin/main` at `79326cc`), on Electron 45.5.0 and Windows 11. These are working notes for one session: findings go in as they're found, and fixes ship in batches by PR to `main`. Once every finding is closed, this folder moves out of the repo, as the 2026-11-27 UI/UX audit did.

Statuses: **open** · **fixed** (shipped in a batch below) · **decision** (waiting on Mike) · **not a bug** · **deferred** (to the roadmap)

## Batches

| Batch | Findings | Shipped |
|:---|:---|:---|
| 1 | #1, #2, #3, #4, #6, #7 | PR from `mike_desktop`, 2026-12-03 |

## Findings

| # | Area | Finding | Status |
|:---|:---|:---|:---|
| 1 | Terminals | Every Ctrl menu shortcut was dead while a terminal had focus, which is almost always (a new terminal takes focus). | fixed |
| 2 | Stop All | Ctrl+Shift+Backspace didn't stop anything from a terminal, where agent sessions run. Same cause as #1. | fixed |
| 3 | Menu | The View menu "isn't there": the menu bar is hidden until Alt is pressed (`autoHideMenuBar`). | fixed (a setting) |
| 4 | Docs | The guide's Terminals section never mentioned Ctrl+` or Ctrl+Shift+`. | fixed |
| 5 | Terminals | Ctrl+K, Ctrl+B, Ctrl+T and Ctrl+W still go to the shell from a terminal, not to Houston. | decision |
| 6 | Terminals | A new terminal started in the home folder. Mike wants the sidebar's primary folder by default, with a setting to pick another. | fixed (a feature) |
| 7 | Settings | A dropdown with a long choice grew wider than the pane and put a horizontal scrollbar under Settings. | fixed |

### 1, 2. App shortcuts swallowed by a focused terminal

- **Repro:** open a terminal (it takes focus) and press Ctrl+`. Nothing happens. Ctrl+B and Ctrl+K type `^B^K` at the prompt.
- **Cause:** xterm turns every Ctrl chord into a control character and cancels the key event, so Electron's menu accelerator never fires. `clipboardKeys()` in `src/renderer/terminal.js` only let copy and paste through. Ctrl+Shift+Backspace becomes `^H` (`@xterm/xterm/src/common/input/Keyboard.ts:84`). That broke AGENTS.md's rule that Stop All keeps its hotkey.
- **Fix:** `appKey()` in `src/shared/menu.js` lists the menu shortcuts a terminal lets through: Ctrl+`, Ctrl+Shift+`, Ctrl+Shift+Backspace, Ctrl+(Shift+)Tab, Ctrl+1–9, Ctrl+, and Ctrl+Shift+F/L/T/I. Plain Ctrl+letter stays with the shell. The terminal's key handler returns `false` for those keys, so xterm leaves them to the menu.
- **Verified:** a test in `tests/shells.test.js`. On a throwaway-profile instance with a terminal focused, Ctrl+` hid the panel and showed it again, and Ctrl+B still reached PowerShell. Stop All wasn't pressed live, because the test instance shares the real Core.
- **Files:** `src/shared/menu.js`, `src/renderer/terminal.js`, `tests/shells.test.js`, `tests/README.md`, `README.md`, `docs/guide/features.md`, `AGENTS.md`, `docs/CHANGELOG.md`.

### 3. Hidden menu bar

- **Repro:** look for File / View / Extensions. They show only after Alt is pressed (`autoHideMenuBar: true` in `createWindow()`), and nothing on screen says so.
- **Fix (Mike's call: make it a setting):** **Settings › General › Menu bar** offers *Show when Alt is pressed* (the default, today's behaviour), *Always show* and *Never show*. It's `menuBar` in `layout.json`, checked by `layoutPrefs()` / `prefChange()` in `src/shared/prefs.js`. `applyMenuBar()` in `src/main/main.js` applies it at start and on change. The menu stays set while hidden, so its accelerators keep working.
- **Verified:** tests in `tests/prefs.test.js`. Live, on a throwaway profile: *Always* at start shows the bar and the layout fits under it. *Never* at start: Alt shows nothing and Ctrl+B still toggles the sidebar. Never → Always from Settings shows the bar at once and re-fits, and the choice is saved to `layout.json`. Always → Alt from Settings hides the bar, and Alt brings it up again.
- **Files:** `src/shared/prefs.js`, `src/main/main.js`, `src/renderer/prefs.js`, `src/demo/acc.js`, `tests/prefs.test.js`, `docs/guide/features.md`, `src/README.md`, `docs/CHANGELOG.md`.

### 4. Terminal shortcuts missing from the guide

`docs/guide/features.md`'s Terminals section now lists Ctrl+` and Ctrl+Shift+`, and which keys stay with the shell. The README's shortcut table already listed them. It now also says which Ctrl+letter keys don't reach Houston from a terminal.

### 5. Ctrl+letter shortcuts from a terminal

Kept with the shell on purpose: PSReadLine, Git Bash's readline, vim and agent CLIs use them. As a result, the palette (Ctrl+K) can't be opened from a terminal by keyboard. Making Ctrl+K an app key is a one-line change in `APP_KEYS` if Mike prefers it.

### 6. Where a new terminal starts

- **Was:** with no workspace folder, `term:create` got no folder and `safeCwd()` fell back to `os.homedir()`.
- **Now:** a new terminal starts in the Files tree's first folder. Hub's **Projects** group has no path of its own, so it counts as the folder its projects share. **Settings › Startup › Terminals open in** offers that default, each top-level sidebar folder, and the home folder. A saved folder that's no longer in the tree stays listed. A workspace's own folder and **Terminal here** still win. If the setting names a folder that's gone, `safeCwd()` still falls back to home.
- **How:** `rootFolders()` in `src/shared/tree.js` turns the scan's top level into folders. `terminalStart()` and the `terminalFolder` check (an absolute path on a drive, `home`, or empty for the default; no network path, `..` or control characters) live in `src/shared/prefs.js`. Main keeps the last scan's folders from `hub:scan`. If no scan has come back yet, it asks Hub and waits up to two seconds.
- **Verified:** tests in `tests/tree.test.js` and `tests/prefs.test.js`. Live, on a throwaway profile: by default the terminal opened in the Projects group's folder. Picking Documents in Settings saved that folder, and the next **+** opened there. With Business-Analysis saved, the startup terminal opened there.
- **Not changed:** `terminal_run` (MCP) without a folder still uses the active terminal's folder, then the workspace's, then home.
- **Files:** `src/shared/tree.js`, `src/shared/prefs.js`, `src/main/main.js`, `src/renderer/prefs.js`, `src/demo/acc.js`, `tests/tree.test.js`, `tests/prefs.test.js`, `tests/README.md`, `src/README.md`, `docs/guide/features.md`, `docs/CHANGELOG.md`.

### 7. Settings dropdowns wider than the pane

`.pref select` had `width: auto` with no cap, so a long option label (a deep folder path in #6) widened the select past the pane. It's now capped with `max-width: 100%` and `text-overflow: ellipsis` (`src/renderer/styles.css`). Checked live with the longest folder selected.

## Not app bugs (found on the way)

- **`mike_desktop` 45 commits behind main.** Since 2026-11-27 22:00, every run of the daily `Update All Repos` sync had failed on Houston, with conflicts in `AGENTS.md`, `docs/CHANGELOG.md` and `src/demo/harness.js`. PR #77 had been squash-merged, later PRs touched the same lines before the sync ran, and no push ever recreated the deleted remote branch. Resolved by merging `origin/main` (`3ba0b94`). Squash merges can cause it again. Two fixes are still open: merge `mike_desktop` PRs with a merge commit, or make `Sync-Repos.ps1` reset a branch whose content is all on main.
- **Electron 45.5.0 has no install script.** `npm install` removes `dist\` and the binary downloads on first `electron .`. That's expected, and `allowScripts` doesn't need it.

## Coverage

| Area | Tested | Notes |
|:---|:---|:---|
| Terminals: open, toggle, shortcuts, start folder | yes | #1, #4, #5, #6 |
| Stop All | hotkey path only | #2; button and tray not pressed (shares the real Core) |
| Menu bar, Settings › General and Startup | yes | #3, #6, #7 |
| Browser tabs, address bar, downloads | | |
| Sidebar: Files, Bookmarks, Recent | | |
| Sidebar: Git, Dev, Cron, News | | |
| Agents, Integrations, Logs, approvals | | |
| Workspaces | | |
| Command palette | | |
| Chat pane | | |
| Settings, Health, Connections | | |
| Start page, new tab | | |
