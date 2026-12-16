<h1 align="center">⚖️ Decisions</h1>

<p align="center">
  <em>What the app has to do, how it's built, and the three choices that are costly to undo.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/ADRs-7-8B5CF6?style=for-the-badge" alt="7 ADRs">
  <a href="../README.md"><img src="https://img.shields.io/badge/↩-docs_home-6B7280?style=for-the-badge" alt="Back to docs"></a>
</p>

---

Read in order. The requirements set what matters, the options pick the shape, and each ADR records one decision with what it costs. ADRs aren't edited to look smarter afterwards; a changed decision gets a new ADR that supersedes the old one.

| Document | What it settles |
|:---|:---|
| [**📋 requirements.md**](requirements.md) | All 16 features ranked. Browser, terminal, sidebar and extensions are Phase 1 musts; the harness is Phase 2; the IDE pane and feeds are Phase 3. |
| [**🏗️ architecture-options.md**](architecture-options.md) | Electron shell vs. a BrowserOS fork vs. VS Code as the shell. Electron wins on cost; its weak spot is MV3 extensions. |
| [**🧱 adr-001-electron-shell.md**](adr-001-electron-shell.md) | The runtime, the GPL-3.0 extension library, and the spike. MV3 extension workers crashed until the 2026-10-20 update, which traced it to the `browser` namespace; what still doesn't work is listed there. |
| [**🔗 adr-002-hub-over-http.md**](adr-002-hub-over-http.md) | Superseded by ADR-005 (2026-12-03). Files and bookmarks came from Project Hub's API, called from the main process so Hub's same-origin guard needed no change. |
| [**💻 adr-003-terminal-in-main.md**](adr-003-terminal-in-main.md) | node-pty with the bundled ConPTY, a fixed shell, and the renderer only picks a folder. Why the app calls `app.exit(0)` on quit, (2026-10-20) why `terminal_run` gets a fresh terminal of its own, and (2026-10-21) how a run's exit code becomes its result. |
| [**🛡️ adr-004-core-companion-process.md**](adr-004-core-companion-process.md) | A second process, the Core, launches agent CLIs as identities in OS containers, decides policy, runs the MCP gateway, holds secrets and writes audit. Houston is its client. Containment is pending spike H0-S1. |
| [**🗂️ adr-005-project-hub-built-in.md**](adr-005-project-hub-built-in.md) | Houston runs Project Hub's engine itself (the scanner on a worker thread, documents, bookmarks, favorites), with no Hub server, address or token; the standalone Hub is retired once Houston covers it. Supersedes ADR-002. |
| [**📦 adr-006-packaging-and-core-runtime.md**](adr-006-packaging-and-core-runtime.md) | *Accepted, 2026-12-10.* The packaged Core runs on Electron's own Node from the install folder, and an update stops the Core first and never while a session runs. Built unsigned with electron-builder (`npm run dist`). |
| [**📱 adr-007-remote-window.md**](adr-007-remote-window.md) | *Accepted, 2026-12-15.* Houston's own window in a phone or laptop browser over the tailnet: the main process serves the renderer on `127.0.0.1` behind `tailscale serve`, to a paired device. The device can do what the window can, behind a passkey unlock and a passkey per elevated action (asks, admin, settings); pairing stays at the PC. |
| [**🧪 spikes/2026-11-12-s1-first-contact.md**](spikes/2026-11-12-s1-first-contact.md) | Execution Containers load and run a contained command on Windows 11 Home with no admin rights. Partial: the toolchain and file-policy runs of spike S1 are still open. |
| [**🧪 spikes/2026-11-12-h0-spike-results.md**](spikes/2026-11-12-h0-spike-results.md) | Spikes S1 to S5 with commands and output. Containers run git, npm, Node tests and pytest on a 5-path grant list at 1.15x to 1.96x; the container proxy setting blocks every local app and leaves one port open; a container can decrypt a DPAPI blob it is handed; signed-in Claude Code and Codex each finish a coding task in a container. Six changes for H1 to H3. Closed: the owner accepted the slowdown and the schemas. |
| [**🧪 spikes/**](spikes/README.md) | Index of the three spike write-ups above and the write-restricted token spike, which found that deletes and moves are not held, so the owner dropped that fallback rung on 2026-11-22. |

---

<p align="center">
  <a href="../README.md">← Docs home</a> ·
  <a href="../ROADMAP.md">Roadmap →</a>
</p>
