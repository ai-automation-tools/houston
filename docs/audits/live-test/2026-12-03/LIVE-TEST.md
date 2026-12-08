# Live test — 2026-12-03

Hands-on testing of Houston on `mike_desktop`, starting at `3ba0b94` (level with `origin/main` at `79326cc`), on Electron 45.5.0 and Windows 11. These are working notes for one session: findings go in as they're found, and fixes ship in batches by PR to `main`. Once every finding is closed, this folder moves out of the repo, as the 2026-11-27 UI/UX audit did.

Statuses: **open** · **fixed** (shipped in a batch below) · **decision** (waiting on Mike) · **not a bug** · **deferred** (to the roadmap)

## Batches

| Batch | Findings | Shipped |
|:---|:---|:---|
| 1 | #1, #2, #3, #4, #6, #7 | PR #110, 2026-12-03 |
| 2 | #5, #8 | PR #111, 2026-12-03 |
| 3 | #9, #11, #12 | PR #112, 2026-12-03 |
| 4 | #10, #13, #14, #15 | PR #113, 2026-12-03 |
| 5 | #16 to #22 | PR #126, 2026-12-08 |
| 6 | #24 to #27 | PR #127, 2026-12-08 |
| 7 | #23 | PR #128, 2026-12-08 |

## Findings

