<h1 align="center">🎓 A learning run drafts an identity's grants</h1>

<p align="center">
  <em>Run 2026-12-06 by the roadmap routine, for the Upstream changes item "Draft an identity's grants from a learning run".</em>
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-spikes-6B7280?style=for-the-badge" alt="Back to spikes"></a>
</p>

---

## Verdict

| Check | Result |
|:---|:---|
| Capture on a terminal | **Works**, with a catch: on `spawnWithPty` the report is written but `outputMetadata` is empty, and the executor prints the report's path into the terminal. The runner reads the report from the session's own folder instead, which the container can't write |
| S1's read paths | `node --test` proposed `C:/Program Files/nodejs/**` and `python -m pytest` proposed `C:/Python312/**`, two of the three S1 found by hand. `git status` proposed nothing: it runs with no grant on `C:\Program Files\Git`, which every app container may read, so that S1 grant was never needed |
| After the operator adds a draft | `python -m pytest` passes and proposes nothing |
| Hosts | `curl` to a host no grant allows proposed `net:pypi.org:443` |
| Noise | The capture also reports reads inside granted folders (80 on the passing pytest run) and of the folders above the workspace. Both are left out (`already granted`, `folders above a granted one`) |
| Nothing granted | The identity's grants change only by the operator's `grant.add`; every draft is a `grant.proposed` audit event |

## Setup

Windows 11 Home, build 26300.9974, Node 24.22.1, `@microsoft/mxc-sdk` 1.1.0, process container backend, not elevated, run from PowerShell. `<root>` is a scratch folder outside the user profile; `<repo>` is the checkout.

## Capture on a terminal

A scratch script built a request with `core/launch.js` (no grants but the workspace and temp folder), set `captureDenials: { mode: 'block' }`, started `python -c "print(1)"` with `spawnWithPty`, waited, and listed the output folder:

```text
files [ 'denials.21740_f5528562bdc3595099ed00ec855a9ef5.json', 'denials.21740_f5528562bdc3595099ed00ec855a9ef5.verbose.json', 'tmp', 'ws' ]
exit 1 Access is denied.
]0;<repo>\node_modules\@microsoft\mxc-sdk\bin\x64\wxc-exec.exe{"type":"captureDenials","outputPath":"<root>\\denials.21740_f5528562bdc3595099ed00ec855a9ef5.json","exitCode":1,"totalDenials":3,"deniedResourcesTruncated":false}
meta undefined
```

The same request through `run()` (no terminal) gives the path in `outputMetadata`, as the 2026-12-02 spike found. A session is always on a terminal, so the runner takes `outputMetadata`'s path when there is one and otherwise the one `denials.*.json` (not `.verbose.json`) in `<sessions>\<id>\`. Only `<sessions>\<id>\tmp` is granted to the container, so the agent can't put a report there, and one it prints into its terminal is never read.

With `C:\Python312` granted read-only, a passing `python -m pytest` still reported 84 denials, 80 of them reads inside `C:\Python312` (site-packages `.pth` files, `Lib` folders, `DLLs\*.pyd`) and 5 of the scratch folder above the workspace. The capture names them; the command doesn't need them.

## The learning run

```powershell
$env:H1_ROOT = '<root>'; node spikes/h7-learn.mjs
```

It starts a Core in `<root>\houston-learn-check`, makes `local:learner` with one grant (write on a fresh git repo holding S1's files), and calls `identity.learn` over the Control API for each of S1's commands, with Git, Node and Python 3.12 on `PATH` but no grant on them.

```text
=== git status: exit 0
  propose nothing
  ignored {"other denials":1,"capability denials":1}
=== node --test: exit 1
  propose read file:C:/Program Files/nodejs/**  (refused: C:/Program Files/nodejs/node.exe)
  ignored {"other denials":1}
=== python -m pytest: exit 1
  propose read file:C:/Python312/**  (refused: C:/Python312/python.exe)
  ignored {"other denials":1}
--- operator adds read file:C:/Python312/**
=== python -m pytest, again: exit 0
  propose nothing
  ignored {"other denials":1,"already granted":80,"under a global deny or the users folder":1,"folders above a granted one":1}
=== curl a host: exit 7
  propose connect net:pypi.org:443  (refused: pypi.org:443)
  ignored {"other denials":1}
--- audit (learning events) ---
3 grant.change allow 3ec43acc-c9b2-42cd-975f-f4c55270adfc
5 session.start allow <session> learn=true
6 session.end allow <session> 0
7 session.start allow <session> learn=true
8 grant.proposed deny file:C:/Program Files/nodejs/**
9 session.end allow <session> 1
10 session.start allow <session> learn=true
11 grant.proposed deny file:C:/Python312/**
12 session.end allow <session> 1
13 grant.change allow bf283d88-55a4-45fe-abed-f4308154dccf
14 session.start allow <session> learn=true
15 session.end allow <session> 0
16 session.start allow <session> learn=true
17 egress.connect deny pypi.org:443 not on the allow-list
18 grant.proposed deny net:pypi.org:443
19 session.end allow <session> 7
sessions folder left: 0 entries
```

Event 3 is the workspace grant; 13 is the operator adding the Python draft. The first run of the script showed the two kinds of noise above as proposals (`file:<root>/ws/**` read, from reads in the write-granted workspace), which is why a write allow now covers reads and folders above a grant are left out.

## What this changes

- `identity.learn` and `core/learn.js`, documented in [core/README.md](../../../core/README.md#-learning-runs).
- S1's list had one grant too many: Git under `Program Files` needs none. Node's folder does (its ACL doesn't let app containers read it), and so does Python under `C:\`.

---

<p align="center">
  <a href="README.md">← Spikes</a>
</p>
