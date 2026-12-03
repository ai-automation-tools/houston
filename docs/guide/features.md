<h1 align="center">✨ Features</h1>

<p align="center">
  <em>Each part of the window, in full.</em>
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-guide-6B7280?style=for-the-badge" alt="Back to the guide"></a>
</p>

---

## 🪟 Window and tray

- Closing the window hides Houston to the system tray; terminals, dev servers and the MCP server keep running. Click the tray icon to bring it back.
- The sidebar's tabs are a row of buttons, each an icon and its name. **Settings › General › Sidebar tabs** shows icons only (hover one for its name) or names only instead. When the sidebar is too narrow for all of them, the rest sit behind **»** at the end of the row, which lists them; the tab you're on always stays in view, and **»** shows a **!** when a tab behind it has a count. **Settings** is at the bottom left of the sidebar.
- In a small window (as small as 800×480, which fits a 1080p screen at 200% scaling) the sidebar and chat each take at most about a third of the width, and the terminal at most 40% of the height. With the chat open the address bar drops Forward, ↗, 💬 and the extension icons, which are all on a page's right-click menu, the menu bar or the chat pane itself; **Stop All** always stays.
- The menu bar is laid out like VS Code's: **File** (new and reopened tabs, Add a Workspace, Save Page As, Settings, Close Tab, Close to Tray, Exit), **Edit** (undo, cut, copy and paste, Find in Page, Search Everything), **View** (Command Palette, the sidebar, terminal and chat, reload and zoom), **Go** (back, forward, the address bar, next and previous tab, Switch to Tab), **Terminal** (New Terminal, Stop All Agent Sessions), **Extensions** and **Help** (Connections, Health, Save Diagnostics Bundle, the developer tools). Edit's keys are shown but left to whatever has focus, so Ctrl+C still stops a command in a terminal. It's hidden until you press Alt. **Settings › General › Menu bar** shows it always or never instead; its shortcuts and the command palette work either way.
- Right-click the tray icon for **Show Houston**, **Close to tray** and **Quit Houston**. Untick **Close to tray** there, or **File › Close to Tray**, and ✕ quits instead. **File › Exit** always quits.

## 🏠 Home

**Home** is what a new tab shows (Ctrl+T or ＋), and what the window shows when no tab is open. Houston also opens with it when there are no tabs to bring back, or always if **Settings › Start and new tab › Houston opens with** says Home. It's a tab in the strip: open a page from it (a link, a row, the address bar) and that page takes its place, as a new tab page does in a browser; switch to another tab and Home stays in the strip; its × goes back to the tab it covered.

- **Search files, tabs and commands** opens the command palette (Ctrl+K).
- The cards sit in two or three columns, each card 16px under the one above it in its column, however tall its neighbours are.
- **Needs you** shows only when something waits on you: approvals (**Review** goes to the approval bar, where you answer them), scheduled runs that failed since 6 pm the day before (a click opens the transcript), and high or critical advisories for tools installed here.
- **Links**: Project Hub and the Chrome Web Store until you set your own, up to twelve. **+ Add a link** opens Settings at Start and new tab.
- **Continue**: the last eight items from Recent, opened as a click in Recent opens them.
- **Workspaces**: each one, with the current one marked; a click on another switches to it. **Add a workspace ›** opens Windows' folder dialog; the folder you pick becomes a workspace and Houston switches to it.
- **Agents**: this profile's identities, with **Start** (in the workspace's folder) or **Show** for a running session.
- **Scheduled runs**: the standing-grant runs since 6 pm the day before, and how each ended; a click opens the transcript.
- **Feed**: advisories for tools installed here, worst first, then the feed's highlights. **News**: the latest headlines.

Each card's link on the right (**Agents tab ›**, **Feed tab ›** and so on) opens that sidebar tab. A card with nothing to show says why in one line, and Feed and News have **Set up in Settings** until their sources are set. Home asks the Core and reads the feed at most every 30 seconds and fetches headlines at most every 10 minutes; ⟳ asks again now. ⚙ opens **Settings › Start and new tab**, which turns each section on or off.

