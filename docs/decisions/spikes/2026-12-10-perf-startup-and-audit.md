<h1 align="center">🧪 Spike: Startup Time and Audit Writes Under Load</h1>

<p align="center">
  <em>Audit 2026-12-09, HOU-PERF-001 and HOU-PERF-002: measured first, then changed only what the numbers called for.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-done-2ea44f?style=for-the-badge" alt="Status: done">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-spikes-6B7280?style=for-the-badge" alt="Back to spikes"></a>
</p>

---

**Date:** 2026-12-10 · **Machine:** Windows 11 (10.0.26300), 12 logical CPUs, WSL with distributions installed · **Scripts:** [`spikes/startup-bench.mjs`](../../../spikes/startup-bench.mjs), [`spikes/audit-load.mjs`](../../../spikes/audit-load.mjs)

## PERF-001: startup

The window records when it reaches seven points, in milliseconds since the process started ([`src/main/startup.js`](../../../src/main/startup.js)). They go into every smoke summary as `notes.startup` and into `app.log` as one `startup` line. `startup-bench.mjs` launches throwaway profiles and reads that line, with the Core running, absent (`HOUSTON_CORE_DATA` pointing at an empty folder), and hung (a Core of the bench's own, suspended with `NtSuspendProcess`). "Fresh" is a new profile each launch; "warm" reuses one. A true cold start after a reboot wasn't run.

**Before** (the shell waited for the MCP server before loading; the renderer asked for the app info, Cronsole, the workspace and the profile one after another, and the profile asks the Core with a 3 s limit). 3 runs per row, p50 / p95:

| Core | Profile | loadURL | appInfo | hubScan | first terminal output |
|---|---|---|---|---|---|
| running | fresh | 769 / 789 | 1835 / 2028 | 1982 / 26214 | 2026 / 4177 |
| running | warm | 595 / 5627 | 947 / 5976 | 1138 / 6160 | 1189 / 6223 |
| absent | fresh | 702 / 1127 | 1085 / 2521 | 2065 / 2708 | 2185 / 2791 |
| absent | warm | 501 / 540 | 829 / 867 | 5989 / 5995 | 5987 / 5997 |
| hung | fresh | 886 / 1259 | 1253 / 1694 | 4407 / 4853 | 4450 / 4898 |
| hung | warm | 525 / 547 | 867 / 906 | 4031 / 4048 | 4079 / 4093 |

**The change:**
- The shell loads without waiting for the MCP server. A terminal waits for it, at most 2 s, so the first terminal still gets the address.
- `app:info` no longer waits for the WSL distributions. The new-terminal menu asks for the shell list when it opens (`app:shells`).
- The renderer makes its boot calls together.
- The profile name joins the 🧭 button when the Core answers, instead of holding the window.

**After**, same bench:

| Core | Profile | loadURL | appInfo | hubScan | first terminal output |
|---|---|---|---|---|---|
| running | fresh | 706 / 752 | 1108 / 1692 | 1282 / 1819 | 1425 / 1856 |
| running | warm | 564 / 5502 | 985 / 5852 | 1147 / 6020 | 1199 / 6073 |
| absent | fresh (6 runs) | 666 / 779 | 1746 / 1920 | 1906 / 26184 | 1910 / 4059 |
| absent | warm | 569 / 607 | 987 / 1317 | 1151 / 1564 | 1207 / 1616 |
| hung | fresh (6 runs) | 703 / 5699 | 1896 / 6850 | 2046 / 6981 | 2089 / 6979 |
| hung | warm | 484 / 547 | 897 / 1008 | 1051 / 1201 | 1098 / 1256 |

- **A hung or absent Core no longer holds the window.** On a warm profile the first terminal output came at 1.1 s with a hung Core (4.1 s before) and 1.2 s with none (6.0 s before).
- **The audit's bar is met at the median.** With the Core hung, the window answered `app:info` at 897 ms warm and 1,896 ms fresh, against 987 ms and 1,746 ms with no Core. The bar is "the no-Core figure plus 500 ms".
- **Still open: rare stalls before the page loads.** About one launch in six or more stalls for about 5 s before `loadURL`, with or without a Core (the p95 column). On a fresh profile `hubScan` once took 26 s, both before and after the change. Neither is in the code this changed. The suspects are the first-run Chromium profile and the Project Hub scanner's first scan; each needs its own look.

## PERF-002: audit writes

The Core appends each audit event with an `fsync` on the event loop that also proxies every session's traffic. `audit-load.mjs` ran a Core of its own with 0, 1, 4 and 7 contained sessions printing 200,000 lines each. Seven, because with the connection loop that makes the 8 sessions the Core allows at once (HOU-SEC-017). Alongside them, one session opened HTTPS connections through the egress proxy in a loop, each one an audited `egress.connect`. For 15 s it timed `core.status` over the pipe every 100 ms, then `stop.all`.

**One audit append with its fsync, alone:** p50 1.2 ms, p99 4.3 ms, max 28.7 ms (2,000 appends).

| Noisy sessions | core.status p50 / p99 (ms) | Proxied TTFB p50 / p99 (ms) | Connections | egress.connect events | stop.all (ms) |
|---|---|---|---|---|---|
| 0 | 2 / 50.6 | 137.3 / 341.5 | 49 | 49 | 172 |
| 1 | 2.1 / 23.8 | 141.3 / 184.4 | 75 | 76 | 212 |
| 4 | 3.3 / 21.4 | 149.8 / 306.5 | 58 | 58 | 406 |
| 7 | 3 / 21.4 | 145.7 / 395.6 | 68 | 69 | 782 |

**Decision: no change.**
- **No degradation to fix.** The Control API's p99 stayed near 21 ms with seven noisy sessions. Proxied time to first byte didn't move with load, and Stop All stayed under a second.
- **The fsync costs little at this rate.** At about 4 audited connections a second it takes about 0.5% of the event loop.
- **Group commit would buy little and cost a guarantee.** The audit's own acceptance says an allow must be flushed before it's acted on, which rules out batching decisions.
- **The other two ideas didn't show in the numbers either.** Moving transcripts to a worker would only matter if the noisy sessions had slowed the loop, and they didn't. Caching `audit.bytes()` would speed up only Health.

**Revisit if** a workload audits hundreds of events a second, for example an agent that opens a connection per request to a busy API. The code comment in `core/audit.js` names the fix, which is to batch the non-decision events.

---

<p align="center">
  <a href="README.md">← Spikes</a> ·
  <a href="../README.md">Decisions →</a>
</p>
