<h1 align="center">🗂️ ADR-005: Project Hub Built In</h1>

<p align="center">
  <em>Houston runs Project Hub's engine itself: the scanner, documents, bookmarks and favorites, with no Hub server, address or token.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-accepted-2ea44f?style=for-the-badge" alt="Status: accepted">
  <img src="https://img.shields.io/badge/door-one--way_once_Hub_is_retired-F59E0B?style=for-the-badge" alt="One-way once Hub is retired">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-decisions-6B7280?style=for-the-badge" alt="Back to decisions"></a>
</p>

---

**Date:** 2026-12-03 · **Decided by:** Mike · **Supersedes:** [ADR-002](adr-002-hub-over-http.md) · **Work:** Milestone E in [ROADMAP.md](../ROADMAP.md)

## Decision

Project Hub stops being a separate app that Houston talks to. Its engine becomes part of Houston.

- **Where the code lives.** Hub's scanner (`scan.mjs`), markdown renderer, browser-bookmark reader, favorites and native-open helper move into `src/main/projecthub/`, copied from [project-hub](https://github.com/ai-automation-tools/project-hub) (MIT) with its copyright notice kept. Fixes land in Houston from then on.
- **How the scan runs.** Houston starts the scanner on a worker thread, the way Hub's own server did, against a config in the profile's folder (`projecthub/hub.config.json`, its `projects/` folder and `favorites.json`). The main process never walks the disk itself, so a cold scan doesn't freeze the window.
- **What stays the same.** `src/main/hub.js` keeps every method it has (`health`, `scan`, `webmarks`, `settings`, `folder`, `scanDepth`, `favorites`, `favorite`, `file`, `open`) and its change events. They are answered in-process instead of over HTTP, so the renderer, `docs.js`, the MCP tools and the Settings pane don't change.
- **What goes.** Hub's address (`hubUrl`, `ACC_HUB_URL`), its token (`ACC_HUB_TOKEN`, `hubAuth()`), the address row in **Settings › Sources**, the reachability check in Connections and Health, and the `--live` smoke run's Hub checks.
- **Moving in.** Houston can import an existing Hub's config once: its shared roots, base, scan depth, folder icons, projects and favorites. Without one it starts with no folders, and **Settings › Sources** adds them, as it does today.
- **Order.** First the engine (Files, Bookmarks, search, documents, Settings). Then Hub's project pages (repos, skills, CLI runtimes, roadmaps, READMEs) as a Houston page. The standalone Hub is retired last, once Houston covers what Mike uses: its watchdog task stopped, its server removed, its repo archived, each backed up first.
- **Not carried.** Hub's HTTP server, its access token, `allowedHosts`, `frameAncestors` and remote access over Tailscale (Mike's call: Hub is used on this machine only). Hub's explorer page is replaced by the project page, not copied.

## Why

- **One app, not two.** Mike works in Houston. A separate Hub is one more thing to keep running (a port, a token, a watchdog task) just to fill Houston's sidebar, and Houston breaks in visible ways when it isn't.
- **One copy.** Keeping Hub alive beside a copy of its code would mean two scanners drifting apart. ADR-002 named that cost; this decision pays it once by retiring the standalone app.
- **Little has to change.** Hub already ran its scan on a worker thread that loads its config from a file, so Houston runs the same worker without rewriting the scanner. Everything else Houston used is a thin handler over functions Hub already exports, behind the one module (`src/main/hub.js`) ADR-002 said would be the whole surface to replace.

## Consequences

- **AGENTS.md changes.** *Won't* no longer rules out rebuilding Project Hub; Cronsole stays integration-only. The Hub token invariant goes, and the Settings pane's Hub folder and depth rows change Houston's own engine.
- **Houston owns the scanner.** Its bugs, its tests and its updates are Houston's. The tests Hub had for the parts Houston uses come with it.
- **Opening files moves into Houston.** Open in VS Code, Reveal in Explorer and Open with default app now run in Houston's main process. They act only on an id that Hub's `resolveId()` maps inside the mounted roots, as Hub did, never on a path the renderer names. Hub's deny lists for secret folders and files come with the scanner.
- **One listener fewer.** Nothing replaces Hub's port, so the machine has one less local server.
- **Memory.** The scan (about 35k nodes here; Hub was measured on 150k) lives in Houston's worker thread. The worker restarts when the roots or depth change.
- **Remote access ends** with the standalone Hub, by Mike's choice.
- **Retiring Hub is the one-way part.** Until then, either app can serve the same folders. Afterwards, bringing Hub back means restoring its repo and task from the backups.

---

<p align="center">
  <a href="README.md">← Decisions</a> ·
  <a href="adr-004-core-companion-process.md">ADR-004</a> ·
  <a href="adr-002-hub-over-http.md">ADR-002 (superseded)</a>
</p>
