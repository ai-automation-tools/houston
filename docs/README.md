<a id="docs-top"></a>

<h1 align="center">📚 Houston Docs</h1>

<p align="center">
  <em>Why the app is built the way it is, what's left, and what changed.</em>
</p>

<p align="center">
  <a href="ROADMAP.md"><img src="https://img.shields.io/badge/plan-ROADMAP-8B5CF6?style=for-the-badge" alt="Roadmap"></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/version-0.1.0-2ea44f?style=for-the-badge" alt="Version 0.1.0"></a>
  <a href="../README.md"><img src="https://img.shields.io/badge/↩-repository_root-6B7280?style=for-the-badge" alt="Repository root"></a>
</p>

---

Start with the roadmap if you want to know what's next, or the decisions folder if you want to know why the app looks like this. The business analysis that argued against building it, and the override that started the build, are kept outside this repo with the original build prompt. How to use the app is in the [docs on the site](https://houston.ai-automation-tools.dev/docs/); how the code is laid out is in [src/](../src/README.md).

## 📖 Using the app

| Where | What's inside |
|:---|:---|
| [**📖 Docs**](https://houston.ai-automation-tools.dev/docs/) | On the homepage site since 2026-12-04: setup, every feature in full, connecting Claude Code, the Chat and Cron tabs, the security model, the MCP server, and contributing. Their source is the `houston-site` repo. |

## 🗺️ Planning

| Document | What's inside |
|:---|:---|
| [**🗺️ ROADMAP.md**](ROADMAP.md) | What's done and what's next, and the one place that says where each milestone stands: the workbench milestones A to D, the agent harness H0 to H7, and the 2026-12-09 audit's stages. The `houston-roadmap` job works it one item per run. |
| [**📋 CHANGELOG.md**](CHANGELOG.md) | Every change, newest first. Everything since 0.1.0 (the 2026-09-29 Phase 1 slice) is still under Unreleased. |
| [**🔭 UPSTREAMS.md**](UPSTREAMS.md) | The outside services, protocols and packages the app depends on, what the code assumes about each, and where to check that it still holds. The biweekly upstream check works from it. |
| [**🔌 INTEROP.md**](INTEROP.md) | What an agent CLI or MCP server must do to run under the Core, and a matrix of the backends that do. |
| [**🛡️ security-invariants.md**](security-invariants.md) | Every security rule a change must keep, by module. `AGENTS.md` keeps the cross-cutting ones and points here. |
| [**❓ OPEN-QUESTIONS.md**](OPEN-QUESTIONS.md) | Decisions the roadmap routine needs from Mike; an answered one is applied on the next run. Three harness questions are open and three were answered on 2026-11-12. |

## ⚖️ Design

| Folder | What's inside |
|:---|:---|
| [**🎯 product/**](product/README.md) | The spec (must stories with acceptance criteria, the Won't list), the agent-harness requirements, and the build plan with its stop points. |
| [**⚖️ decisions/**](decisions/README.md) | Requirements, three architecture options, five ADRs (the Electron shell, Project Hub over HTTP, the terminal, the Core companion process for the agent harness, and Project Hub built in, which supersedes the second), and the harness spike results. |
| [**🧭 diagrams/**](diagrams/README.md) | The architecture diagram the [homepage](https://houston.ai-automation-tools.dev/#architecture) shows, with every component linked to its code, and how to rebuild it when the code moves. |

<p align="right">(<a href="#docs-top">back to top</a>)</p>

---

<p align="center">
  <a href="../README.md">← Repository home</a> ·
  <a href="decisions/README.md">Decisions</a> ·
  <a href="ROADMAP.md">Next: Roadmap →</a>
</p>