| # | Area | Finding | Status |
|:---|:---|:---|:---|
| 1 | Terminals | Every Ctrl menu shortcut was dead while a terminal had focus, which is almost always (a new terminal takes focus). | fixed |
| 2 | Stop All | Ctrl+Shift+Backspace didn't stop anything from a terminal, where agent sessions run. Same cause as #1. | fixed |
| 3 | Menu | The View menu "isn't there": the menu bar is hidden until Alt is pressed (`autoHideMenuBar`). | fixed (a setting) |
| 4 | Docs | The guide's Terminals section never mentioned Ctrl+` or Ctrl+Shift+`. | fixed |
| 5 | Terminals | Ctrl+K, Ctrl+B, Ctrl+T and Ctrl+W still go to the shell from a terminal, not to Houston. | fixed (Ctrl+K and Ctrl+T) |
| 6 | Terminals | A new terminal started in the home folder. Mike wants the sidebar's primary folder by default, with a setting to pick another. | fixed (a feature) |
| 7 | Settings | A dropdown with a long choice grew wider than the pane and put a horizontal scrollbar under Settings. | fixed |
| 8 | Start and new tab | The start page looked like a document and couldn't be clicked; a new tab had almost nothing on it. Mike's call: one Home page for both. | fixed (a feature) |
| 9 | Home | On Home's Workspaces card, the current workspace's row and **Add one** did nothing visible. | fixed |
| 10 | Recent | The same folder can show twice in Recent (and Home's Continue), once as `D:\work\notes` and once as `D:/work/notes`: terminal entries aren't matched across slash styles. | fixed |
| 11 | Workspaces | The only list of workspaces outside Home is the 🧭 button at the top of the sidebar, which reads as a title, not a menu. | fixed |
| 12 | Workspaces | The 🧭 menu was Windows' plain native menu, with a long `npm run ctl` line for making a profile. Mike's call: a richer menu, without the npm line. | fixed |
| 13 | Terminals | Houston starts its terminal in the home folder, not the sidebar's first folder, though a new terminal opens in the right place. | fixed |
| 14 | Menu bar | **File**, **View**, **Extensions** didn't make sense: New Terminal under View, the tab list under File. Mike's call: lay it out like VS Code. | fixed |
| 15 | Home | Cards sit in rows, so a short card (Workspaces) leaves a large gap above the next one (Feed). Mike's call: stack them with even spacing. | fixed |
| 16 | Address bar | On Home (and over Settings), typing in the address bar opened the suggestion list underneath the page, so nothing showed. | fixed |
| 17 | Recent | A file previewed from the Files tree (`acc://doc/…`) never reached Recent, though the docs say Recent lists the files you open. | fixed |
| 18 | Sidebar | Most panels' plain buttons (Refresh, Home, Identities, Set up in Settings, Choose a workspace) were Chromium's grey default; the ones in a note were grey text on grey, near unreadable. | fixed |
| 19 | Files, palette | The scan walked into Python virtualenvs not named `venv`/`.venv` (`f5-venv/Lib/site-packages/...`), and a folder found by the palette showed a file icon. | fixed |
| 20 | Settings, Health | Settings › General › Menu bar still said "File, View and Extensions", and Health pointed to "View › Save diagnostics bundle", both from before #14. | fixed |
| 21 | Bookmarks | With Settings or the bookmark manager open, the address bar was blank but ☆ stayed live and bookmarked the page underneath. | fixed |
| 22 | Docs links | Each Docs, ?, F1 or palette **Docs:** click opened a new tab; ten clicks, ten tabs. | fixed |
| 23 | Terminals | Narrowing the window cuts the prompt line short (`…\My-I`) and widening doesn't bring it back, until the shell draws a new prompt. | fixed |
| 24 | Workspaces | A workspace whose folder isn't in Project Hub's tree left Files showing all of Hub, with nothing to say why. | fixed |
| 25 | Workspaces | Removing a workspace left its terminals running, hidden, with no way to show them again. | fixed |
| 26 | Workspaces | The Default workspace was **Houston** on Home's Workspaces card and **Default** in the 🧭 menu, its tooltip and the palette. | fixed |
| 27 | Workspaces | With **Start and new tab** on Home, the workspace open at launch lost its saved tabs at the first switch; every other workspace kept its own. | fixed |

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

Kept with the shell on purpose: PSReadLine, Git Bash's readline, vim and agent CLIs use them. As a result, the palette (Ctrl+K) can't be opened from a terminal by keyboard. Ctrl+T has the same problem: with the startup terminal focused, Ctrl+T doesn't open Home (seen while testing #8). **Mike's call:** Ctrl+K and Ctrl+T go to Houston from a terminal too (`APP_KEYS` in `src/shared/menu.js`, tested in `tests/shells.test.js`), and the other Ctrl+letter keys stay with the shell. Readline loses kill-line (Ctrl+K) and transpose (Ctrl+T) inside Houston's terminals. Verified live with a terminal focused: Ctrl+T opened Home, Ctrl+K opened the palette, and Ctrl+B still reached PowerShell as `^B`. (Synthetic key presses need a scan code: without one Chromium leaves `e.code` empty, and the key goes to the shell.)

### 6. Where a new terminal starts

- **Was:** with no workspace folder, `term:create` got no folder and `safeCwd()` fell back to `os.homedir()`.
- **Now:** a new terminal starts in the Files tree's first folder. Hub's **Projects** group has no path of its own, so it counts as the folder its projects share. **Settings › Startup › Terminals open in** offers that default, each top-level sidebar folder, and the home folder. A saved folder that's no longer in the tree stays listed. A workspace's own folder and **Terminal here** still win. If the setting names a folder that's gone, `safeCwd()` still falls back to home.
- **How:** `rootFolders()` in `src/shared/tree.js` turns the scan's top level into folders. `terminalStart()` and the `terminalFolder` check (an absolute path on a drive, `home`, or empty for the default; no network path, `..` or control characters) live in `src/shared/prefs.js`. Main keeps the last scan's folders from `hub:scan`. If no scan has come back yet, it asks Hub and waits up to two seconds.
- **Verified:** tests in `tests/tree.test.js` and `tests/prefs.test.js`. Live, on a throwaway profile: by default the terminal opened in the Projects group's folder. Picking Documents in Settings saved that folder, and the next **+** opened there. With Business-Analysis saved, the startup terminal opened there.
- **Not changed:** `terminal_run` (MCP) without a folder still uses the active terminal's folder, then the workspace's, then home.
- **Files:** `src/shared/tree.js`, `src/shared/prefs.js`, `src/main/main.js`, `src/renderer/prefs.js`, `src/demo/acc.js`, `tests/tree.test.js`, `tests/prefs.test.js`, `tests/README.md`, `src/README.md`, `docs/guide/features.md`, `docs/CHANGELOG.md`.

### 7. Settings dropdowns wider than the pane

`.pref select` had `width: auto` with no cap, so a long option label (a deep folder path in #6) widened the select past the pane. It's now capped with `max-width: 100%` and `text-overflow: ellipsis` (`src/renderer/styles.css`). Checked live with the longest folder selected.

### 8. Home: one page for start and new tab

- **Was:** `acc://start/` was a script-free document page with four cards: two repeated the same "No feed yet" note, runs showed raw timestamps, and nothing could be acted on. A new tab was the logo, one line of text, and Settings, Project Hub and Web Store buttons.
- **Now:** **Home**, built in the window (`src/renderer/home.js`), not as a document page, so it can be live and clickable. It's a tab in the strip like Settings. A new tab and an empty window show it, a page opened from it replaces it, and its × goes back to the tab it covered. It has a greeting, a search button for the palette, **Needs you** (only when something waits), links, and cards for Continue, Workspaces, Agents, Scheduled runs, Feed and News. **Settings › Start and new tab** turns each section on or off (`homeSections`). Mike picked Workspaces, Agents, Feed and News; Needs you, Continue, Scheduled runs and Links were added as necessary.
- **Found on the way:** a new tab's `tab:activated` reaches the shell before its `tab:created` (electron-chrome-extensions selects a tab as it's added), so the shell drops Home on whichever comes first.
- **Verified:** tests in `tests/home.test.js` and `tests/prefs.test.js`. Live, on a throwaway profile: Home at start, with the setting set to Home. A link on Home replaced it. Ctrl+T from a page brought Home back. Switching tabs kept Home in the strip. Closing the last tab showed Home. Typing an address from Home replaced it. ⚙ opened Settings, and Esc went back to Home. Home's × returned to the tab it covered. `npm run smoke`'s checks were rewritten for Home but not run (Stop All, as before).
- **Files:** `src/shared/home.js`, `src/renderer/home.js`, `src/renderer/app.js`, `src/renderer/index.html`, `src/renderer/styles.css`, `src/renderer/prefs.js`, `src/renderer/sidebar.js`, `src/main/feed.js`, `src/main/main.js`, `src/main/smoke.js`, `src/preload/shell.cjs`, `src/shared/feed.js`, `src/shared/prefs.js`, `src/shared/url.js`, `src/demo/acc.js`, `tests/home.test.js`, `tests/feed.test.js`, `tests/prefs.test.js`, `tests/README.md`, `src/README.md`, `docs/guide/features.md`, `docs/guide/setup.md`, `docs/product/harness-requirements.md`, `docs/CHANGELOG.md`.

### 9. Home's Workspaces card did nothing

- **Repro:** on Home, click the current workspace (Houston), or **Add one ›**.
- **Cause:** the current workspace's row has nothing to switch to, so it had no click, but every row highlighted on hover. **Add one** only selected the Files tab, which was already showing.
- **Fix:** **Add a workspace ›** (and **Add a workspace…** in the 🧭 menu) opens Windows' folder dialog in the sidebar's first folder (`workspace:pick` in `src/main/main.js`). The folder picked goes through `workspace:add` as before, which checks it and switches to it. `nodeAt()` in `src/shared/tree.js` finds it in the Files tree, so Files is scoped to it as with Open as workspace. Only rows that do something highlight. The Agents card reloads on a switch, because sessions start in the workspace's folder.
- **Verified:** a test in `tests/tree.test.js`. Live, on a throwaway profile: Add a workspace opened the dialog, and picking Documents added it and switched to it. Files was scoped to Documents, a terminal opened there, and the Agents card showed **Start**. Clicking Houston on Home switched back, and the Agents card showed "open a workspace to start one".

### 10. Recent listed one folder twice

- **Repro:** open a terminal from the Files tree (right-click a folder, **Terminal here**), and another in the same folder from elsewhere. Recent, and Home's Continue card, show the folder twice.
- **Cause:** the Files tree builds paths with forward slashes (`D:/work/notes`), while Windows and the terminal panel give backslashes. `pushRecent()` de-duplicated by the exact text.
- **Fix:** `pushRecent()` (`src/shared/recent.js`) keeps a drive path with backslashes, without a trailing one, and matches it ignoring case. A label that was the path follows it. `cleanRecent()` applies the same to a saved list and keeps only the newest of any duplicates, so lists saved before the fix clean themselves on the next read. URLs and Hub ids are left as they are.
- **Verified:** a test in `tests/recent.test.js`. Live, on the throwaway profile, whose list held the folder in both forms: Home's Continue card now shows it once, with backslashes.

### 11. The workspace menu didn't look like one

The 🧭 button (the current workspace's name, top left) opens the workspace menu, but nothing showed it was a button. It now has a ⌄ after the name (`button.brand::after` in `src/renderer/styles.css`), and its tooltip says it switches, adds and removes. The command palette (Ctrl+K) also lists every workspace as **Workspace: name**. Checked live.

### 12. A richer workspace menu

- **Was:** Windows' native popup menu, with ✓ marks, a "Remove …" line and an `npm run ctl -- profile.create …` line for making a profile.
- **Now:** a popover anchored under the button (`#space-menu` in `src/renderer/index.html`, built in `src/renderer/app.js`, styled like Home's cards):
  - Each workspace shows its folder ("All of Project Hub" for Default) and has a **current** pill.
  - **＋ Add a workspace…** opens the folder dialog.
  - **×** on hover removes a workspace; the first click arms it as a red **Remove**.
  - Profiles appear only when there's more than one.
  - A footer says Ctrl+K lists workspaces too.
  - Up and Down move between the buttons; Esc or a click outside closes it.
  - The browser pane is hidden while it's open, as with the palette.
  - The npm line is gone; the guide keeps how to make a profile.
- **Verified:** tests for `profileRows()`. Live, on the throwaway profile: the menu opened under the button; clicking Documents switched to it; the first click on **×** armed it without removing; Esc closed the menu.

### 13. The startup terminal opened in the home folder

- **Repro:** start Houston with **Terminals open in** left at its default. The terminal it opens starts in the home folder, while **+** opens one in the sidebar's first folder.
- **Cause:** Houston saves each workspace's terminal folders when the window closes and reopens them at start. A terminal that opened in the default place was saved by its path. The default used to be the home folder (#110 moved it), so that saved home folder kept coming back, and was saved again each time.
- **Fix:** main marks a terminal opened with no folder named as `auto` (`src/main/terminal.js`), and `folders()` saves it as `''`. `cleanFolders()` (`src/shared/workspaces.js`) keeps `''`, and the renderer already opened `''` as a terminal with no folder named, so it reopens wherever **Terminals open in** points then.
- **Verified:** a test in `tests/workspaces.test.js`. Live, on the throwaway profile with the home folder saved: Houston started in it, as reported. After closing that terminal, opening one with **+** and closing the window, `workspaces.json` held `""`. On the next start the terminal opened in the profile's **Terminals open in** folder.
- **Note:** a home-folder terminal saved before this fix keeps reopening there until it's closed once; Mike's own saved one was cleared by hand when Houston restarted.

### 14. Menus laid out like VS Code's

- **Now:** **File** (New Tab, Reopen Closed Tab, Add a Workspace…, Save Page As…, Settings, Close Tab, Close to Tray, Exit), **Edit** (Undo, Redo, Cut, Copy, Paste, Select All, Find in Page, Search Everything), **View** (Command Palette…, Sidebar, Terminal, Chat, Reload Page, zoom), **Go** (Back, Forward, Go to Address Bar, Next Tab, Previous Tab, Switch to Tab ›), **Terminal** (New Terminal, Stop All Agent Sessions), **Extensions**, **Help** (Connections, Health, Save Diagnostics Bundle, both developer tools).
- **Keys:** every shortcut is the one it was. Edit's are shown with `registerAccelerator: false`, so the focused view keeps them and Ctrl+C stays a terminal's interrupt. No `&` mnemonics, because Alt+F and Alt+B move by word in PowerShell.
- **Verified:** live, on the throwaway profile: each menu opened with these items, and `ping -t` in a terminal stopped on Ctrl+C.

### 15. Home's cards stack without gaps

- **Cause:** `.home-grid` was a grid of rows, so each row was as tall as its tallest card. Continue, the tallest, left a gap under Workspaces and Agents.
- **Fix:** the grid's rows are 1px (`grid-auto-rows: 1px` in `src/renderer/styles.css`). A `ResizeObserver` in `src/renderer/home.js` gives each card `grid-row-end: span <its height + 16>`, so it re-fits as cards load or the window resizes. The order still reads across, then down.
- **Verified:** live, on the throwaway profile, at normal size and maximized: Scheduled runs sits 16px under Workspaces, and Feed 16px under Agents.

### 16. Suggestions hidden under Home

- **Repro:** on Home, type `exa` in the address bar. Nothing shows, though Recent has example.com. On a page the list shows.
- **Cause:** `#navbar` has `container-type: inline-size`, whose layout containment makes it a stacking context at `z-index: auto`. The list's `z-index: 10` only counts inside it, and `.home` (10) and `.prefs` (20), later in `#content`, paint over it.
- **Fix:** `#navbar` gets `position: relative; z-index: 30` (`src/renderer/styles.css`). Every other overlay is a popover or dialog in the top layer, so nothing else competes.
- **Verified:** live, on Home: the list shows over the cards, ↓ and Enter open the pick, and the page replaces Home.

### 17. Previewed files missing from Recent

- **Cause:** `Tabs` reported a finished load to Recent only for `http(s):` and `file:` URLs; a file previewed from Files opens as `acc://doc/<hub id>`. Only VS Code, Explorer and default-app opens were recorded (as `file`).
- **Fix:** `visitItem()` in `src/shared/recent.js` decides what a load adds: web and file pages by title, and `acc://doc` pages by their Hub id (`Projects/Mikes_AI_Lab/README.md`, since a title of `README.md` says little). A click reopens the preview. `recentIcon()` gives them 📄; the icon map was copied in `sidebar.js` and `home.js` and now lives there once.
- **Verified:** tests in `tests/recent.test.js`. Live: opening a README from Files put it at the top of Recent with 📄 and its path.
- **Not changed:** two pages with one title (example.com and example.org are both "Example Domain") still look alike in Recent; the URL is in the row's tooltip.

### 18. Grey default buttons in the sidebar panels

- **Cause:** only Cron's toolbar (`.cron-tools button`) and row actions (`.row .acts button`) had a style; every other classless button in a panel got Chromium's dark-scheme default (#6b6b6b), and in a note it also inherited the note's grey text (about 1.3:1).
- **Fix:** one rule, `.panel :where(button:not([class]))`, gives them Cron's look with a hover and disabled state. Its specificity (0,1,0) beats the base `button` rule and loses to `.row .acts button`, `.cron-tools button` and any classed button.
- **Verified:** live on Feed, Git, Agents, Logs, Integrations and News.

### 19. Virtualenvs in the scan, and folders with a file icon in the palette

- **Repro:** Ctrl+K, type `sets`: a folder under `Archive/AI-Voice-Cloning/tts-engine/f5-venv/Lib/site-packages/sympy` comes up, with 📄.
- **Fix:** `site-packages` joins `SKIP_DIRS` in `src/main/projecthub/scan.mjs`, which catches a virtualenv whatever its folder's name. A palette entry can carry its own icon, and a folder found there gets 📁 (`src/renderer/palette.js`, `src/renderer/app.js`).
- **Verified:** live: after a fresh scan (27 s, 30 MB) nothing under `site-packages` is left, and folders show 📁.
- **Upstream:** Project Hub's own `Hub/scan.mjs` (repo `project-hub`) has the same list, and the separate Hub on port 4273 still walks into virtualenvs.

### 20. Old menu names in Settings and Health

Settings › General › Menu bar now says "The menus across the top of the window (File, Edit, View, Go, Terminal, Extensions, Help)" (`src/renderer/prefs.js`), and Health's intro says **Help › Save Diagnostics Bundle** (`src/shared/health.js`). The site's pages already had the new layout.

### 21. ☆ over Settings and the bookmark manager

- **Cause:** a pane covers the page but leaves it the active tab, so `syncStar()` kept showing its ☆, filled or not, beside an empty address bar.
- **Fix:** `paneOpened()` hides ☆, and `syncStar()` counts the page as covered while `#prefs` or `#bmgr` shows, so a bookmark edit in the manager (`marks.on`) doesn't bring it back. Closing the pane reactivates the tab, which shows it again.
- **Verified:** live: ☆ on a page, gone with the manager and Settings open, back after × and Esc.

### 22. Every docs link opened a new tab

`openDocs()` in `src/renderer/app.js` navigates the tab already on `DOCS_URL` if there is one, as file previews share one tab; Help › Houston Docs, the sidebar's **Docs**, every **?** and the palette's **Docs:** entries go through it. Verified live: F1, three sidebar Docs clicks and Settings' **?** left one docs tab, on the last page asked for. Every topic's link was also checked to land on its section (Files, Bookmarks, Cron, Git, Dev, Agents, Logs, Integrations, News, Feed, MCP, Recent).

### 23. The prompt is cut when the terminal narrows

- **Repro:** with a long prompt, narrow the window until the prompt no longer fits, then widen it. The prompt stays cut (`…\Busine`) until the shell draws a new one. Typing after a resize could also land mid-line (`           > $Host…`).
- **Cause:** ConPTY sends nothing on a resize. It reflows its own buffer, cursor line included, and expects the terminal to do the same. xterm didn't reflow the cursor's line (`reflowCursorLine` defaults to false), so the two disagreed about what was on screen and where the cursor was.
- **Fix:** VS Code's settings for ConPTY through the bundled `conpty.dll`. `conptyInfo()` in `src/shared/shells.js` gives app:info `windowsPty` (`conpty` and the Windows build), and `src/renderer/terminal.js` sets it with `reflowCursorLine: true`. Off Windows nothing changes.
- **Tried first:** `reflowCursorLine` alone, `windowsPty` alone (still cut), and reflowing the cursor line only when narrowing (worse: ConPTY does rejoin the line on a later widen).
- **Verified:** a test in `tests/shells.test.js`. Live, resizing the window from main between 1500, 640, 900 and 1200 px: the prompt wraps when narrow and is whole again when wide, and commands typed at 640 px and after several resizes ran and showed correctly. Before, all three typed steps garbled.
- **Still open:** a prompt printed while narrow, then widened before typing, still garbles that one line (`PS D:\AI_Agenecho wide-ok …`). The command runs and the next prompt is clean. It happens with or without this fix and with every option above, so it looks like PSReadLine keeping the start position it worked out at the old width.

### 24. Files didn't say why a workspace wasn't scoped

- **Repro:** add a workspace for a folder outside Project Hub's scan (a temp folder). The 🧭 button and its terminal follow it, but Files shows the whole Hub tree.
- **Cause:** Files is scoped by the Hub id saved when the workspace is added. With no node for the folder there's no id, and `renderFiles()` fell back to the whole tree in silence. A folder added to Hub later never got an id either.
- **Fix:** `setRoot()` in `src/renderer/sidebar.js` also takes the workspace's folder. When the saved id isn't in the tree, `nodeAt()` looks the folder up on each render, so a folder added to Hub afterwards scopes Files. When neither finds it, a note at the top of Files says so and points to **Settings › Project Hub**.
- **Verified:** live: a scratch folder showed the note over the whole tree; Documents (in Hub) was scoped as before.

### 25. A removed workspace's terminals kept running

- **Repro:** add a workspace (its terminal opens), then remove it from the 🧭 menu. Its `pwsh` stays alive under Houston, its tab is hidden for good, and `list_terminals` still lists it.
- **Fix:** after `workspace:remove`, the menu closes that workspace's terminals the way their × does (`closeWorkspace()` in `src/renderer/terminal.js`), so a run's command ends with it. The × tooltip says its terminals close.
- **Verified:** live: removed through the menu's two clicks, the tab went, and Houston had one shell fewer.

### 26. Default had two names

`src/renderer/home.js` showed the Default workspace as **Houston**; it now uses its name, as the 🧭 menu, the tooltip, the palette and the docs do. The 🧭 button still reads **Houston** while Default is open, as the app's title.

### 27. Home at launch dropped the workspace's tabs

- **Cause:** `tabs:restore` skipped opening the active workspace's tabs (Home instead), and the next `snapshot()` saved the empty tab list over them.
- **Fix:** `src/main/main.js` remembers the workspace Home stood in for, and its first snapshot keeps the saved tabs while no tab is open. Opening a tab, or switching away and back, ends that. A tab opened and closed again between two snapshots still counts as never opened.
- **Verified:** live, Start with Home: Documents' example.org came back after a switch to Default and back; closing it and switching again left it closed.

## Not app bugs (found on the way)

- **`mike_desktop` 45 commits behind main.** Since 2026-11-27 22:00, every run of the daily `Update All Repos` sync had failed on Houston, with conflicts in `AGENTS.md`, `docs/CHANGELOG.md` and `src/demo/harness.js`. PR #77 had been squash-merged, later PRs touched the same lines before the sync ran, and no push ever recreated the deleted remote branch. Resolved by merging `origin/main` (`3ba0b94`). Squash merges can cause it again. Two fixes are still open: merge `mike_desktop` PRs with a merge commit, or make `Sync-Repos.ps1` reset a branch whose content is all on main.
- **Electron 45.5.0 has no install script.** `npm install` removes `dist\` and the binary downloads on first `electron .`. That's expected, and `allowScripts` doesn't need it.

## Coverage

| Area | Tested | Notes |
|:---|:---|:---|
| Terminals: open, toggle, shortcuts, start folder, resize | yes | #1, #4, #5, #6, #23 |
| Stop All | hotkey path only | #2; button and tray not pressed (shares the real Core) |
| Menu bar, Settings › General and Startup | yes | #3, #6, #7 |
| Browser tabs, address bar, downloads | yes | #16; navigate, suggestions, back and forward, new, close, reopen, next and previous tab, zoom, find, a download into Downloads |
| Sidebar: Files, Bookmarks, Recent | yes | #17, #19, #21; tree, previews and their links (inside and outside the project), ☆ add, rename and move, manager and its search |
| Sidebar: Git, Dev, Cron, News | looked at | #18; no workspace folder, so Git and Dev showed their empty state |
| Agents, Integrations, Logs, approvals | looked at | #18; nothing pressed (shares the real Core) |
| Workspaces | yes | #9, #11, #12 in session 1; #24 to #27: add (twice, a missing and a relative folder), switch by API, Home and the menu, remove while active, quit and restart. Chat per workspace not tried (no API key) |
| Command palette | yes | #19 |
| Chat pane | opens | no API key in the test profile |
| Settings, Health, Connections | yes | #20; every Settings section, terminal font and cursor applied live and saved |
| Docs links | yes | #22 |
| Start page, new tab | yes | #8, now Home |
