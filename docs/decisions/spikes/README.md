<h1 align="center">🧪 Spikes</h1>

<p align="center">
  <em>Time-boxed experiments behind the harness decisions, each with its commands and output.</em>
</p>

<p align="center">
  <a href="../README.md"><img src="https://img.shields.io/badge/↩-decisions-6B7280?style=for-the-badge" alt="Back to decisions"></a>
</p>

---

| Document | What it settles |
|:---|:---|
| [**🧪 2026-11-12-s1-first-contact.md**](2026-11-12-s1-first-contact.md) | Execution Containers load and run a contained command on Windows 11 Home with no admin rights. Partial: the toolchain and file-policy runs of spike S1 are still open. |
| [**🧪 2026-11-12-h0-spike-results.md**](2026-11-12-h0-spike-results.md) | Spikes S1 to S5 with commands and output, and six changes for H1 to H3. Closed: the owner accepted the slowdown and the schemas. |
| [**🧪 2026-11-15-h7-limited-token.md**](2026-11-15-h7-limited-token.md) | ADR-004's fallback rung, a write-restricted token: writes are held, but deletes and moves are not, so the owner dropped the fallback rung on 2026-11-22. |
| [**🧪 2026-12-02-mxc-1.1.0-rerun.md**](2026-12-02-mxc-1.1.0-rerun.md) | The H1 spikes on Execution Containers 1.1.0: the same requests work, Claude Code and Codex start contained, and denial capture works un-elevated now. Settings now names its Required diagnostic events. |
| [**⏱️ 2026-12-10-perf-startup-and-audit.md**](2026-12-10-perf-startup-and-audit.md) | Startup with the Core running, absent and hung, before and after the boot stopped waiting on it (a hung Core no longer holds the window: 4.1 s to 1.1 s to the first terminal output, warm); and the audit log's fsync per event under 7 noisy sessions plus a connection loop, which didn't slow the Core, so no group commit. |
| [**🎓 2026-12-06-h7-learning-run.md**](2026-12-06-h7-learning-run.md) | `identity.learn` on S1's commands: it drafts the Node and Python read paths S1 found by hand (Git needs none) and a refused host; on a terminal the capture's path comes only from the session's folder. |
| [**🧩 2026-12-20-codex-profile.md**](2026-12-20-codex-profile.md) | Codex gets its gateway and local-model provider from a profile file per session (`-p houston-<id>`), not the deprecated `-c`: checked on the host and in a container with Codex 0.179.0, no token in the file, and the file gone when the session ends. |
| [**🧠 2026-12-27-tab-memory.md**](2026-12-27-tab-memory.md) | Ten browser tabs take about 1.7 GB in all, and closing the nine background ones gives back about 1.05 GB, so suspending idle tabs isn't worth building yet. |

---

<p align="center">
  <a href="../README.md">← Decisions</a>
</p>