## 🌐 Browser

- Tabs, back, forward, reload, a context menu, and ↗ to open the page in your default browser.
- Right-click a tab for Reload, Duplicate, Copy address, Close, Close other tabs and Close tabs to the right (the pinned Cronsole tab is left open).
- Right-click a page for back, forward, reload, Save page as… and Print… (web pages only), and the link and extension items. The address bar, the search box, the chat box and Settings' fields have Cut, Copy, Paste and Select all.
- The address bar takes a URL, a `D:\` path, `localhost:3000`, or anything else as a search.
- As you type, it lists matching pages from Recent and your bookmarks (every collection of yours, and the browser bookmarks the Bookmarks tab shows). ↑ and ↓ pick one, Enter opens it, Escape closes the list; with none picked, Enter goes to what you typed.
- Links open as tabs. A sign-in pop-up such as "Sign in with Google" gets its own small window, so it can hand the login back.
- ☆ in the address bar (or Ctrl+D) bookmarks the page where your last bookmark went, and opens a small form to rename it, put it in another folder or collection, or remove it. ★ means the page is bookmarked; click it to edit the bookmark. **More…** opens the bookmark manager at its folder.
- Chrome Web Store installs work in a tab. **Extensions** in the menu bar (Alt shows it) lists them, with Options, Web Store page and Remove.
- **Downloads** go to your Downloads folder, under a new name if one is taken (`report (1).pdf`), so nothing is overwritten. A note in the corner says when one starts and how it ended, with **Show in folder** once it's done, and it's listed in Recent (⬇), where a click shows it in Explorer. Houston never opens or runs a downloaded file, and Windows still knows it came from the internet.
- **Save page as…** (Ctrl+S, the File menu or a web page's right-click menu) saves the page with a folder of its images and styles where you pick, and lists it in Recent the same way.
- Ads and trackers are blocked by default: EasyList and EasyPrivacy through [Ghostery's adblocker](https://github.com/ghostery/adblocker) (MPL-2.0). **Extensions → Block ads and trackers** turns it off.

> [!WARNING]
> Extensions half-work. electron-chrome-extensions covers only part of the `chrome.*` API: offscreen documents, `action.setIcon` with image data and `declarativeNetRequest` are missing; an extension that sets its toolbar icon from image data (Rakuten, AdBlock) shows the icon from its manifest instead. LastPass and Rakuten work. Web Store ad blockers such as uBlock Origin Lite block nothing, which is why the app has its own. Details in [ADR-001](../decisions/adr-001-electron-shell.md#update-2026-10-27-the-user-agent).

## 💻 Terminals

- PowerShell 7 in tabs along the bottom. The ⌄ next to ＋ opens Windows PowerShell, Command Prompt or Git Bash instead.
- A new terminal starts in the first folder in the sidebar's Files tree (for a group like **Projects**, the folder its projects share). **Settings › Terminal › Terminals open in** picks another of the tree's top-level folders or your home folder. A workspace with its own folder opens its terminals there instead.
- When Houston starts, it reopens the terminals you had, each in the folder it opened in. A terminal that opened in the default folder reopens in whatever the default is then, so changing **Terminals open in** also moves the one Houston starts with.
- "Terminal here" on any sidebar folder opens one there.
- Web addresses in the output (`http(s)://…`, `localhost:3000`) open as a tab on click.
- Ctrl+C copies a selection and Ctrl+V pastes. Right-click copies a selection. With nothing selected it opens a menu instead of pasting: **Paste** shows the clipboard's first line and how many lines it has (each one runs as a command), and pastes only when you click it. **Select all** and **Clear** are there too.
- **Settings › Terminal** changes that: right-click can paste straight away, either asking before more than one line or (**Paste without asking**) never; Shift+right-click still opens the menu. Selecting text can copy it, and a paste of more than one line by Ctrl+V asks first unless you turn that off. Font size, cursor shape, blinking and scrollback are there too, and apply to open terminals at once.
- **Ctrl+`** shows or hides the panel, **Ctrl+Shift+`** opens a new terminal.
- Ctrl+L and Ctrl+R stay with PowerShell while the terminal has focus, and so does every other Ctrl+letter key (Ctrl+B, Ctrl+W…), for the shell and the programs in it, except Ctrl+K (the command palette) and Ctrl+T (Home). Houston's other shortcuts work from a terminal too: Ctrl+` and Ctrl+Shift+`, Stop All's Ctrl+Shift+Backspace, Ctrl+Tab and Ctrl+1 to 9, Ctrl+, and Ctrl+Shift+F, L, T and I (`appKey()` in `src/shared/menu.js`).

