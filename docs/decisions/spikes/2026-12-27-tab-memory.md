<h1 align="center">🧪 Spike: Memory per Browser Tab</h1>

<p align="center">
  <em>Ten tabs open, measured before deciding whether idle tabs need suspending. They don't yet.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-done-2ea44f?style=for-the-badge" alt="Status: done">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-spikes-6B7280?style=for-the-badge" alt="Back to spikes"></a>
</p>

---

**Date:** 2026-12-27 · **Machine:** Windows 11 (10.0.26300), 64 GB RAM · **Electron:** 45.7.0 · **Script:** [`spikes/tab-memory.mjs`](../../../spikes/tab-memory.mjs)

The script opens ten public pages in the app's own `Tabs` class, with its session rules, user agent and ad blocking, on a throwaway profile. Nine end up hidden, as background tabs are in the window. It reads each process's private memory (`app.getAppMetrics()`). Not included: the shell UI, terminals, extensions and signed-in pages.

```
npx electron spikes/tab-memory.mjs result.json
```

## All processes together

Four runs, private memory in MB. The first three stopped 5 s after closing the background tabs; the script then gained the longer wait below.

| Open | Run 1 | Run 2 | Run 3 | Run 4 |
|---|---|---|---|---|
| No tab | 302 | 294 | 294 | 294 |
| 1 tab (GitHub) | 545 | 537 | 546 | 545 |
| 10 tabs | 1,716 | 1,735 | 1,655 | 1,646 |

- **Ten tabs took about 1.7 GB in 17 processes**, about 1.1 GB of it in page processes.
- **CPU with the ten tabs settled was 1.9 to 3.6%** as Electron reports it, over 12 s, every process added up.

## Each page

| Page | MB, four runs | Processes |
|---|---|---|
| reddit.com (the active tab) | 237–311 | 2 |
| theverge.com | 187–252 | 2 |
| youtube.com | 196–215 | 1 |
| github.com | 120–129 | 1 |
| nodejs.org (`fs` docs) | 107–111 | 1 |
| bbc.com | 86–90 | 2 |
| stackoverflow.com | 73–76 | 1 |
| wikipedia.org | 48–51 | 1 |
| developer.mozilla.org | 43–44 | 1 |
| news.ycombinator.com | 26–29 | 1 |

A tab's figure covers its page and its cross-site frames. One process was shared by two tabs, so the column adds up to a little more than the total.

## What suspending could give back

Closing the nine background tabs is the most suspending them could free. Run 4 followed it:

| After closing | Total MB | Processes left from closed tabs |
|---|---|---|
| 0 s | 1,646 | – |
| 5 s | 1,101 | 2 |
| 20 s | 769 | 1 |
| 35 s | 593 | 0 |

About 1.05 GB came back, or 117 MB a tab. Two processes outlived their tabs, probably for the sites' service workers, and were gone by 35 s, so closing a tab leaks no process.

## Recommendation: don't build suspending now

- **The gain is small on a machine like this one:** about 1 GB of 64, and the hidden tabs cost little CPU.
- **It has a cost.** A suspended page reloads when you come back, losing a half-filled form or its place, and an agent's attached tab would need an exception.
- **The browser tabs are frozen except for fixes** (decision D-01, 2026-12-10).

**When to look again:** Houston on an 8 GB machine, where ten tabs would be about a fifth of the memory, or regular use with 30 or more tabs (at 117 MB each, about 3.5 GB). Long sessions weren't measured: a page left open for hours can grow past these figures.

---

<p align="center">
  <a href="README.md">← Spikes</a>
</p>