## 🧭 Workspaces

- Right-click a folder in Files and pick **Open as workspace**, or pick **Add a workspace…** in the 🧭 menu or on Home and choose a folder in Windows' dialog. The Files tree starts there (when the folder is in it), new terminals open there, and the workspace keeps its own tabs, terminals and chat conversations.
- The name at the top of the sidebar, with a ⌄ after it, opens the workspace menu: every workspace with its folder, the current one marked. Click one to switch, or **＋ Add a workspace…** to pick a folder. To remove one, hover it and click **×**, then **Remove**; the folder is never touched. Esc or a click outside closes the menu. The command palette (Ctrl+K) and Home list workspaces too.
- A switch closes the tabs and opens the other workspace's. Terminals keep running, hidden. A workspace's saved folders open as fresh shells, so nothing is ever re-run.
- **Default** is the whole Project Hub tree.
- Saved in `%APPDATA%\ai-command-center\workspaces.json` (another profile's in its own folder; below).

## 👥 Profiles

A profile keeps one workstream apart from another: its own agent identities, MCP servers and secrets in the Core, and its own window: settings (`settings.json`, so its Project Hub address, quick links and news sources), workspaces, tabs, recent items, run history, chat conversations, bookmarks source, and browser storage (cookies, sign-ins, cache). Nothing is shared between profiles.

- When there's more than one profile, the **🧭 Houston** menu lists them under **Profiles**, with the one this window runs as marked **current**. Picking another restarts Houston in it, so everything loads fresh for that profile; your agent sessions keep running in the Core.
- The 🧭 button shows the profile's name when it isn't **Default**.
- The Agents, Integrations, Logs and Identity Center views show only this profile's identities, servers, secrets, standing grants and events; **Start** refuses another profile's identity. **Stop All** still stops every session, whatever its profile.
- Make one with `npm run ctl -- profile.create id=lab displayName=Lab`, then pick it in the menu. Make its agents with `identity.create ... profile=lab` ([core/README.md](../../core/README.md#-profiles)).
- **Quarantine.** To try an MCP server you don't trust, make a profile with `npm run ctl -- profile.create id=try displayName="Try a server" preset=quarantine`. It gets a work folder of its own (`C:\ProgramData\houston-core\quarantine\try`); put the server there. In that profile the server runs contained, can't be given a secret, and can be granted only that folder and hosts one at a time; nothing in it runs unconfined or on a schedule. The 🧭 menu marks it 🧪 ([how](../../core/README.md#-the-quarantine-preset)).
- **Default** keeps its files where they always were, in `%APPDATA%\ai-command-center\`; another profile's are in `profiles\<id>\` under it, and `profile.json` there says which one the next start runs as. Houston's own MCP server is registered in Default, so only Default's agents see its tools.

## ⚡ Command palette

- **Ctrl+K** opens one box over the open tabs and terminals, the workspaces, and every menu action with its shortcut, with a **Show …** action for each sidebar tab (Show Agents, Show Logs and so on).
- Once you type, files from the workspace's Files tree join the list.
- Every word you type has to match. ↑↓ pick, Enter goes, Esc or a click outside closes.

## 📁 Files

- Every workspace from Project Hub. A rescan by Hub shows up on its own.
- A click reads the file in a tab under the app's own sidebar: Markdown rendered by Hub, other text as code, images inline, folders as a listing. Clicking through files reuses that tab; Ctrl+click, or **Preview in a new tab** on the right-click menu, opens another. **Open raw file in a new tab** shows the file itself in a browser tab instead.
- An HTML file opens as the page itself.
- Project Hub's own page (its address in a tab, or the **Project Hub** quick link) opens without Hub's sidebar, since its Explorer, Bookmarks and Recent repeat Houston's: the page fills the tab, and Houston's sidebar is the one you navigate with. Hub's folders and scan depth are in Houston's **Settings › Project Hub**, and dot-folder order, Clear Recent and panel sizes under **Settings › Files**. Hub's remaining settings (its colour scheme, folder icons, browser-favorites sync and backup) are on its own page: **↗** opens it in your default browser whole.
- Hover or right-click a row for Terminal here, Preview here or in a new tab, the raw file in a new tab, VS Code, Reveal in Explorer, Copy path, Copy Hub id and Open as workspace.

## 🔖 Bookmarks, 🕘 Recent and 🔍 Search

- **Bookmarks:** Houston's own, in named **collections** (Work, Research, whatever you like), kept in the profile's `bookmarks.json`. The picker at the top shows the open collection and its count. Click it for a menu, in the 🧭 workspace menu's look, that lists:
  - your collections, each with ✎ to rename it and × to delete it (two clicks)
  - each browser's bookmarks
  - **＋ New collection…** at the bottom: type a name and press Enter
  - The first run copies Project Hub's favorites into the first collection, **Bookmarks**. Hub's own file isn't changed.
  - **⋯** next to the picker opens a menu for what's showing:
    - **Bookmark this page** into this collection (Ctrl+D)
    - **New folder**
    - **Expand all folders** and **Collapse all folders**
    - **Rename collection**, and **Delete collection** (two clicks; never the last one)
    - **Bookmark manager** (Ctrl+Shift+O)
    - for a browser, **Copy all to "…"**
  - Drag a bookmark or folder to reorder it, onto a folder's middle to put it inside, or onto the empty space below to move it to the end.
  - Right-click one to open it (new tab, background tab, default browser), copy its address, rename it, edit its address, make a folder or delete it. F2 renames and Del deletes. A deleted bookmark comes back with **Undo** in the note that follows.
  - Your Chrome, Edge or Brave bookmarks (Hub reads them from disk) stay read-only: right-click one, or a whole folder, and **Copy to "…"** puts a copy in a collection. ⋯ copies all of them at once. They're listed by default; **Settings › Browser › Show browser bookmarks** turns them off, and then Houston doesn't read the browsers' bookmark files at all.
- **Bookmark manager** (Ctrl+Shift+O, ⋯, or the File menu): a page like Settings, with every collection and folder on the left and the open folder's contents on the right. You can:
  - search every collection
  - add a bookmark or a folder
  - rename one, or edit its address, in place
  - tick several to **Move to…** or **Delete** them together
  - drag one onto a folder on the left
  - **Copy from browser…** to bring a browser's bookmarks into the open folder
- Only http and https addresses can be bookmarks.
- **Recent:** pages, files and terminals you've opened. Right-click a page for the same menu as a bookmark, plus **Add to bookmarks**; a folder or terminal for Open terminal here and Copy path, a file for Open in VS Code and Copy Hub ID.
- **Search** (Ctrl+Shift+F): one box across files, bookmarks and Recent.

## 📰 News

The **News** tab lists headlines from the sources in `settings.json`'s `newsSources` ([setup.md](setup.md#settings)), newest first, each link once. A source can be an RSS or Atom feed, a Markdown page on the web, or a local `.md` file such as a weekly AI digest or a bookmarks note: every `[title](https://…)` link in it becomes a headline, and a `## 2026-10-30` heading dates the links under it. Click a headline to open it in a tab (Ctrl+click or middle-click for a background tab). The sources are fetched when you first open the tab and again on **Refresh**; one that fails says why at the top while the rest still show. With no sources yet, **Set up in Settings** opens Settings at Sources, where they're added.

## 🗞️ Feed

The **Feed** tab reads one local `index.json`, the file settings.json's `feedIndex` names ([setup.md](setup.md#settings)), which a scheduled job writes. It shows what you bookmarked first, then each category with its definition (what belongs in it) and its items, newest first. With no index file set, **Set up in Settings** opens Settings at Sources. Click an item to open it; ☆ bookmarks it for this profile. An item that names an MCP server has **Add as discovered**: the Core registers it from the command in the file, and nothing runs until you install and pin it in Integrations.

Advisories count for what's installed here: this profile's MCP servers and skills, Claude Code and Codex, and local model runtimes. **Home** in the Feed tab opens [Home](#-home), whose Feed card shows those advisories and the feed's highlights.

## 🌿 Git

- The **Git** tab in the sidebar shows the active workspace's repo: its branch, the upstream it tracks and how far ahead or behind it is, then the changed files grouped as Conflicts, Staged, Changes and Untracked.
- Click a file to read its diff in a tab: additions in green, removals in red. A file with both staged and unstaged changes is listed in each group, and each opens its own diff.
- Read-only for now: nothing here stages, commits or pushes. **Refresh** asks git again, and opening the tab always does.
- The Default workspace has no folder of its own, so open a folder as a workspace first: **Choose a workspace** opens the workspace menu, and the Git tab stays open, so it shows the new workspace's repo once you switch. The Dev and Agents tabs have the same button.

## 🚀 Dev servers

- The **Dev** tab lists the active workspace's dev scripts: `dev`, `start`, `serve`, `preview`, `watch` and variants like `dev:api` from its `package.json`. Other scripts aren't shown.
- Click a script (or **Start**) to run it with npm, pnpm or yarn, whichever the folder's lockfile names. It runs hidden, not in a terminal, with `BROWSER=none` so it doesn't open a window of its own.
- The row says *starting…* until the server prints a `localhost` or `127.0.0.1` address, then shows that address. Click it, or **Open**, for a tab on it.
- **Log** opens the server's output in a tab; reload the tab for newer lines. **Restart** stops and starts it again; **Stop** ends it and everything it started.
- Servers keep running when you switch workspaces and are listed under *Other workspaces*. Closing the app stops every server it started. It never stops a process it didn't start, such as a server you ran in a terminal.

## 🛡 Agents

The **Agents** tab is the harness's: it lists the agent identities in the [Houston Core](core-at-logon.md) and the contained sessions each one has running. It needs the Core running; otherwise it says so.

- Each row is an identity that could run (not retired), with what it runs: Claude Code, Codex, or a plain contained shell (`cmd.exe`) for an identity with no backend. One that can't start says why: suspended, still a draft, or its CLI isn't installed. Hover a row for its id and, for a CLI, how to sign in the first time.
- **Start** asks the Core for a session in the active workspace's folder and opens it as a terminal tab marked 🛡 with the identity's name. The Core decides: the identity needs a write grant on that folder, and if something's missing the refusal shows as a message. The session can reach only what its grants allow ([core/README.md](../../core/README.md)); your toolchain folders are on its `PATH`, which grants nothing by itself.
- **Sub-agents.** An identity you give `session:delegate` (permission `spawn`) can start a child for part of its work through its MCP tools (`harness.delegate`). The child gets only what the parent holds that it asked for, runs unattended, and stops when the parent does; it shows up as a retired `sub-agent` in the Identity Center once done. With `effect=ask`, each delegation waits on an approval card.
- **Broad access.** An identity made with `containment=unconfined` starts on the host, outside any container, for work a container can't hold. Its row says ⚠ broad access, and so does every card, log line and page it appears on. Its grants don't bind it; only its MCP calls are still checked. It can't run on a schedule until you switch that on for it (`npm run ctl -- identity.allowStanding id=<id> allowed=true`).
- Running sessions sit under their identity. **Open** shows one in a tab (its recent output first), **Show** brings forward the tab that already has it, and **Stop** ends it. Closing its tab stops it too.
- Sessions belong to the Core. Closing Houston closes their tabs, which stops them; one started elsewhere (`npm run ctl`) and never opened in a tab keeps running and shows here.
- **Approvals.** When a grant says *ask* (`effect=ask`), the session's request waits and a card shows above the terminals: which identity, exactly what it wants (`connect to example.com:443`), in which workspace, and how long until it's denied on its own (2 minutes). **Allow once** lets that request through, **Allow for this session** lets it and the same request again until the session ends, and **Deny** refuses it; Deny has the focus, so a stray Enter can't allow anything. Several waiting show one at a time, oldest first, with a count. The Core holds them, so closing Houston just lets them time out as denied.
- **Stop All.** The red **⏹ Stop All** button at the right end of the address bar, **Ctrl+Shift+Backspace**, **Terminal › Stop All Agent Sessions**, or **Stop all agent sessions** in the tray menu ends every session the Core is running, at once and without asking (it's the emergency stop). A note in the corner says how many it stopped. Your own terminals, dev servers and browser tabs are left alone. If the window itself hangs, the tray menu still works: it goes straight to the Core. So does `npm run ctl -- stop.all`.
- **MCP tools.** Each session has the Core's MCP gateway, and Claude Code and Codex are pointed at it when they start. An agent sees the tools of the MCP servers you pinned that its grants allow (`tool:<server>/<tool>`), named `<server>.<tool>`; a tool under an *ask* grant shows its card with the tool and its arguments. Servers and the secrets they use are added with `npm run ctl` ([MCP gateway](../../core/README.md#-mcp-gateway), [Vault](../../core/README.md#-vault)) and installed and pinned from the Integrations tab (below).
- **Lifecycle.** Each row has **Suspend** (or **Activate** for a draft or suspended one), **Reviewed**, **Retire** and **Details**. Suspend refuses new sessions and ends the running ones; Activate undoes it. Reviewed says you looked at its grants and purpose, and makes its next review due in 90 days; a row whose review is overdue says so. Retire is final and its id is never reused, so it takes a second click within 4 seconds. The Core checks every move and says why when it refuses one.
- **Local models.** The Integrations tab lists the model servers running on this machine (Ollama, LM Studio and others) and which agent CLIs can use each. Grant an identity `net:127.0.0.1:<port>` and start it with `npm run ctl -- session.start ... runtime=ollama model=<model>`; it reaches the model through its own session, never the port directly ([how](../../core/README.md#️-local-model-runtimes)).
- **Memory.** Give an identity `memory:<profile>` grants (`write` to propose, `read` to recall) and its sessions get `harness.remember` and `harness.recall`. What an agent proposes waits in the Integrations tab under **Memory** until you **Approve** or **Reject** it; sessions only ever recall approved items, from their own profile.
- **Skills.** Find one in Promptbook (its MCP server, read-only behind the gateway, or its page), install it into the profile (`npm run ctl -- skill.install from=<folder>`), and attach it to an identity with a `skill:<name>` grant (permission `use`). That identity's Claude Code or Codex then has it, read-only ([how](../../core/README.md#-skills)).
- **Roundtable seats.** Register Roundtable's MCP server with `--agent-id {identity}` ([how](../../core/README.md#-mcp-gateway)) and each agent you grant `tool:roundtable/*` takes its seat as its own identity: a conversation's participants are identity ids, and every message is attributed to the identity whose session sent it.
- **Identity Center.** **Identities** at the top of the tab, or **Details** on a row, opens a page with every identity the Core knows, retired ones and MCP servers included: a table of them all, then for each one its attributes (kind, status, owner, purpose, backend, containment, created, last used, expiry, review dates), its grants with when and by whom each was granted, **what it can reach** (its live grants by type, the ones a container won't apply, its CLI's hosts that no grant covers, its standing grants, and the folders no grant opens), and its running and latest sessions. The page only shows; the buttons are here.
- Identities and grants are made with `npm run ctl` ([Backends](../../core/README.md#-backends), [Identity registry](../../core/README.md#-identity-registry)).

## 🔌 Integrations

The **Integrations** tab is what the Core's gateway serves. It needs the Core running.

- Each group (MCP servers, Secrets, Standing grants, Memory, Local models, Agent backends) folds under its heading, and stays folded until you open it again. The MCP servers heading counts the unconfined ones, so folding it never hides one. A server's tools fold under a line of their own, open while a **Pin** waits on them.
- **MCP servers.** Each one with how it runs (contained; on the host or over http, both marked unconfined), its full command or address, and its state. Servers that need a decision come first. **Install** runs a new one once and reads its tools; the tools it read are listed under it, and **Pin N tools** serves them to sessions whose identities are granted them. A pinned server whose tools change is held for review until you pin it again. **Read again** checks a pinned one, **Disable** stops serving it at once and **Enable** brings it back. Houston adds its own MCP server here whenever the Core is running.
- **Secrets.** The vault's names, when each was set, and when a server last got it. Values never come back out.
- **Standing grants.** What scheduled tasks run under (`harness run --grant <id>`): who each runs as, its budget, and anything that stops its next run. **Pause** refuses its runs and **Resume** lets them start again; Stop All pauses them all. Making and approving one is `npm run ctl`'s ([Standing grants](../../core/README.md#-standing-grants)).
- **Memory.** Items agents proposed with `harness.remember`, oldest first, with who wrote each one; **Approve** serves it to this profile's sessions that hold a memory read grant, **Reject** keeps it out.
- **Agent backends.** Claude Code and Codex, and whether each is installed. Hover for the hosts it reaches and how to sign in the first time.
- Adding a server or setting a secret is `npm run ctl`'s, so no command line or secret value goes through the window.

## 📜 Logs

The **Logs** tab is the Core's audit log: what each agent identity did and what was decided, newest first. It needs the Core running.

- Pick an identity, a session (the recent ones, by who and when they started) or a decision (allowed, asked, denied) to narrow it. A line above the events names what's picked, with **Clear** to show everything again. It shows the newest 300 that match, under a heading for each day (Today, Yesterday, then the date), and says when there are more.
- Each row is the event and what it acted on, such as `egress.connect example.org:443` or `approval.decided example.org:443 (deny)`, with who and when. Green allowed, amber asked, red denied; hover for the reasons.
- Click a row for the whole event as the Core wrote it. **Only this session** (on hover) narrows to that row's session.
- **Transcript** (on hover, on a session's start and end rows) opens what that session's terminal showed as a page: plain text, with keys, tokens and passwords already replaced by `[REDACTED:…]` when the Core wrote it. A transcript keeps up to 100 MB; past 5 GB in all, the oldest go first. The page shows the newest 1 MB.
- It only reads. The log itself is `audit/` in the Core's data folder, a hash chain the Core checks at every start ([core/README.md](../../core/README.md)).

## ⚙️ Settings

**Settings** at the bottom left of the sidebar, **Ctrl+,** or **Settings** in the palette opens Settings as a tab in the tab strip. Clicking another tab, or opening a new one, leaves it there to come back to; its × or Esc closes it. Its sections:

| Section | What you change there |
|:---|:---|
| Start and new tab | Whether Houston opens with the last session's tabs or Home; which of Home's sections it shows; Home's links (saved, they show at once) |
| General | Close to tray; the theme (follow Windows, light or dark), which switches the window, its own pages and what web pages are told at once; whether the sidebar's tabs show icons, names or both; and whether the menu bar shows when Alt is pressed, always or never (applies at once) |
| Browser | Ad blocking (applies at once) |
| Files | Dot-folders first in the Files tree (`.claude`, `.github` and dot-files at the top of their folder, or after the rest); **Clear Recent**; **Reset panel sizes** for the sidebar, chat pane and terminal panel |
| Terminal | Whether the terminal panel opens at start; the folder a new terminal starts in (the sidebar's first folder, another top-level folder, or home); the shell a new terminal runs; what right-click does with nothing selected (a menu, paste, or paste without asking); copy on select; asking before a paste of more than one line; font size, cursor shape and blink, and scrollback |
| Sources | Project Hub's address (applies after a restart, which the pane offers); News sources; the Feed's `index.json` |
| Project Hub | Project Hub's own settings, read from Hub when the pane opens and saved by Hub in its `hub.config.json`: the **folders** it shows next to your projects (add one by its path, with an optional name, or remove one; nothing on disk moves) and its **scan depth**, 1 to 32 levels, for every workspace or one of its own. Hub rescans after a change and the Files tree follows. A folder full of images asks first, with **Add anyway**. Only a folder on this machine: never a network path or a whole drive |
| Agents and security | Nothing: the controls the Core enforces, read-only, each with where it's set |

A change saves as you make it (a list or an address with its **Save** button or Enter), and one Houston can't use is refused with the reason under the field. **Esc** or ✕ closes the pane. Grants, policy, secrets and the Core's limits are never switches here: a checkbox can't enforce anything, so they stay with the Core and `npm run ctl`.

At the bottom of the pane, **Open every control as a page** opens `acc://settings/`, every control grouped by scope:

| Scope | What it means | Examples |
|:---|:---|:---|
| Global | One per install; nothing overrides it | Hard denies, the diagnostic data Execution Containers send Microsoft (no switch), Stop All, the audit log, transcript limits, the approval timeout |
| Profile | Belongs to a profile; there's one until profiles arrive | Agent identities and grants, MCP servers, secrets (how many, never a value), Project Hub, workspaces, quick links, news sources, chat |
| Workspace | Saved with the active workspace | Its folder, tabs, terminals and conversations |
| Session | Lives as long as one agent session | Allow once and allow for this session; running sessions |

Each row says what it's set to now and where it's changed (the Settings pane, a menu, a tab, `.env`, or `npm run ctl`). The page only shows; change a control where its row says. Reload the tab to read it again.

## 🩺 Health

- **Help › Health**, or **Health** in the palette, opens a page with this install's versions and every check, each marked ✓ working, ! to look at, ✗ failing or – not set up, with what to do.
- The checks are the Connections rows below, plus two from the Core: the **audit chain**, verified again when the page opens, and **Core storage**, the size of its audit log, transcripts, database backups and log exports against the 5 GB log target. The Core keeps transcripts and the audit log under it on its own; `npm run ctl -- log.export` copies both into its `exports` folder.
- Reload the tab to check again. The page only shows.
- **Help › Save Diagnostics Bundle** writes all of it, with the newest 200 lines of the app's log and the Core's, to one JSON file in the app's `diagnostics` folder, and shows it in Explorer. Your user folder is written as `%USERPROFILE%`, the chat key, Hub's token and the vault's values are left out, and nothing sends the file anywhere: attach it to a bug report yourself if you want to.

## 🔌 Connections

- Click the dot next to "Houston" at the top of the sidebar, or pick **Connections** from the palette or **Help › Connections**.
- One row each for the Houston Core, Project Hub, Cronsole, every shell the app knows, the chat model and the MCP server. Project Hub's row reads *built in* when Houston runs Hub's engine itself ([setup](setup.md#project-hub-built-in-preview)), and its address otherwise.
- The **Houston Core** row shows the containment its sessions run in and how many run. *Not running* says how to start it ([core-at-logon.md](core-at-logon.md)); *running older code than the app* means the Core was started before a `git pull`, so restart its task.
- Each row shows working, not set up or failing, a detail line, and what to set when it's missing.
- **Retry** checks one row again; **Check all** checks everything. A shell installed since the app started shows up on Retry, no restart needed.
- The chat row never calls the API (that would cost a request). It says the key is set, not that it works.

## 🤖 MCP, 💬 Chat and ⏱️ Cron

These have their own pages: [claude-code.md](claude-code.md), [chat.md](chat.md) and [cronsole.md](cronsole.md). The chat sits in its own pane on the right, so it stays open beside Files; 💬 or Ctrl+Shift+L shows and hides it.

## 🎨 Light and dark

- The window follows Windows' light or dark app mode (Settings → Personalization → Colors), as document pages do. The terminal stays dark either way.

---

<p align="center">
  <a href="setup.md">← Setup</a> ·
  <a href="claude-code.md">Next: Claude Code →</a>
</p>
