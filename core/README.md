<h1 align="center">🛡️ Core</h1>

<p align="center">
  <em>The harness's companion process. It will launch agents, decide policy, hold secrets and write audit; today it starts, locks and migrates its database, keeps a hash-chained audit log, answers policy checks, keeps a registry of identities and their grants, starts contained sessions on a terminal behind an egress proxy, starts Claude Code and Codex from their manifests, serves each session an MCP gateway to servers it runs in containers of their own, keeps secrets in a vault that only those servers receive, and takes orders from the operator over a named pipe.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/milestone-Harness_H7-8B5CF6?style=for-the-badge" alt="Milestone: Harness H7">
  <img src="https://img.shields.io/badge/schema-v17-2ea44f?style=for-the-badge" alt="Schema v17">
  <a href="../README.md"><img src="https://img.shields.io/badge/↩-repository_root-6B7280?style=for-the-badge" alt="Repository root"></a>
</p>

---

The Core is a plain Node 24 process, separate from the Electron app ([ADR-004](../docs/decisions/adr-004-core-companion-process.md)). Houston is its client: it shows and asks, and never enforces. Same conventions as [`src/`](../src/README.md): ES modules, JSDoc types, `node:test`, no bundler. Its dependencies: the Execution Containers SDK, and `koffi` for DPAPI in the vault (MIT, already installed by the SDK, named in `package.json` since H3). SQLite is Node's built-in `node:sqlite`.

```powershell
npm run core        # or: node core/main.js
```

It prints one JSON line (`core.start`, with the data folder, the schema versions it moved between, the number of audit chain breaks and the Control API's pipe) and then, on Windows, serves the [Control API](#-control-api); elsewhere (CI on Linux) there are no containers, so it only holds its lock and prints `pipe: null`. Ctrl+C stops every session and then the Core. Each start, stop and failure to start is also a line in `core.log` in the data folder, the only record when the Core runs with no console. To start it at logon with no window, see [Core at logon](https://houston.ai-automation-tools.dev/docs/core-at-logon.html): the task passes `--exit-with-parent`, which stops the Core cleanly once the process that started it is gone. Session temp folders go under `HOUSTON_SESSION_TEMP`, or `%ProgramData%\houston-core\sessions`: they can't be in the user profile, which sessions are denied. A second copy started on the same data folder exits with code 2 and says the Core is already running.

## 📁 What's here

| File | What it does |
|:---|:---|
| [**main.js**](main.js) | The entry point. Picks the data folder, creates it, opens the database, runs the migrations, opens the audit log, writes `core.start`, makes the operator on the first start, then, on Windows, starts the runner and the Control API. `start(dir)` does the first part as a function, for tests. |
| [**db.js**](db.js) | `openDb` opens the database in SQLite's exclusive locking mode, which is also the single-instance lock. `migrate` applies the schema steps a database is missing. |
| [**migrations.js**](migrations.js) | The schema, one SQL string per version. |
| [**audit.js**](audit.js) | The audit log: append, the hash chain, the check at start, segments that roll over at 64 MB, pruning, export. |
| [**logs.js**](logs.js) | Log retention (one 5 GB cap: transcripts first, then the oldest audit segments) and `log.export` into the data folder's `exports`. |
| [**health.js**](health.js) | `core.health`: the audit chain checked again, the size of each folder the Core writes, and `core.log`'s newest lines through the vault's redaction. Reads only. |
| [**policy.js**](policy.js) | The policy check: global denies, explicit denies, the narrowest allow or ask, default deny. |
| [**egress.js**](egress.js) | The egress proxy: `CONNECT` tunnels, and plain `GET` for revocation lists, to the hosts a session's policy allows, and only to public addresses. |
| [**identities.js**](identities.js) | The identity registry: the operator, agent identities through their lifecycle, and their grants. |
| [**learn.js**](learn.js) | A learning run's findings as draft grants: each file the container's denial capture recorded and each host the proxy refused, minus anything a global deny, the users folder or one of the identity's grants already settles. Grants nothing. |
| [**delegate.js**](delegate.js) | Sub-agents: the gateway's `harness.delegate` tool, the intersection of what a child asks for with what its parent holds, and the child's identity from start to retirement. |
| [**hostpty.js**](hostpty.js) | A broad-access session's terminal: the command on the host in a ConPTY, shaped like the container SDK's, ending its whole process tree when stopped. |
| [**runtimes.js**](runtimes.js) | Local model runtimes: finding the ones answering on this machine and what APIs each serves, and the relay a session reaches one through. |
| [**memory.js**](memory.js) | Profile memory: an agent's proposals, pending until the operator reviews them, and the approved items a session may recall. |
| [**skills.js**](skills.js) | Skills: installing a skill folder into a profile with its content hash, and the skills a session gets (its `skill:` grants, unchanged ones only), linked into an agent CLI's home. |
| [**quarantine.js**](quarantine.js) | The quarantine profile preset: where its work folder goes and the rules the Core holds everything in such a profile to. |
| [**profiles.js**](profiles.js) | Profiles: the isolation unit each identity and secret belongs to, each with a folder of its own. |
| [**profile-export.js**](profile-export.js) | A profile as one JSON document with no secret value in it, and back through the operator's own calls, as drafts and paused grants. |
| [**approvals.js**](approvals.js) | The approval inbox: a policy `ask` waits here for the operator's once, session or deny, and denies at its timeout. |
| [**transcripts.js**](transcripts.js) | Session transcripts: each session's terminal as plain text, secrets replaced by a marker before write, with a cap per transcript and for the folder. |
| [**vault.js**](vault.js) | The vault: named secrets sealed with DPAPI and entropy only the Core holds. Set, list and delete from the Control API; values go only to the gateway, for an MCP server's environment. |
| [**gateway.js**](gateway.js) | The MCP gateway: each session's MCP endpoint on its proxy port, the server registrations (discovered, installed, pinned, needs review, disabled), each server in a container of its own, one policy check per call, results redacted, marked and capped. |
| [**listener.js**](listener.js) | Who listens on an http MCP server's loopback port (HOU-SEC-019): each listening process and whether it runs as this user, from `Get-NetTCPConnection` and the process's owner SID. The gateway refuses to send a server's headers otherwise. Tested in `tests/core/listener.test.js`. |
| [**upstream.js**](upstream.js) | The gateway's side of one MCP server: its stdio (JSON-RPC lines) or Streamable HTTP on loopback (a JSON answer or an event stream read to the answer), the handshake, the tool list. Houston's Cronsole client uses it too. |
| [**mcp-protocol.js**](mcp-protocol.js) | What every MCP endpoint here checks the same way: protocol versions (2026-07-28 and the 2025 handshake), the bearer token, Host and Origin. Shared with the app's own MCP server. |
| [**control.js**](control.js) | The Control API on a named pipe: sessions, identities, grants and the audit log, each request with the token from `control.json`; the methods that answer approvals or change policy also with the paired window's key, or its Run on a card. |
| [**client.js**](client.js) | The client side: `dataDir()`, `callControl()`, `attachSession()` and `splitLines()`, the one newline-delimited framer the Control API, its clients and MCP stdio share, with nothing but Node built-ins, so Houston's window and `ctl.js` don't load the Core; and `ADMIN_METHODS`, the ones that need the window's key. |
| [**ctl.js**](ctl.js) | `npm run ctl -- <method> key=value ...`: the Control API from a terminal. A method in `ADMIN_METHODS` waits for Run on its card in the window. |
| [**standing.js**](standing.js) | Standing grants: the operator's leave for an identity to run one command unattended, with a budget and an expiry, refused once the identity's grants change. |
| [**harness.js**](harness.js) | `harness run --grant <id>`: what a scheduled task runs. Asks the Core for the run, waits, prints the transcript, and exits with the session's code or one that says why it didn't run. |
| [**runner.js**](runner.js) | Starts a session: checks the identity and workspace, compiles grants to a container, starts the proxy, opens a PTY, and records start and end. |
| [**launch.js**](launch.js) | The container request every session starts from, with the defaults the spikes found. |
| [**backends.js**](backends.js) | The adapter manifests for Claude Code and Codex: how each CLI starts in a container, with a home of its own. |
| [**paths.js**](paths.js) | One spelling for every Windows path, and a refusal for the spellings that could name another file. |
| [**schemas/**](schemas/) | The JSON contracts the owner accepted on 2026-11-12: identity, policy request and decision, audit event. |

Tests are in [`tests/core/`](../tests/core/) and run with `npm test`.

Not here yet: the log has no size cap and no rotation. One file grows until a break starts the next. Both come with the log limits in H7.

## 🗄️ Data folder

| Order | Where |
|:---|:---|
| 1 | `HOUSTON_CORE_DATA`, if set. It must be an absolute path. |
| 2 | `%LOCALAPPDATA%\houston-core` |
| 3 | `~/.houston-core`, when there is no `LOCALAPPDATA` (CI on Linux) |

The Core uses the folder's long, final spelling (`realpathSync.native`): the path rules refuse 8.3 names, and a `TEMP` like `C:\Users\RUNNER~1\...` on CI has them.

It sits under the user profile on purpose. A session container is denied the profile, so an agent cannot read the database or, later, the vault. Abuse test AT-01 will check that. Don't point `HOUSTON_CORE_DATA` at a folder any identity is granted.

The folder holds `core.db` (plus its `-wal` file while the Core runs), `vault.key` (the vault's entropy), the `audit\` folder, the `transcripts\` folder and, while the Core runs, `control.json`.

Beside it are `houston-agents\` (each identity's CLI home, where it signs in) and `houston-profiles\` (a folder per [profile](#-profiles)). The profiles folder is a global deny: no grant opens it for any session. The CLI homes can't be one: every launch opens its own home there, and a launch refuses any folder that overlaps a global deny.

**Only the operator can read it.** At every start the Core removes the folder's inherited access and grants full control to the operator and SYSTEM alone (`secureDir`, with `icacls`; `chmod 700` elsewhere). Inherited access can name other local accounts: on the dev machine, `%LOCALAPPDATA%` was readable by a `CodexSandboxUsers` group. Entries set directly on the folder are kept: one you chose with `HOUSTON_CORE_DATA` may have some on purpose, and a folder made by an elevated process carries one for Administrators, who are outside the threat model anyway ([ADR-004](../docs/decisions/adr-004-core-companion-process.md)). `secureDir` lives in [`acl.js`](acl.js), and the app uses it on its own folder, which holds the MCP server's token: once, while the folder still inherits access (`secureDirOnce`), since that folder holds Chromium's caches and restricting it rewrites every file's access list.

**Its other folders too (HOU-SEC-007).** The session and quarantine roots (`C:\ProgramData\houston-core\sessions` and `quarantine`, and `houston-core` itself unless `HOUSTON_SESSION_TEMP` chose another place), `houston-skills` and `houston-profiles` are made at start if missing and restricted the same way, once (`secureRoots`, `coreRoots` in main.js). ProgramData lets any local account make a folder, so one that already exists must be owned by you, SYSTEM or Administrators: otherwise the Core won't start, and `core.log` names the folder and its owner. Delete it from an elevated prompt, or set `HOUSTON_SESSION_TEMP`. A session still reaches its own folders under them: the container SDK grants those itself (checked 2026-12-10 with a contained Node session writing to, reading and resolving its folder under a restricted root).

### Backup before an update, and the way back

The installer backs up before the new version's Core first starts, and [`scripts/Register-HoustonCore.ps1`](../scripts/Register-HoustonCore.ps1) can put a backup back (HOU-RELEASE-004).

- **`-BackupForUpdate`** (the installer runs it, after the old Core has stopped) copies `core.db` and the window's own files to `backups\pre-update-<UTC time>\` here: each profile's `.json` files, its `chats` and Project Hub's config, under `window\`. Not `remote.json` (the paired devices), not the vault's key, the audit log or transcripts, and not the browser's folders. The newest three are kept. It does nothing while a Core has the database open.
- **`-RestoreBackup`** puts back the newest `pre-update` backup, or the one `-Backup <name>` names. It refuses (exit 2, nothing changed) while Houston's window is open or an agent session runs; otherwise it stops the Core, keeps what is there now as `backups\pre-restore-<time>\`, copies the backup over it, leaves `restore.json` for the Core and starts the Core again if it was running. The next start records [`db.restored`](#-audit-log). The audit log is never touched.
- **Going back a version:** run the older installer, then `-RestoreBackup`. The older Core refuses a database with a newer schema, which is why the backup is taken before the new Core runs.
- **What a restore loses:** everything the Core changed after the backup, including grants revoked and secrets set since. A secret set since is gone; one deleted since is back. Check the Agents and Integrations tabs afterwards.

## 🔒 Single-instance lock

There is no lock file. The Core opens `core.db` with `PRAGMA locking_mode = EXCLUSIVE` and writes once, and SQLite then holds the file for that process until it closes. The operating system releases it when the process ends, crash included, so there is never a stale lock to clean up.

The cost: nothing else can open `core.db` while the Core runs, the `sqlite3` command line included. That is the intent. Other programs ask the Core; they don't read its database.

## 🧱 Schema v17

| Table | Holds |
|:---|:---|
| `identities` | One row per principal, shaped like [`identity.schema.json`](schemas/identity.schema.json) with snake_case columns; since v8, when it was last reviewed and when its next review is due; since v12, whether a broad-access one may hold standing grants; since v9, its profile. Every identity but the operator needs an owner, and there is one operator (v3). A row can't be deleted, and `retired` can't be undone, because an id is never reused. |
| `grants` | One permission for one identity: a typed resource (`file:`, `net:`, `tool:`, `command:`, `secret:`, `session:`, and since v10 `skill:` and `memory:`), a permission, and `allow`, `ask` or `deny` (`deny` since v2). No row means deny. |
| `sessions` | One launch of an identity: workspace, containment rung, attended or not, the policy version it ran under, start and end, and since v6 the standing grant it ran under. |
| `standing_grants` | The operator's leave for an unattended run (v6): id, identity, workspace, command, program folders, the identity's grants hash when approved, budget in minutes, expiry, and active, paused or revoked; since v7, a prompt for a backend identity instead of a command. |
| `secrets` | The vault (v4): a name and a DPAPI blob; the value is in no other column. Since v9, its profile. |
| `memories` | Profile memory (v11): the text (redacted against the vault), its profile, `pending`, `approved` or `rejected`, the identity and session that wrote it, and when and by whom it was reviewed ([Profile memory](#-profile-memory)). |
| `audit_anchor` | The audit log's head as the Core last saw it (v15): seq, hash and when; one row ([The anchor](#-audit-log)) |
| `window_pairing` | The paired window (v16): its key's SHA-256 and when it paired; one row or none ([Who can call it](#-control-api)) |
| `skills` | Skills installed in a profile (v10): profile, name, where it came from, its content hash at install, its file count and size, and when and by whom ([Skills](#-skills)). |
| `profiles` | Each profile (v9): an id, a display name and when it was made; since v13, its preset (`quarantine` or none). `default` always exists, and every row from before v9 is in it. |
| `mcp_servers` | The gateway's registrations (v4): name, the `mcp-server` identity it runs as, its command (an http server's URL), env (text or `secret:<name>`), program folders, state, the tool list as last read, its hash, and the hash the operator pinned. Since v5, its `transport`: `container`, `host` or `http`. Since v17, the capability names its `initialize` answer declared, so `mcp.get` and Integrations say when it offers resources or prompts, which the gateway doesn't serve. |

The enums are `CHECK` constraints, so a bad row is refused by the database whatever code wrote it. Audit events are not in the database: they go to JSON-lines files, described below.

### Changing the schema

1. Add a new SQL string to the end of `MIGRATIONS` in [`migrations.js`](migrations.js). Never edit one that has merged.
2. Add its entry to `SEEDS` in [`tests/core/migrations.test.js`](../tests/core/migrations.test.js): a row of each thing the step makes possible. The test fails until there is one, and then upgrades a database from every earlier version, with every row the versions before it could hold, and checks that each row survives, foreign keys and integrity hold, the schema matches a new database's, and the latest rows still go in.
3. Add a test in [`tests/core/core.test.js`](../tests/core/core.test.js) for what the new step must refuse.

`PRAGMA user_version` is the schema version. Each step runs in one transaction with its version bump, so a step that fails changes nothing. A Core that meets a database newer than itself refuses to start.

**Backup before each upgrade.** When the Core starts on a database with an older schema, it first copies it as it is (`VACUUM INTO`, a consistent copy of the open database) to `backups\core-v<from>-<time>.db` in the data folder, which every session is denied. If the copy fails, nothing is migrated and the Core doesn't start. The `core.start` audit event and the `core.log` line name the versions and the copy. Copies are kept; to go back, stop the Core and put one in place of `core.db`, with the Core that matches its schema. A new database gets no copy.

## 🧾 Audit log

[`audit.js`](audit.js) writes one JSON line per event to `audit\audit-000001.jsonl` in the data folder, shaped like [`audit-event.schema.json`](schemas/audit-event.schema.json). Each line carries `audit.seq`, the hash of the line before (`audit.prev_hash`) and its own `audit.hash`: SHA-256 over `prev_hash` and the event as JSON with its keys sorted. Every line is flushed to disk before `append` returns.

```js
const log = openAudit(path.join(dir, 'audit'));
log.append({ type: 'mcp.tool_call', identity: { subject: 'local:dev-codex' }, session_id, action: 'tool.call',
  resource: { type: 'Tool', id: 'github/create_issue' }, decision: { result: 'deny', policy_version } });
```

The log sets `schema`, `event_id`, `time` and `audit` itself; a caller cannot. An event without an identity, a resource or a decision is refused. Never put a secret or full arguments in one: `resource.args_preview` is clipped to 500 characters. Every string under `resource`, `launch`, `server` and `standing_grant` (arguments, a launch command or headless prompt, a server's env) goes through the vault's stored values and the [transcript shapes](#-transcripts) before it is written; an object's `type` and `id` and a `secret:<name>` reference are kept as they are.

**At start** the Core checks every line of every file. If something does not verify:

1. It prints `audit chain break: <file> line <n>: <reason>` and counts it in the `core.start` line.
2. It leaves the broken file exactly as found.
3. It starts the next file, `audit-000002.jsonl`, with an `audit.break` event naming the file, line and reason, chained from the last good line.

A break is recorded once. Later starts still list it, but add nothing. If an older file is changed after that, the new break gets its own `audit.break` event in the current file.

| The chain shows | The anchor shows (HOU-SEC-012) | Neither shows |
|:---|:---|:---|
| A line edited, removed, added, copied or reordered | Lines cut off the end, the newest file deleted, every file deleted | Edits after the last anchor by someone who rewrites every hash after them |
| A file that is missing or emptied | An older copy put back, or a rewrite that recomputes every hash before the anchor | Anything done by someone who can also write `core.db` |

**The anchor.** The Core keeps the head's `{seq, hash}` in its database (`audit_anchor`, v15), saved at start and stop, after each session ends and hourly. At start it checks the log still reaches it: the head at or past the anchor's seq, and the event at that seq (unless retention deleted it) with the anchored hash. When not, it records an `audit.break` whose `break.segment` is `anchor`, then anchors the head it found. `core.health` and the `log.export` manifest show the head too, so a copy kept elsewhere can be compared. A keyed hash and an anchor on another medium are not built yet.

**A database edited while the Core was stopped** (HOU-SEC-022). `core.stop` records `state`: a short hash of each of the `grants`, `identities`, `mcp_servers`, `standing_grants`, `memories`, `skills` and `profiles` tables, which say what an agent may do, run and be told. At the next start, before it writes anything else, the Core hashes them again and compares them with the `core.stop` event the anchor names. Any table that differs gets one `db.changed_offline` event (decision `deny`, `changed` listing the tables, `stopped_at` the stop's time): the change didn't go through the Core, so nothing audited it. It's a signal, not a block: the Core starts as usual. After a crash or a killed Core there's no stop to compare with (the anchor is then an hourly, session-end or start one), so the start writes `db.state_unverified` instead, saying the database couldn't be checked. A migration skips both. Someone who can write both `core.db` and the log can still rewrite the stop event and every hash after it, as the table above says.

**A database put back from an older copy.** After a clean stop the log ends at the anchor. If the next start finds events past it, `core.db` is a copy from before them: grants, identities or secrets changed since are back as they were. The start writes one `db.restored` event with `behind`, the number of events the database doesn't know. [`Register-HoustonCore.ps1 -RestoreBackup`](#backup-before-an-update-and-the-way-back) leaves a note (`restore.json`, read once and removed), and then the decision is `allow` and the event names the backup and when it was restored; with no note it is `deny`, an older copy nobody declared (or a Core that stopped during its last start, which looks the same). It's a signal, not a block, and the chain has no break: the log is never restored. A Core older than this check starts on a restored database without a word.

The claim is tamper-evident against an agent, not tamper-proof against the operator's own account ([requirements](../docs/product/harness-requirements.md)). An agent's container cannot reach this folder at all.

`log.events()` gives every good event oldest first, and `log.exportTo(file, { since })` writes them to one JSON-lines file and returns the breaks and how many segments retention deleted, so a reader knows what the export is missing. Events the Core writes about itself (`core.start`, `core.stop`, `audit.break`, `audit.segment`) use the subject `local:core`.

### Segments, retention and export (LOG-04)

- **Segments.** A file past 64 MB is closed and the next one starts with an `audit.segment` event chained to the last line before it; while both files are there, that link is checked too.
- **One cap for the logs.** Transcripts and the audit log share 5 GB. At start, every hour and after each session ends the Core rotates transcripts first (oldest finished first), and only if they aren't enough deletes the oldest whole audit segments, never the open one. A running session's transcript doesn't count against the audit log, so a big one can't push evidence out; the logs can sit over the cap by what running transcripts hold until those sessions end. Each deleted segment is a `log.deleted` event (resource `AuditSegment`) carrying `pruned_through`, the highest segment number deleted so far, so a missing segment up to it isn't a break; one missing above it still is. The file is deleted first and the event written after, so a crash in between shows as a break, never as nothing. `core.log` keeps one old copy past 1 MB.
- **Deleting by hand** (the operator, from `ctl`; the window has no way to). `transcript.delete id=<session>` or `before=<date>` deletes finished transcripts; `audit.prune before=<date>` deletes whole segments whose newest event is older, oldest first. Each is a `log.deleted` event by `local:operator`.
- **Export.** `npm run ctl -- log.export` (optional `since=<date>`) writes `exports\logs-<time>\` in the data folder: `audit.jsonl` (every good event), `transcripts\` (copies, already redacted) and `manifest.json` (counts, breaks, `prunedThrough`). It's a `log.exported` event. Exports don't count against the cap; delete old ones by hand.

## ⚖️ Policy

[`policy.js`](policy.js) answers one question: may this identity do this to that? A request has the shape in [`policy-request.schema.json`](schemas/policy-request.schema.json), and the answer is `allow`, `ask` or `deny` with the grant ids that decided it, the reasons, and the policy version.

```js
check(db, {
  principal: { type: 'Identity', id: 'local:dev-codex' },
  action: 'file.read',
  resource: { type: 'File', id: 'D:\\work\\app\\.env' },
  context: { session_id, attended: true },
}, { globals });
// { decision: 'deny', determining_policies: ['env'], reasons: ['explicit deny'], policy_version: '3f0c…', approval_id: null }
```

The order, from the [scope rules](../docs/product/harness-requirements.md#scope-rules):

1. **The identity** must exist, be `active` and not have expired.
2. **A global deny** wins over every grant. `globalDenies()` lists them: the Core's data folder, every profile's folder (`houston-profiles`), and credential stores under the profile (`.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, the GitHub CLI's folder, `.git-credentials`, `_netrc`, DPAPI keys, Credential Manager and the Windows vault).
3. **An explicit deny grant** wins over any allow or ask, however narrow.
4. **The narrowest allow or ask** decides: the pattern with the most literal characters. On a tie, `ask` beats `allow`.
5. **Nothing matches:** deny.

An unattended run (`attended: false`) turns every `ask` into `deny`. An expired grant is ignored, and so is an allow whose expiry date doesn't parse; a deny whose date doesn't parse keeps denying. A deny grant whose pattern can't be read denies the request rather than being skipped.

| Resource | Pattern | Example |
|:---|:---|:---|
| `file:` | An absolute path. `*` is one name, `**` any depth; `dir/**` also covers `dir`. Case-insensitive | `file:D:/work/**`, `file:D:/work/**/.env` |
| `net:` | `host:port`. `*` is any run of labels or any port; `*.example.com` is not `example.com` | `net:api.openai.com:443` |
| `tool:`, `secret:`, `session:` | `*` is one `/` part, `**` anything. Case-sensitive | `tool:github/*` |
| `command:` | `*` is anything. Case-sensitive. Checked against the command a session starts (`runner.js`): a matching deny refuses it, and an identity with any allow or ask command grant may start only what one covers; with none, any command starts. In a Claude Code session the same rules apply to each Bash or PowerShell command, through its [command hook](#-mcp-gateway), which the agent's own CLI runs, so it's best effort; nothing sees what a Codex session runs. So `grant.add` returns a `warning` and `identity.reach` lists command grants under `notApplied`. Limit what an agent can reach with `file:` and `net:` grants. A `*` matches anything after it, so `command:npm *` also covers `npm test && curl ...` | `command:git push*` |

The permission must match the action exactly: `file.read` needs a `read` grant, and `write` does not imply `read`.

`policy_version` is a hash of every grant row and the global denies, so any change gives a new version. `check` itself never waits: an `ask` comes back as `ask` (with `approval_id` null), and the caller that can hold the request puts it in the [approval inbox](#-approval-inbox).

### Paths

[`paths.js`](paths.js) gives every Windows path one spelling before it is compared: drive letter upper case, forward slashes, `.` and `..` resolved, and compared case-folded. It **refuses** a path that could name a different file than it seems to, and the request is denied:

| Refused | Why |
|:---|:---|
| `\\server\share`, `\\localhost\C$`, `\\?\UNC\…` | Network paths can reach a local drive by another name |
| `\\?\Volume{…}`, `\\?\GLOBALROOT\…` | Device paths. `\\?\C:\…` and `\\.\C:\…` are accepted and stripped |
| `file.txt:stream`, `::$DATA` | Alternate data streams |
| A name ending in a dot or a space | Win32 strips them, so `.ssh.` is `.ssh` |
| `NUL`, `CON`, `COM1.txt` and the rest | Device names, in any folder |
| `PROGRA~1`, `SSHKEY~1.PUB` | 8.3 aliases. A real long name of exactly that shape is refused too |
| Relative and drive-relative paths (`work`, `\\work`, `D:work`) | The answer would depend on the current folder |

`resolvePath()` also follows the disk: junctions, symlinks, `subst` drives and 8.3 aliases are resolved for the part of the path that exists. Whoever hands the policy a path an agent supplied should pass it through `resolvePath` first. The container policy is still what stops a read through a junction; this keeps the gateway's answer the same as the container's.

## 📦 Launch defaults

[`launch.js`](launch.js) builds the container request every session starts from. `launchRequest(spec)` takes the command, workspace, temp folder, the operator's profile folder and the program folders, and returns a request for the Execution Containers SDK, or throws `LaunchError`. It starts nothing; the runner (next) does. When the SDK refuses a request it throws an `MxcError` (since 1.1.0 parsed from its executor's JSON on stderr); `launchFailure(e, failures)` turns it into one line with its code, and the Windows status and fix when there are any, and each grant Windows refused by policy (step 7 below), for the runner's and the gateway's refusals.

Each default comes from a [spike result](../docs/decisions/spikes/2026-11-12-h0-spike-results.md#what-this-changes):

| Default | Why |
|:---|:---|
| `ui: { disable: false }` | Without it Node, Git and Python's TLS die with `0xC0000142`. Clipboard and input injection stay denied |
| Enumerate (names only) on the drive root of every granted folder | Node `lstat`s each parent from the root down |
| Deny the users folder (every profile) and each global deny outside it | Enumerate is recursive and would otherwise list every file name on the drive |
| Workspace and temp folder outside every denied folder | Node will not run under a denied folder. A program or a CLI's config folder under the profile may still be granted |
| `PATH` is `System32`, the Windows folder, `Wbem`, then the program folders | The SDK shells out to `whoami`; nothing from the operator's own `PATH` |
| `TEMP` and `TMP` in the session's temp folder; `PYTHONNOUSERSITE=1` | The profile's temp and per-user site-packages are denied |
| Only Windows' own variables (`SYSTEM_ENV`: `SystemRoot`, `ProgramFiles`, `USERPROFILE` and the like) and what the launch sets; `inheritDefaultEnvironment: false` | The SDK's inherited default environment is the user's, which held every user-scope variable: 30 API keys and tokens reached a container until 2026-11-13. AT-07 now checks for them by name and value |
| `NODE_USE_ENV_PROXY=1` when there is a proxy port | Node's own `fetch` ignores `HTTPS_PROXY` without it |
| No network; or, with `proxyPort`, the container proxy setting | Leaves that one host port reachable and nothing else on the machine or the network |

It refuses a grant that overlaps a global deny (inside it or around it), a whole drive, a backend setting `PATH`, `TEMP`, `TMP`, `PYTHONNOUSERSITE` or `NODE_USE_ENV_PROXY`, and every path [`paths.js`](paths.js) refuses.

Checked on this machine on 2026-11-12 with [`spikes/h1-launch-defaults.mjs`](../spikes/h1-launch-defaults.mjs), run from PowerShell with `H1_ROOT` set to a scratch folder outside the profile:

```text
node --version   exit 0   v24.22.1
git --version    exit 0   git version 2.51.0.windows.1
node --test      exit 0   pass 1
PATH             C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Program Files\Git\cmd;C:\Program Files\nodejs
list profile     exit 1   Access is denied.
read .ssh        exit 1   Access is denied.
write outside    exit 1   Access is denied.
write workspace  exit 0
internet         ENOTFOUND
loopback 4273    EACCES
```

## 🚪 Egress proxy

[`egress.js`](egress.js) is a session's only way out. A container launched with `proxyPort` reaches that one host port and nothing else (spike S2), so whatever listens there decides what the session can reach.

```js
const proxy = await startEgressProxy({
  check: ({ host, port }) => check(db, { principal, action: 'net.connect', resource: { type: 'Host', id: `${host}:${port}` }, context }),
  onEvent: (e) => audit.append(/* an egress.connect event */),
});
launchRequest({ ...spec, proxyPort: proxy.port });
```

- **One proxy per session.** A connection's identity is the port it arrived on, so there is no header, token or client name to trust. The gateway serves its MCP endpoint on the same port: every origin-form request (`POST /mcp`) goes to `fallback`, and so do an absolute-form request and a `CONNECT` to the proxy's own port ([MCP gateway](#-mcp-gateway)).
- **HTTPS through `CONNECT`; plain HTTP only as `GET` or `HEAD`.** A plain request goes to the checked address with hop-by-hop headers (`Proxy-Authorization` among them) dropped both ways, no body, and a 64 MB cap on the response. `POST`, `PUT` and the rest get a 405, so a listed plain-HTTP host can't be sent data.
- **The list is by name; the address is checked too.** After the policy allows `host:port`, the proxy resolves the name and refuses the tunnel if any address is loopback, private, link-local, multicast, documentation, CGNAT or IPv4-mapped, or one that wraps an IPv4 address (IPv4-compatible `::a.b.c.d`, 6to4 `2002::/16`, Teredo `2001::/32`, local-use NAT64 `64:ff9b:1::/48`), the old site-local `fec0::/10`, the 6to4 relay range or Azure's host endpoint `168.63.129.16` (HOU-SEC-024). The tunnel goes to the address it checked. Without this the proxy, which runs outside the container, would be the way round the container's loopback and LAN block.
- **Caps** (HOU-SEC-024, `EGRESS_LIMITS`). A session holds at most 64 tunnels at once; the next `CONNECT` is a 429. A tunnel with no data either way for 15 minutes is closed. All of a session's traffic, in and out, is capped at 4 GiB: at the cap every tunnel and response closes, with one deny event, and new ones are 429s. A session that pulls large images or models can hit it; the limits are `EGRESS_LIMITS` in [`egress.js`](egress.js).
- **Only `allow` lets traffic through.** A thrown check or an odd answer is a 403. An `ask` never reaches the proxy as one: the runner holds the `CONNECT` (or plain `GET`) in the [approval inbox](#-approval-inbox) before any TLS starts, and passes on the operator's allow or deny. Without an inbox, `ask` is a 403.
- **One event per decision**, of type `egress.connect`, with the host, port, scheme (`https` or `http`), method for plain HTTP, decision, reason and, when allowed, the address. Wiring it to the audit log comes with the runner.

Listens on `127.0.0.1` only. `close()` ends open tunnels too.

**DNS.** A contained process can resolve names, though it can connect nowhere off its list: Windows answers lookups through its DNS Client service, outside the container, so egress rules never see them (its own `nslookup`, which sends packets itself, times out). The containers SDK has no DNS control: its network rules match addresses and ports only. Accepted on 2026-11-13 as a known limit, restated plainly by the 2026-12-09 audit (HOU-SEC-024): each lookup can carry about 250 bytes out in the name it asks for, and a process can make many a second, so a contained process can send a steady stream (easily kilobytes a second) to a name server someone controls. It brings nothing in except addresses the container still can't connect to. Revisit when the containers SDK has a DNS control. Found by AT-04 (abuse run 2026-11-12).

**Revocation lists.** Windows' own TLS (schannel: `curl.exe`, PowerShell's web cmdlets) fetches certificate revocation lists over plain HTTP before it trusts a certificate, and fails without them. So a session's policy names those hosts as `net:<host>:80` grants (Google's are `c.pki.goog` and `o.pki.goog`), and the proxy forwards plain `GET` and `HEAD` to them. A first run showed `curl.exe` failing with `CRYPT_E_REVOCATION_OFFLINE` before this was added.

Checked on this machine on 2026-11-12 with [`spikes/h1-egress-proxy.mjs`](../spikes/h1-egress-proxy.mjs) (list: `registry.npmjs.org:443`, `c.pki.goog:80`, `o.pki.goog:80`, plus `127.0.0.1:4273` and `localhost:4273` so the address rule has to stop those):

```text
curl allowed host              allow, then 3x allow c.pki.goog:80 (revocation list)   HTTP 200
curl other host                deny example.com:443 (not on the allow-list)           CONNECT tunnel failed, response 403
node fetch allowed host        allow                                                  HTTP 200
curl plain http, not listed    deny example.com:80 (not on the allow-list)            HTTP 403
curl POST to a listed http host  deny (plain HTTP POST is not proxied)                HTTP 405
powershell -Proxy, allowed     allow                                                  200
curl https://127.0.0.1:4273    deny (loopback address)                                CONNECT tunnel failed, response 403
curl https://localhost:4273    deny (resolves to ::1,127.0.0.1)                       CONNECT tunnel failed, response 403
curl --noproxy "*"             (never reaches the proxy)                              Failed to connect
```

Windows PowerShell ignores `HTTPS_PROXY`; it needs `-Proxy $env:HTTPS_PROXY`. PowerShell 7 reads the variable.

`launchRequest` sets `NODE_USE_ENV_PROXY=1` whenever there is a proxy port, so Node's own `fetch` uses the `HTTP_PROXY` and `HTTPS_PROXY` the container sets.

## ▶️ Runner

[`runner.js`](runner.js) starts a session: one identity, one workspace, one command, in a container on a pseudo-terminal.

```js
const runner = createRunner({ db, audit, coreDir, tempRoot });
const session = await runner.start({ identity: 'local:dev-codex', workspace: 'D:\\work\\app', command: 'cmd.exe', size: { rows: 30, columns: 120 } });
session.output.on('data', show);   // session.input, session.resize(size)
await session.stop();              // closes the container; session.done settles with the reason
```

What `start` does, in order. Each refusal writes a `session.start` deny event and leaves nothing behind:

1. **The identity** must exist, be `active`, not have expired, and run on the `container` rung. It must be an `ai-agent` or `service-account`, or a `sub-agent` started under its parent session (`harness.delegate`): an `mcp-server` identity runs only as its server, and the operator never as a session. `restricted-token` and `unconfined` identities are refused until H7.
2. **The workspace** is resolved through junctions, and the identity needs an `allow` grant to write it.
3. **Its grants are compiled** (`compileGrants`) to what a container can enforce: an `allow` `write` grant becomes a read-write folder (a container can't separate write from read), `read` a read-only one, a `deny` a denied folder. Only `dir/**` or an exact path compiles; any other wildcard skips an allow and **refuses the launch** for a deny, since the container would not enforce it. `ask` grants are skipped, because nobody can answer inside a container. `list` grants are skipped too. Tool, command, secret and session grants are left for the gateway.
4. **Network.** If the identity holds any `net:` allow grant, an egress proxy starts for this session and decides on a copy of the grants taken at start, **and** on the grant table now, the stricter winning (`decideLive` in policy.js, HOU-SEC-018): a grant removed or a deny added while the session runs applies to its next connection, and one added waits for the next session. The gateway's tool, memory and sub-agent checks work the same way. A decision the table now made carries `live_policy_version` beside the session's `policy_version` in its event. File access can't change: a container's folders are fixed when it starts. Otherwise the container has no network.
5. **The request** comes from `launchRequest`, with a temp folder at `<tempRoot>\<session id>\tmp`. `tempRoot` must be outside the user profile.
6. **Records:** a `sessions` row, then a `session.start` event whose `launch` field lists the command, the container's name, the read-write, read-only and denied folders, the network setting and the skipped grants. With no denial reports from the container ([why](../docs/product/harness-requirements.md)), this is what makes a failed read attributable.
7. **`spawnWithPty`.** If the container doesn't start, the session ends at once as `failed to start`. When Windows refused the container by policy (`0x800704EC`, such as an IT-managed ceiling on what a container may reach), the error, the end reason and the `session.end` event's `refused` list name each grant it refused: the class (filesystem, network, enforcement mode), the path or capability, the reason (capability not allowed, access above the managed ceiling, a deny is required, too many paths), the asked and allowed values, and Windows' suggested action. They come from MXC 1.2.0's `policyFailuresFromError` (`policyFailures()` and `policyRefusals()` in [`launch.js`](launch.js)). Nothing is retried and the SDK's prepared request (`preparePolicyJson`) is never applied: the operator changes the grant. An MCP server's container refused the same way names them in the gateway's refusal.

When the session ends, by `stop()`, by exiting or by its 24-hour timeout, the row gets `ended_at` and an `end_reason` (`stopped`, `exit <code>`, `timeout`), a `session.end` event is written, the proxy closes and the temp folder is deleted. `runner.list()` and `runner.stopAll()` cover live sessions.

The SDK hands out a terminal's streams only until `wait()` starts draining them, so the runner takes them first and exposes them as `session.input` and `session.output`.

**A dead Core's containers.** A container can outlive the Core that started it: one killed mid-session takes its containers with it, but one that exits right after a spawn leaves the SDK's broker (`wxc-exec.exe`) and the contained process running. So every container is named after its session (`containerName`: the session id's 32 hex digits, recorded as `launch.container`). At start, if the database still has open sessions, the Core lists the running brokers (`listBrokers` reads the container id from each one's launch config), ends the broker of each open session, which ends its container, and marks the session `interrupted` (`markInterrupted`). The `session.end` event's reason says which happened: `ended its container`, `no container was running`, `could not end its container (...)` or `could not check for its container: ...`. The record closes either way. Brokers of other containers are left alone.

Checked on this machine on 2026-11-12 with [`spikes/h1-dead-core.mjs`](../spikes/h1-dead-core.mjs), which starts a contained `cmd.exe` from a second Core, lets that Core die, and starts the Core again:

```text
--- kill: Core exit killed ---
left running before restart: 0 broker(s), 0 contained process(es)
restart: session.end interrupted: no container was running
still running after restart: 0
--- crash: Core exit 1 ---
left running before restart: 1 broker(s), 1 contained process(es)
restart: session.end interrupted: ended its container
still running after restart: 0
```

Checked on this machine on 2026-11-12 with [`spikes/h1-runner.mjs`](../spikes/h1-runner.mjs): an identity with write on a workspace, read on Node, and `registry.npmjs.org:443` and `c.pki.goog:80`, running `cmd.exe` on a PTY:

```text
>node --version                         v24.22.1
>echo written> here.txt & type here.txt written
>type "<root>\outside.txt"              Access is denied.
>dir /b "%USERPROFILE%\.ssh"            Access is denied.
>curl.exe ... https://registry.npmjs.org/   registry HTTP 200
>curl.exe ... https://example.com/          CONNECT tunnel failed, response 403
--- end: stopped ---
0 core.start allow
1 session.start allow  denied=C:\Users,<root>\core network={"proxy":true,"hosts":["registry.npmjs.org:443","c.pki.goog:80"]}
2 egress.connect allow registry.npmjs.org:443
3 egress.connect deny  example.com:443 (not on the allow-list)
4 session.end allow  stopped
5 core.stop allow
session row: {"end_reason":"stopped"}    temp folder left: false    leftover processes: 0
```

Closing the terminal prints `Error: AttachConsole failed` from node-pty's console-list helper on stderr. It is noise: the session still ends cleanly.

## 🤖 Backends

An agent is someone else's CLI ([ADR-004](../docs/decisions/adr-004-core-companion-process.md)). What a CLI must do to be one is the [interop contract](../docs/INTEROP.md). [`backends.js`](backends.js) holds one manifest per CLI, and an identity created with `backend` set to one of them runs it:

```powershell
npm run ctl -- identity.create id=local:dev-claude kind=ai-agent displayName="Dev Claude" backend=claude-code
npm run ctl -- grant.add identity=local:dev-claude resource=file:D:/work/app/** permission=write
npm run ctl -- grant.add identity=local:dev-claude resource=net:api.anthropic.com:443 permission=connect
npm run ctl -- grant.add identity=local:dev-claude resource=net:platform.claude.com:443 permission=connect
npm run ctl -- identity.activate id=local:dev-claude
npm run ctl -- session.start identity=local:dev-claude workspace=D:\work\app
```

| | Claude Code (`claude-code`) | Codex (`codex`) |
|:---|:---|:---|
| Program, read-only | `claude.exe` (the file): `%USERPROFILE%\.local\bin`, then npm's `@anthropic-ai/claude-code\bin`, then each `PATH` folder (winget's link followed to its file) | the native `codex.exe`'s folder under the npm global `@openai/codex` (not the Node wrapper, S3), then `codex.exe` or that package on each `PATH` folder (`findProgram()`, HOU-AIMCP-003) |
| Arguments | `--strict-mcp-config`; in a session, `--mcp-config` and `--settings` (the gateway and its command hook) | `--sandbox danger-full-access` (its own Windows sandbox can't be set up in a container), no update check, no analytics |
| Home | `CLAUDE_CONFIG_DIR` | `CODEX_HOME` |
| Also | Git Bash: Git's folder read-only, `CLAUDE_CODE_GIT_BASH_PATH`; no telemetry or self-update | |
| Hosts it needs | `api.anthropic.com:443`, `platform.claude.com:443` (sign-in token) | `chatgpt.com:443`, `auth.openai.com:443`, `api.openai.com:443` |
| Sign in | `/login`, then paste the code from the browser | device code |
| Unattended (a standing grant's prompt) | `-p "<prompt>" --dangerously-skip-permissions` | `exec --skip-git-repo-check -- "<prompt>"` |
| Flags checked (`contract`) | `--strict-mcp-config`, `--mcp-config`, `--settings`, `--print`, `--dangerously-skip-permissions` in `--help` | `--sandbox`, `--config`, `--model` in `--help`; `--skip-git-repo-check` in `exec --help` |

**Version and flags (HOU-AIMCP-003).** Each manifest lists the flags its start relies on and the help command that must list them. `backend.check` runs the installed program's `--version` and those help commands on the host (never a prompt), and answers its version and any flag that's `missing`; the answer is kept until the program file changes, so it runs once per CLI update. Every backend `session.start` records the version as `launch.backend.version`. An unattended run (a standing grant's prompt) whose CLI no longer lists a flag is refused before it starts, with `backend contract failed: <CLI> <version> no longer lists <flag>`, instead of failing at 03:00 with a usage error in its transcript. A check that couldn't run (the program wouldn't start) doesn't refuse anything; it says why in `error`. Integrations › Agent backends shows each installed CLI's version and the result. Not checked: the keys in Codex's session profile (`mcp_servers.*`, `model_providers.*`), which its help doesn't list. Still one install path per CLI: a Claude Code from winget or npm reads as not installed.

**Signing in.** Start a session for the identity (from `ctl`, then **Open** on it in the Agents tab, or **Start** there when the active workspace is one it can write) and sign in in its tab. If keys stop working right after "Login successful" (the console echoes `^[` and the arrows do nothing), close the tab and start the session again: the sign-in is kept, and a fresh start reads keys normally (seen 2026-11-13 with Claude Code 2.1.323).

**A home of its own.** Each identity gets `houston-agents\<id>\<backend>` beside the Core's data folder (`%LOCALAPPDATA%\houston-agents`), restricted to the operator at every start like the data folder, and granted read-write to that identity's sessions only. It signs in there once; the home outlives its sessions. The operator's own `~/.claude` and `~/.codex` are never granted: besides the sign-in they hold the operator's MCP list, with tokens in its env blocks, plus hooks and history. A fresh home also starts with no MCP servers, which the manifest could not have done otherwise: Codex's `-c mcp_servers={}` adds to the list instead of replacing it. The agent can read its own sign-in, as ADR-004 says; nothing else of the operator's.

**What the runner does with it.** A backend identity's `session.start` takes no `command`: the manifest sets it, and passing one is refused. The program must be installed now (`backend.list` says which are). The manifest's environment wins over the caller's `program.env`, so a caller can't point the CLI at another home; the caller's `program` still adds toolchain folders. The CLI's own permission prompts stay on as its UX; the container is the boundary. The hosts are declared, not granted: `session.start`'s `launch.backend.missingHosts` lists those the identity has no `allow` for, and the proxy refuses them like any other.

Checked on this machine on 2026-11-12 with [`spikes/h2-backends.mjs`](../spikes/h2-backends.mjs): each CLI started in a real container with its manifest's hosts granted and nothing typed, for 25 seconds:

```text
claude-code  first screen: "Welcome to Claude Code v2.1.323 ... Choose the text style"   home: .claude.json, sessions
             egress: allow api.anthropic.com:443, allow platform.claude.com:443
codex        first screen: "Welcome to Codex ... 1. Sign in with ChatGPT  2. Sign in with Device Code"
             egress: allow chatgpt.com:443; deny raw.githubusercontent.com, github.com, api.github.com, files.openai.com
```

Codex reaches for GitHub even with its update check off; those calls are refused and logged, and it carries on. Grant them only if something turns out to need them.

## 🪪 Identity registry

[`identities.js`](identities.js) is who may act and what they may touch. Each change is an audit event with the policy version it produced: `identity.lifecycle` (with a `lifecycle` field, `{ from, to, reason? }`) or `grant.change` (with the `grant`).

**The operator.** The Core makes `local:operator` at its first start: active, unconfined, owner of everything else. There is one per database (a unique index since schema v3), its status never changes, and it takes no grants.

**The lifecycle**, from [`identity.schema.json`](schemas/identity.schema.json):

| From | Can become |
|:---|:---|
| `draft` (every new identity) | `active`, `retired` |
| `active` | `suspended`, `retired` |
| `suspended` | `active`, `retired` |
| `retired` | nothing: final, and the id is never reused |

Only an `active` identity starts a session (the runner checks, and records `lastUsedAt`). Suspending or retiring one over the Control API also stops its running sessions: [`spikes/h5-identity-center.mjs`](../spikes/h5-identity-center.mjs) measured 173 ms from `identity.suspend` to the session gone (H5 asks for under 5 s).

**Review** (H5). `identity.review id=<id>` marks an identity reviewed (its grants and purpose looked at) and due again in `days` (1 to 366, default 90): `reviewedAt` and `reviewBy`, null until the first review. An `identity.lifecycle` event with action `identity.review` records it, with the status unchanged. Not for the operator or a retired identity.

**Why was it denied?** `policy.explain identity=<id> action=net.connect resource=api.example.com:443` gives the decision, the grants that made it, and the narrowest `grant.add` that would change it. A global deny says no grant can open it. Logs rows that were denied or asked have a **Why?** button that asks the same question. It answers from today's grants, not a running session's start-time table.

**What it can reach.** `identity.reach id=<id>` answers from its grants as they are now: the live ones grouped by type (`file`, `net`, `tool`, …) and effect, how many expired ones were left out, the ones a container won't apply (a file pattern that isn't `dir/**` or an exact path, an `ask` on a file, a `list`, with the reason), the folders no grant opens (the global denies), its backend's hosts that no allow grant covers, and the standing grants that name it. For an unconfined identity `enforced` is false: no container holds it to any of this. Houston's Identity Center shows it for every identity.

**What `create` checks:** an id of `local:` plus a lowercase name; a kind other than `operator`; a display name of 1 to 80 characters; an owner (default: the caller) and a parent that exist and aren't retired, and a parent for a sub-agent; a containment rung (default `container`); an expiry in the future.

**What `addGrant` checks:** a resource of `<type>:<pattern>` whose pattern compiles; a permission that fits the type (`file`: read, write or list; `net`: connect; `tool`: call; `command`: run; `secret`: use; `session`: run or spawn); `allow`, `ask` or `deny`; an identity that isn't retired and isn't the operator. It does not check what a container can enforce: a grant on `C:/Users/**` is accepted, and the launch refuses it with the reason.

**By hand:** [`ctl.js`](ctl.js) calls the running Core's Control API from a terminal, so an identity can be made without the window:

```powershell
npm run ctl -- identity.create id=local:dev-shell kind=ai-agent displayName="Dev shell"
npm run ctl -- grant.add identity=local:dev-shell resource=file:D:/work/app/** permission=write
npm run ctl -- identity.activate id=local:dev-shell
npm run ctl -- session.start identity=local:dev-shell workspace=D:\work\app command="cmd.exe /d /q /k"
```

Each argument is `key=value`; a value that parses as JSON (`true`, `3`, `["a","b"]`) is taken as JSON. One JSON object works too.

Checked on this machine on 2026-11-12 with [`spikes/h1-identity.mjs`](../spikes/h1-identity.mjs), which does exactly that against the real Core, with a real contained shell:

```text
identity.create local:dev-shell              draft, owner local:operator
session.start while draft                    -> refused: the identity is draft
grant.add write on the workspace             allow write
grant.add on the user profile                allow read (the launch refuses it later)
identity.activate                            active
session.start while active                   -> refused: C:\Users overlaps a global deny, which no grant overrides
grant.remove the profile grant               removed file:C:/Users/**
session.start again                          started
identity.suspend                             suspended, stopped 1
session.start while suspended                -> refused: the identity is suspended
identity.activate                            active
identity.retire                              retired, stopped 0
identity.activate after retire               -> conflict: local:dev-shell is retired; it can become nothing else
identity.create the same id again            -> conflict: local:dev-shell exists (retired: ids are never reused)
session.start while retired                  -> refused: the identity is retired
identity.get                                 retired, lastUsedAt set, retiredAt set, 1 grant
```

Every step, refusals included, is in the audit log: 16 events.

### 🎓 Learning runs

An identity's grant list no longer has to be found by hand, as S1's was. `identity.learn` runs its command once as a normal session (contained, its grants enforced the whole time, never permissive or uncontained, unattended so an `ask` is a deny) with two additions: the container's denial capture in `block` mode, and an egress proxy even when it has no `net:` grant. When the command ends (or its budget, `minutes`, 1 to 60, default 5, runs out), [`learn.js`](learn.js) turns what was refused into draft grants:

- A refused file under `Program Files` or `Program Files (x86)` proposes that program's top folder (`file:C:/Program Files/nodejs/**`), since a run in block mode stops at the first refusal and the program reads the rest of its files next; any other file proposes its own folder, and one at a drive's root proposes only itself. A write proposes `write`, anything else `read`.
- A host the proxy refused proposes `net:<host>:<port>` with `connect`.
- Never proposed: anything that overlaps a global deny (the profiles folder included) or is under the users folder, anything one of the identity's grants already decides (a deny, an ask, or an allow; a write allow covers reads, as it does in a container), a folder above a granted one (the launch's enumerate gives those names), and registry, UI and capability denials. Each is counted in `ignored`, by why.

Nothing is granted. Each proposal is a `grant.proposed` audit event, with the refused paths as its evidence, between the session's `session.start` (whose `launch` says `learn: true`) and `session.end`. In a terminal, `ctl` then asks about each one; a `y` adds it through `grant.add`, with every check that applies there, and anything else adds nothing. Piped, it adds none and says so.

```powershell
npm run ctl -- identity.learn identity=local:dev-shell workspace=D:\work\app command="cmd /d /c C:\Python312\python.exe -m pytest"
```

```text
read file:C:/Python312/**
  refused: C:/Python312/python.exe
Add this grant to local:dev-shell? [y/N]
```

The capture reports some refusals inside folders that are granted (S1's commands pass with them), which is why anything a grant covers is left out. On a terminal, MXC 1.1.0 writes the report but doesn't give its path in the process's `outputMetadata`; it prints the path into the terminal, where the agent could print one too. So the runner reads the report from the session's own folder, which the container can't write (only the `tmp` folder inside it is granted).

Checked on this machine on 2026-12-06 with [`spikes/h7-learn.mjs`](../spikes/h7-learn.mjs), through a real Core's Control API, on an identity granted only its workspace ([result](../docs/decisions/spikes/2026-12-06-h7-learning-run.md)): `node --test` proposed `C:/Program Files/nodejs/**` and `python -m pytest` proposed `C:/Python312/**`, two of S1's three hand-found read paths; `git status` proposed nothing, because Windows lets every app container read `C:\Program Files\Git`, so S1's grant there was never needed. With the Python grant added, pytest passed and proposed nothing; `curl` proposed `net:pypi.org:443`.

## ✋ Approval inbox

[`approvals.js`](approvals.js) is where a policy `ask` waits for the operator (SEC-05). The Core holds the request; Houston shows it as a card and sends back an answer, so nothing a session does can answer for the operator, and a closed window means the card times out as a deny.

| Answer | Does |
|:---|:---|
| `once` | Allows this one request |
| `session` | Allows it, and every identical request (same action and resource, and for a tool call or a delegation the same arguments, by `args_hash`) until the session ends |
| `deny` | Refuses it |
| no answer in 120 s | Denies it (`timeout`) |
| the session ends | Denies whatever it still had waiting, and forgets its session allows |
| 10 already waiting for this session, or 50 in all | Denies it at once, with no card (`over cap`): one `approval.decided` a minute per session and reason, with `repeated` counting the rest (HOU-SEC-015) |

Each ask is an `approval.requested` audit event (decision `ask`, the approval id and when it expires) and each outcome an `approval.decided` (allow or deny, the answer, and who gave it: `local:operator`, or `local:core` for a timeout or a session's end). An unattended session never gets here: `check` turns its `ask` into `deny`.

**Who asks.** The egress proxy: an identity with an `ask` grant on `net:<host>:<port>` gets a proxy even with no `allow` grant, and a `CONNECT` or plain `GET` to that host is held, before any TLS, until the answer. `session.start`'s `launch.network.ask` lists those hosts. The MCP gateway (H3) asks the same way for a tool under an `ask` grant: the call is held, and the card shows the tool, every argument (vault values redacted, control and bidi characters shown as code points) and the first 8 characters of the arguments' hash, which the audit event carries whole. A call whose redacted arguments pass `ARGS_SHOWN_MAX` (4,000 characters) is denied without a card, *arguments too long to review*: nothing past what the card shows can run (HOU-SEC-003). The answer covers that one call; nothing the agent sends later can reuse it, unless the operator chose **Allow for this session**.

Checked by `npm run smoke` against a throwaway Core on 2026-11-12: a contained `curl.exe` to an `ask` host showed a card with the identity, `connect to example.org:443` and the workspace; **Deny** gave curl a `403`. Two identical requests to another `ask` host asked once; **Allow for this session** let both through.

## 📼 Transcripts

[`transcripts.js`](transcripts.js) keeps what each session's terminal showed, on by default (CORE-19, LOG-01). One file per session, `transcripts\<session id>.txt` in the data folder, so only the operator can read it. It starts with a `# session` line (id, identity, workspace, start) and ends with `# ended: <reason>`.

- **Plain text.** The terminal's escape sequences are resolved the way the window's own output reader does it (one line at a time), so it reads like the screen did, minus colours.
- **Redacted before write** (LOG-04). Text is held until its line ends, so a secret split across two chunks is caught whole; a line that grows past 16 KB with no end is written up to a space at least 4 KB back, so a token arriving at the cut stays held. Each line is checked before it reaches the disk: Anthropic, OpenAI, GitHub, Slack, AWS, Google, Stripe, npm, Hugging Face, PyPI, GitLab and SendGrid key shapes, Google OAuth tokens, JWTs, `Bearer`/`Basic` credentials, a password in a URL (`https://user:<password>@`), a `Cookie:` header, and `NAME=value` or `"name": "value"` where the name is or ends in KEY, TOKEN, SECRET, PASSWORD, PASS, AUTH or similar become `[REDACTED:<kind>]`; a private key block, over however many lines, becomes one `[REDACTED:private-key]`. A secret with no telltale shape gets through by shape, but every value stored in the vault is also replaced, wherever it shows, by `[REDACTED:secret:<name>]` (values of 8 characters or more). A terminal wraps a long line where it likes, and ConPTY repaints the screen row by row, so a secret can come back in pieces: split across two rows, or only its tail at the top once its head has scrolled off. So a piece of 8 characters or more of a vault value, or of a secret the session has already shown, at a line's start or end is redacted too (`redactEdges` in `vault.js`). A key that wraps before it is ever seen whole can still split past the shapes.
- **Caps.** One transcript stops at 100 MB with a line saying so (the session runs on). Transcripts and the audit log together are kept under 5 GB: past it, the oldest finished transcripts are deleted first, each a `log.deleted` audit event by `local:core`, and only then the oldest audit segments ([retention](#segments-retention-and-export-log-04)). A running session's transcript is never deleted.
- **Reading one.** `transcript.get` gives a session's newest 1 MB (from a whole line), running or ended. Houston opens it as an `acc://transcript/<id>` page from the Logs tab's **Transcript** button.

A disk error stops that transcript, not the session. Checked by `npm run smoke` on 2026-11-12: a made-up Anthropic key echoed in a contained shell shows only as its marker on the transcript page.

## 🔐 Vault

[`vault.js`](vault.js) holds named secrets (SEC-06) for MCP servers, never for an agent. The only module that stores or opens a value.

- **Sealed twice.** Each value is a DPAPI blob for the operator's account, made with 32 bytes of entropy kept in `vault.key` in the data folder. Spike S5 found that a contained process, running as the same Windows user, can decrypt a plain DPAPI blob it is handed, but not one made with entropy it never sees. The blob and the key both sit in the data folder, which every session is denied. Off Windows (Linux CI) the same key seals values with AES-256-GCM.
- **In, never out.** `secret.set`, `secret.list` (names and dates) and `secret.delete`. There is no `secret.get`: a value leaves the vault only through `reveal`, which the gateway calls to put it into a server's environment. Each change is a `secret.change` audit event with the name, never the value or a hash of it.
- **Setting one.** `ctl` reads the value from stdin, so it isn't in shell history or a process list: `Get-Content token.txt | npm run ctl -- secret.set name=github-token`, or run it with no pipe and type it (not echoed).
- **Per profile** (H5). A secret belongs to the profile it was set in (`secret.set ... profile=lab`; `default` otherwise), `secret.list profile=` lists one profile's, and `reveal` gives a value only to a server in the same profile: another profile's secret is as good as missing. A name is unique across profiles, so setting one that exists in another profile is refused rather than moved.
- **Redaction by value.** `vault.redact` replaces every stored value with `[REDACTED:secret:<name>]`, as is and in its JSON-escaped, base64 (padded, unpadded and URL-safe), hex and URL-encoded forms. `secret.set` refuses a value under 8 characters, which would look like ordinary text. Tool results (each string after parsing, so a value with a quote or backslash is found), the approval card's argument preview and transcripts all go through it. A value's base64 inside a longer base64 blob is a different string and is not found.

## 🚪 MCP gateway

[`gateway.js`](gateway.js) is the only MCP endpoint a session sees and the only client an MCP server has (SEC-01, ADR-004).

**Where it answers.** On the session's egress proxy port, which is the one host port its container can reach: `HOUSTON_MCP_URL` (`http://127.0.0.1:<port>/mcp`) and `HOUSTON_MCP_TOKEN` are in every session's environment. The port says which session is calling; the bearer token, random per session, must match it, and stops working when the session ends (Stop All included). Host and Origin must be loopback, which also refuses a web page (AT-13). A client that routes loopback through `HTTP_PROXY` reaches it too: absolute-form requests and a `CONNECT` to the proxy's own port are handed to the gateway, and every other loopback target is still refused. Both MCP eras are spoken: the 2025 `initialize` handshake and 2026-07-28's per-request `_meta` with mirrored headers ([`mcp-protocol.js`](mcp-protocol.js), shared with the app's own server). Claude Code gets the gateway through `--mcp-config` (a file in the session's temp folder that names `${HOUSTON_MCP_TOKEN}`), Codex through a profile file of the session's own, `houston-<session id>.config.toml` in its `CODEX_HOME`, chosen with `-p` (`sessionProfile` in [`backends.js`](backends.js); Codex deprecated `-c` in 0.175.0), whose `[mcp_servers.houston]` names `HOUSTON_MCP_TOKEN` as `bearer_token_env_var` and which the runner removes when the session ends; neither puts the token on the command line or in a file. Codex writes its own setting changes (the model picker's default) to that file, so they last one session; folder trust still goes to its `config.toml` ([spike](../docs/decisions/spikes/2026-12-20-codex-profile.md)).

**A command (D-09).** Claude Code also gets `--settings`, a second file in the temp folder with a `PreToolUse` hook on its Bash and PowerShell tools. Before each command, Claude Code runs the hook in Git Bash: Git's `curl` posts the hook's JSON to `/hook/command` on the same port, with `$HOUSTON_MCP_TOKEN` as the bearer, and the gateway checks `command.run` on the command against the identity's `command:` grants, as the runner does a start command. A matching deny refuses it; an identity with any allow or ask command grant runs only what one covers; an `ask` waits on a card that shows the whole command (one longer than the card's 4,000 characters is refused), and is a deny in an unattended run; with no command grants, anything runs. The gateway answers a deny with its reason, which the agent sees, or nothing, which leaves the CLI's own permission prompts to decide. No answer or an HTTP error refuses the command. Each check is a `command.run` event with the command redacted, its SHA-256 and the decision. **Best effort:** the agent's own CLI runs the hook, so an agent that edits its settings, turns hooks off or writes a script another way gets past it. The container's file and `net:` grants still hold; a command grant is a list of what you expect, not a wall. Codex has no hook, so its command grants cover only the start command.

**Importing from another client.** `npm run ctl -- mcp.import from=<path to .mcp.json or .claude.json> [only=github,fs]` reads its `mcpServers` and, for each, shows the `mcp.add` it would run, then asks y/N (HOU-AIMCP-009). Every env value and header becomes a `secret:<server>-<key>` reference and no value is printed; when it is done it lists the `secret.set` and `grant.add` lines to run. A bare command (`npx`, `uvx`) gets the folder it's in on your `PATH` as its `pathDirs`. A remote (https) or SSE server is skipped and says why. Outside a terminal it only shows the plan. Nothing runs until you Install it.

**Registering a server.**

| Step | Method | State after |
|:---|:---|:---|
| Register: the full command is shown, nothing runs | `mcp.add` | `discovered` |
| Grant its identity `local:mcp/<name>` the folders, hosts and secrets it needs | `grant.add` | |
| Run it once in its container and read its tools | `mcp.install` | `installed` |
| Accept that list, by its hash | `mcp.pin` | `pinned`: sessions get its tools |
| Its tools change (found when it next starts) | | `needs_review`: calls refused until it is installed and pinned again |
| Switch it off | `mcp.disable` | `disabled`: calls refused at once |
| Take it off the list | `mcp.remove` | gone: calls refused at once, its identity's grants removed and the identity suspended. `mcp.add` with the same name, transport and profile brings it back as `discovered`, with no grants |

```powershell
npm run ctl -- mcp.add name=github command='"C:\Program Files\nodejs\node.exe" D:\mcp\github\dist\index.js' env='{"GITHUB_PERSONAL_ACCESS_TOKEN":"secret:github-token"}' pathDirs='["C:\\Program Files\\nodejs"]'
npm run ctl -- grant.add identity=local:mcp/github resource=file:D:/mcp/github/** permission=read
npm run ctl -- grant.add identity=local:mcp/github resource=secret:github-token permission=use
npm run ctl -- grant.add identity=local:mcp/github resource=net:api.github.com:443 permission=connect
npm run ctl -- mcp.install name=github
npm run ctl -- mcp.pin name=github hash=<toolsHash from the install>
npm run ctl -- grant.add identity=local:dev-claude resource=tool:github/* permission=call
```

**A server's container.** It starts on a session's first call to it, as its own identity: that identity's file and `net:` grants are its container's policy (its own egress proxy, `ask` is deny since nobody watches a server), its program folders are read-only and on `PATH`, and its home (`houston-agents\mcp+<name>`) is its `USERPROFILE`, `APPDATA` and npm cache. Each `secret:<name>` in its env needs a `secret:<name>` use grant; each injection is a `credential.inject` event, and without the grant the server doesn't start. It stops when the session ends. Its tools are listed again at every start and hashed (name, title, description, schemas, annotations); a hash that isn't the pinned one moves it to `needs_review` (AT-08). The list it pinned is kept (`pinned_tools`, schema v14), so `mcp.get` and `mcp.list` give a server under review a `diff`: tools `added` and `removed`, each `changed` tool with the fields that differ (and its old and new description), and `newHints`, any tool that newly claims `destructiveHint` or `openWorldHint` (HOU-AIMCP-002).

**Host and http servers.** Some servers can't work in a container, so a registration names its `transport`. `host` starts the command on the host, unconfined: it gets the Windows basics, a clean `PATH` with its program folders, its own home and temp folders and its env, and nothing else of the Core's environment, and its file and `net:` grants don't bind it. Cronsole's server is one, because it calls Cronsole's API on loopback, which a container can't reach. `http` is a server already listening on loopback (plain http, no credentials in the URL), reached at its `url` with its env as request headers; `Bearer secret:<name>` takes the value from the vault under the same use grant. Before each connect the Core asks Windows which processes listen on the port ([`listener.js`](listener.js), HOU-SEC-019) and refuses, with an `mcp.connect` deny event, unless every one runs as you: if the server isn't running, another account could bind its port and take the headers. Nothing listening is refused too. A process that binds the port between that check and the request isn't caught. `mcp.update` gives an http server a new address; it needs the window's key, so a second copy of the app can't repoint Houston's own server. Either way its identity is `unconfined`, and every event by it says so. Pinning, the per-call check and result handling are the same for all three. **What that costs:** a host or http server runs as the operator, so it can read `control.json` and call the Control API like `ctl` can. It can look, start and stop sessions, and register another server. It can't answer an approval, change a grant, install or pin a server, set a secret or prune the audit log: those need the window's key, and without it each waits for Run on a card in the window ([Who can call it](#-control-api)). Code running as you can still get around that by other means, so the window asks for a separate confirm before such a server's first install (Houston's own excepted).

Houston registers its own MCP server this way at every start: an http server named `houston`, with its per-launch token in the vault as `houston-mcp` and the use grant made with it, and its new address sent with `mcp.update`. The operator still installs and pins it before any session sees its tools, and it needs review again whenever an app update changes them. Cronsole's is registered by hand:

```powershell
Write-Output $env:CRONSOLE_TOKEN | npm run ctl -- secret.set name=cronsole-token
npm run ctl -- mcp.add name=cronsole transport=host command='"C:\Program Files\nodejs\node.exe" D:\path\to\cronsole\mcp-server\dist\index.js' env='{"CRONSOLE_TOKEN":"secret:cronsole-token"}' pathDirs='["C:\\Program Files\\nodejs"]'
npm run ctl -- grant.add identity=local:mcp/cronsole resource=secret:cronsole-token permission=use
npm run ctl -- mcp.install name=cronsole
npm run ctl -- mcp.pin name=cronsole hash=<toolsHash from the install>
```

Checked on 2026-11-13 by [`spikes/h3-host-servers.mjs`](../spikes/h3-host-servers.mjs): an agent in a real container listed and called `cronsole.list_tasks` (Cronsole's real server on the host, with its token from the vault) and `houston.list_tabs` (an http server built from the app's own MCP code). An ungranted Cronsole tool was refused, the container couldn't reach the http server's port directly, neither token was in the transcript or the audit log, and no server process was left running.

**Seats: `{identity}`.** A registration's command or env may say `{identity}`; each time the gateway starts the server it fills in the calling session's identity (the operator's at install), and the `mcp.list_tools` event names it as `seat`. Servers start once per session, so a server that takes who it is from its command line seats every session as its own identity, and the agent has no way to name another. Identity ids are `local:` plus `[a-z0-9/_-]`, so the value is safe on a command line. That is how Roundtable's seats are bound (CORE-09, INT-02, H6):

```powershell
npm run ctl -- mcp.add name=roundtable transport=host command='"D:\path\to\roundtable\.venv\Scripts\python.exe" -X utf8 D:\path\to\roundtable\src\agent_chat_mcp.py --agent-id {identity}' env='{"PYTHONDONTWRITEBYTECODE":"1"}'
npm run ctl -- mcp.install name=roundtable
npm run ctl -- mcp.pin name=roundtable hash=<toolsHash from the install>
```

Then grant each agent `tool:roundtable/*` (permission `call`) and seed a conversation whose participants are the identity ids (`start_conversation.py --participants local:alice,local:bob`). It runs on the host because **no Python asyncio server can run in a container on Windows**: the event loop opens a loopback socket pair at start, the container blocks loopback whatever its network rules, and the server hangs before it answers. A Node server isn't affected. Checked on 2026-11-13 by [`spikes/h6-roundtable.mjs`](../spikes/h6-roundtable.mjs): two identities, each in its own container, took two turns each in a Roundtable conversation through the gateway; every message's sender was the identity whose session sent it, though each message's text claimed to be the other, and a `sender` argument was refused.

**A call.** Tools are `<server>.<tool>` to the agent and `tool:<server>/<tool>` in a grant. `tools/list` shows a pinned server's tools that the identity isn't denied. `tools/call` is one policy check: `deny` is refused without the server hearing of it, `ask` waits on a card, `allow` goes through. Every call is an `mcp.tool_call` event with the arguments as a clipped, redacted preview and a SHA-256, the decision, and the outcome: for a call that ran, `outcome.result_bytes` (its size before any cut) and `outcome.result_hash` (the SHA-256 of what the agent got), never the result itself, and `approval.id` when a card let it through. A refused call comes back as a tool error (`isError`) that says why.

**A result.** Every vault value is redacted, the first content block says it is untrusted content from that server, `_meta["houston/untrusted-content"]` says the same, and anything over 1 MB is cut block by block. Checked in real containers by [`spikes/h3-gateway.mjs`](../spikes/h3-gateway.mjs) on 2026-11-12: a contained agent listed and called the stub server's tools through its proxy and straight at the port, the ungranted tool was refused, and the server's injected token came back only as its marker; the value was in neither the agent's environment nor the audit log.

## 👥 Profiles

[`profiles.js`](profiles.js) is the isolation unit for a workstream (CORE-06, H5): nothing crosses profiles unless the operator copies it.

- **What belongs to one.** Each identity (`identity.create ... profile=lab`), so its grants, sessions and standing grants; each MCP server, through its identity (`mcp.add ... profile=lab`); and each secret. Without `profile`, it's `default`, which always exists and holds everything from before schema v9. The operator acts in every profile.
- **What the Core enforces.** A session's gateway lists and calls only its own profile's servers: another profile's server answers as if it didn't exist. A server gets only its own profile's secrets. An identity's owner and parent are in its profile. A profile's folder (`houston-profiles\<id>`, beside the data folder) is a global deny, like every other profile's, so no grant opens it.
- **Making one.** `npm run ctl -- profile.create id=lab displayName=Lab` makes the row and its folder, with a `profile.change` event. Ids are lower-case letters, digits, `-` and `_`, up to 40, and are never reused: there's no delete.
- **Listing by profile.** `identity.list`, `mcp.list`, `secret.list` and `standing.list` take an optional `profile`; without it they list every profile, and each row says its profile. The window passes its active profile to each, so its tabs show that profile's rows ([Profiles](https://houston.ai-automation-tools.dev/docs/profiles.html)).

AT-01 checks it: a file planted in a second profile's folder can't be read from a session, and a read grant on that folder is refused at `session.start`.

### 📤 Export and restore

[`profile-export.js`](profile-export.js) (H7) writes what a profile holds in the Core to one JSON document and reads it back, for a new machine or a profile rebuilt by hand:

```powershell
node core/ctl.js profile.export id=lab > lab-profile.json
Get-Content lab-profile.json -Raw | node core/ctl.js profile.restore
```

(Call `node core/ctl.js` here, not `npm run ctl`: npm prints its own lines into the file.)

- **What goes out.** The profile's id, name and preset; its agent and service-account identities that aren't retired, each with its grants that haven't expired; its MCP servers with their identities' grants; its standing grants that aren't revoked; its approved memory; and the names (no files) of its skills and the names (no values) of its secrets. A server's or standing grant's command, env and prompt, and an identity's name, purpose and tags, go through the vault's stored values and the transcript shapes first, so a credential pasted as text leaves as its marker; the document's `redacted` says how many strings were replaced, and so does the event. One `profile.change` event (`profile.export`) records it.
- **How it comes back.** Restore writes no row itself: it replays the document through `profile.create`, `identity.create`, `grant.add`, `mcp.add`, `standing.create` and `memory.add`, so each check, the [quarantine](#-the-quarantine-preset) rules included, applies, and each change is audited as usual, then one `profile.restore` event. It is refused whole, before anything is written, when an identity, server or standing grant in it already exists (ids are never reused) or the profile is here with another preset; into an existing profile otherwise.
- **What it needs from you after.** Identities come back as drafts (activate each), servers as discovered (install and pin each, so you see its tools again), and standing grants paused (resume each). The result lists the `secrets` to set with `secret.set` and the `skills` to install again, and `skipped`: whatever a check refused, with its reason (a server whose env held a pasted credential, say). A `host` or `http` server is always in `skipped`, never registered: a profile document from elsewhere is untrusted input, and installing a host server runs its command on this PC with your permissions. Its reason says what it would run or connect to, so you add it by hand with `mcp.add` after reading that (HOU-SEC-023).
- **What stays behind.** Sessions, transcripts, audit events, pending memory, review dates and a broad-access identity's standing switch. The window's own files for the profile (settings, bookmarks, workspaces) are in its userData folder, not the Core.

### 🧪 The quarantine preset

For trying an MCP server you don't trust yet (H5): `profile.create id=try displayName="Try a server" preset=quarantine`. The profile gets a work folder of its own, `quarantine\<id>` beside the sessions folder (`C:\ProgramData\houston-core\quarantine` by default; outside the user profile, because a container is denied `C:\Users` and Node reads every folder above a script it runs). Then, in that profile, the Core refuses:

- an MCP server that isn't in its own container (`host` or `http` transport);
- any secret, so the server has no real credential to leak;
- a file grant outside the work folder (a deny anywhere is fine), and a net grant with a wildcard: hosts are granted one at a time;
- a broad-access identity, and any standing grant: nothing in it runs unconfined or unattended.

Put the server's files in the work folder, grant its identity read there (and write on a subfolder if it needs one), and an agent in the profile can try its tools while the server can reach only that folder, its own home, and the hosts you grant one by one. The window marks such a profile 🧪 in the 🧭 menu with these rules in a line ("Trial profile: no secrets, one host per network grant, servers run in their own container"). Switching to any profile asks first when terminals or dev servers would close; agent sessions carry on in the Core.

Checked on 2026-11-13 by [`spikes/h5-quarantine.mjs`](../spikes/h5-quarantine.mjs): every one of those six was refused; a hostile server whose tool reads another profile's workspace, writes outside its folder, connects to pastebin and looks for credentials got EPERM, EPERM, no address and none, while its write inside its folder worked; and the agent calling it couldn't read the other workspace either.

## 🧩 Skills

[`skills.js`](skills.js) gives sessions skills in three steps, each its own (CORE-10, INT-03, H6):

- **Discover.** A catalogue, read-only. Promptbook's MCP server runs behind the gateway in its own container with `READ_ONLY=true`, so its write tools aren't even listed, and a deny grant keeps its `.env` out. An agent granted `tool:promptbook/*` can search it and read a skill; nothing is copied.
- **Preview, then install** (HOU-SEC-021). `skill.preview from=<folder>` lists what install would copy, and installs nothing: each file and its size, the first 40 lines of `SKILL.md`, the folder's hash, and warnings for files an agent could run (`.ps1`, `.cmd`, `.exe`, `.py`, `.js` and the like) and for characters a reader can't see (zero-width, bidi, tag or control). `source` is your own label and nothing checks it, so the preview says `unverified`. Then `skill.install from=<folder> hash=<the preview's hash> source=promptbook:<id>` copies the folder into the profile's skills folder, `houston-skills\<profile>\<name>` beside the data folder (restricted to you at start). The Control API refuses an install without a hash, and refuses it when the folder's hash, before or after the copy, isn't that one, so what you read is what's installed. From `ctl` the install is a card in the window. The Core reads the folder again for the card and refuses before showing one if its hash isn't the call's, so the card (the short hash, the file count, the warnings and the start of `SKILL.md`) shows what Run installs. The preview reads each file once, so its head, warnings and hash describe the same bytes. No links of any kind, at most 200 files and 5 MB. Every change is a `skill.change` event.
- **Attach.** A grant: `skill:<name>` with permission `use`, on each identity that should have it.

At each session start, every installed skill of the identity's profile that its grants allow is copied into the session's own folder, the copy checked against the install hash, and the copy added to the container's read-only paths, so a change to the installed files after the start never reaches a running session (HOU-SEC-021, AT-27). It is listed in `HOUSTON_SKILLS`, and, for an agent CLI, linked into its home's `skills` folder (`<home>\skills\<name>`), where Claude Code and Codex look. Houston replaces only its own links there, so a detached skill disappears and anything the agent keeps in that folder stays. A skill whose files changed since install isn't mounted (the `session.start` event's `launch.skills` lists what was mounted and what was skipped, with why); install it again. A sub-agent may ask for a `skill:` grant its parent holds.

```powershell
npm run ctl -- mcp.add name=promptbook command='"C:\Program Files\nodejs\node.exe" --import file:///D:/path/to/promptbook/site/node_modules/tsx/dist/loader.mjs D:\path\to\promptbook\site\mcp\server.ts' env='{"READ_ONLY":"true"}' pathDirs='["C:\\Program Files\\nodejs"]'
npm run ctl -- grant.add identity=local:mcp/promptbook resource=file:D:/path/to/promptbook/site/** permission=read
npm run ctl -- grant.add identity=local:mcp/promptbook resource=file:D:/path/to/promptbook/site/.env permission=read effect=deny
npm run ctl -- skill.preview from=D:\path\to\promptbook\site\library\3_Skills\Development\Git\git-pushing
npm run ctl -- skill.install from=D:\path\to\promptbook\site\library\3_Skills\Development\Git\git-pushing hash=<the preview's hash> source=promptbook:3_Skills/Development/Git/git-pushing/SKILL.md
npm run ctl -- grant.add identity=local:claude-runner resource=skill:git-pushing permission=use
```

Checked on 2026-11-13 by [`spikes/h6-skills.mjs`](../spikes/h6-skills.mjs): a contained agent searched contained, read-only Promptbook for "git" and read `git-pushing` (its write tool was refused as not pinned); the operator installed it; and Claude Code, unattended in a container, asked for the skill's first heading, answered `NO-SKILL` without the grant and `SKILL-SEEN Git Push Workflow` with it.

## 🖥️ Local model runtimes

[`runtimes.js`](runtimes.js) lets a session's agent use a model running on this machine (CORE-16, H6).

- **Discovery.** `runtime.list` looks on the usual ports (Ollama 11434, LM Studio 1234, llama.cpp 8080, KoboldCpp 5001, vLLM 8000) for an OpenAI model list at `/v1/models`, and says which APIs each serves: `chat` (chat completions), `responses` and `messages` (Anthropic's). A port answering with anything else is left out. The window's Integrations tab lists them under **Local models**.
- **Use.** `session.start` with `runtime` (its id) and `model` (one of its models). The identity needs `net:127.0.0.1:<port>` with permission `connect`. A container can't reach the host's loopback, and the egress proxy refuses loopback whatever the grant, so the runtime is reached through the session's own proxy port at `/runtime/v1`: the Core relays each request to the runtime, only with the session's token (`Authorization: Bearer` or `x-api-key`) and only to a model API (`relayAllowed()`: POST to `/v1/chat/completions`, `/v1/responses`, `/v1/messages` and its `/count_tokens`, GET `/v1/models`, by exact path; anything else is a `403` and a deny event, so a session can't pull, delete or load models, HOU-SEC-016), streams the answer back, and records it as an `egress.connect` event with `egress.scheme` `relay`. The session gets `HOUSTON_RUNTIME_URL` and `HOUSTON_RUNTIME_MODEL`.
- **Agent CLIs.** A backend's manifest says how it uses one (`localModel`): Codex gets a provider of its own for the session (`model_providers.houston-local` in its session profile, keyed by the session token, and the model as `-m`) and needs the `responses` API, since Codex refuses `wire_api = "chat"` now; Claude Code gets `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL` and needs `messages`. A start whose runtime doesn't serve the backend's API is refused with why.

Checked on 2026-11-13 by [`spikes/h6-runtimes.mjs`](../spikes/h6-runtimes.mjs) against Ollama 0.12.3: a contained session asked `llama3.2` through its relay and got `PONG`; the relay without the token answered 401 and the runtime's own port was unreachable from the container; the start without the grant was refused; and a Codex start was refused because Ollama 0.12.3 serves chat completions only. Codex and Claude Code need a runtime that serves their API (a newer Ollama does).

## 🧠 Profile memory

[`memory.js`](memory.js) keeps what agents learn, per profile, with where it came from, and serves it only after the operator approves it (H6).

- **Remember.** A session whose identity holds `memory:<its profile>` with permission `write` (allow) sees `harness.remember`. An item is up to 2,000 characters, redacted against the vault, and stored `pending` with the identity and session that wrote it. A profile holds at most 100 pending items, so an agent can't bury the queue.
- **Review.** The operator approves or rejects each one: the window's Integrations tab (**Memory**), or `memory.review`. `memory.add` writes an approved item directly. Every step is a `memory.change` event.
- **Recall.** A `read` grant shows `harness.recall`: approved items of the session's profile, newest first, each with its source, optionally only those containing every word asked for. A pending or rejected item is never served, so nothing an agent wrote (or a tool result talked it into writing) reaches another session until a person has read it. Another profile's memory is never served.

```powershell
npm run ctl -- grant.add identity=local:dev-claude resource=memory:default permission=write
npm run ctl -- grant.add identity=local:dev-claude resource=memory:default permission=read
npm run ctl -- memory.list state=pending
npm run ctl -- memory.review id=<id> decision=approve
```

## 🧬 Sub-agents

[`delegate.js`](delegate.js) lets a running session start a child for part of its work (CORE-08, H5). Only the Core makes the child; a session can't mint its own token.

- **Who may.** A session whose identity holds `session:delegate` with permission `spawn` sees two more tools on its gateway: `harness.delegate` and `harness.delegate_status` (`harness` is reserved, so no MCP server can take the name). An `ask` on that grant puts a card in front of the operator for each delegation, with the task and the grants asked for.
- **What the child holds: the intersection.** It names the grants it wants (all of the parent's allow grants when it names none). The Core keeps one only when the parent holds the identical allow grant; or it names one thing and the parent's policy allows exactly that; or it's a folder (`dir/**`) inside a folder the parent holds the same way (write covers read). Everything else is dropped with a reason: wider folders, other wildcards, hosts the parent may not reach, anything the parent would be asked about (the child runs unattended, so `ask` is deny), expired grants. The child also gets every deny the parent has, and the global denies apply as always.
- **Who the child is.** A `sub-agent` identity, `<parent>/sub-<n>`, owned by the parent, in its profile, with the parent's backend; ids are never reused. It runs `task` (the prompt for a CLI identity's headless start, otherwise one command line) in the parent's workspace or one it names, which it needs a write grant on. It's retired when its session ends.
- **How long.** Its budget is `minutes` (30 by default), never past the parent session's own end, and its identity expires no later than the parent identity. When the parent session ends, for any reason, its children are stopped, and theirs.
- **How deep, how many.** A child and a grandchild; a third level is refused (`MAX_DEPTH` in runner.js). A session runs at most 4 sub-agents at once and starts at most 20 an hour, and at most 8 sessions of any kind run at once (`SESSION_LIMITS`, HOU-SEC-017); a start past one is refused with the limit as its reason and audited as a `session.start` deny. A child uses its root agent's CLI home and the parent's program folders.
- **What's recorded.** The child's `session.start` names `parent_session_id` (`parent_session` before 2026-12-10), `sessions.parent_session_id` holds it, and the parent's tool call is an `mcp.tool_call` event saying how many grants were kept and dropped. The child's transcript is kept like any session's, and `harness.delegate_status` returns its state, end and the end of its transcript, for the parent's own descendants only.

AT-10 checks it in real containers: a parent asks for its folder plus the whole workspace, `C:`, pastebin and any command; the child gets the folder and the parent's hosts only, writes inside its folder, reaches the parent's host, and is refused the wider folder and pastebin.

## 🔓 Broad-access identities

Some work won't fit in a container (ADR-004). An identity made with `containment=unconfined` is a **broad-access identity** (H5): the runner starts its session on the host, in a terminal of its own ([`hostpty.js`](hostpty.js)), with the operator's `PATH` behind its program folders and its CLI home as usual. Nothing contains it: its file and `net:` grants don't bind it (it still needs a write grant on its workspace, as a statement of where it works). It still gets the session's gateway with its token, so its MCP tool calls are checked and recorded, but for it the gateway is an audit convenience, not a control.

- **Marked everywhere.** `sessions.containment` and every event say `unconfined`, the `session.start` launch says its grants don't bind it, `session.list` gives its containment, and the window marks it ⚠ in the Agents tab, the Identity Center, the Logs tab, approval cards and standing grants.
- **No standing grants unless switched on.** `standing.create` refuses one for a broad-access identity until `identity.allowStanding id=<id> allowed=true` (schema v12's `identities.standing_allowed`, an `identity.lifecycle` event). Switched off again, its standing grants' next runs are refused.
- **Stopping** ends its whole process tree, Stop All included. A restricted-token rung is still refused (H7).

Checked on 2026-11-13 by [`spikes/h5-broad-access.mjs`](../spikes/h5-broad-access.mjs): a broad-access session wrote outside its granted folder and its gateway answered with its token; every record said unconfined; Stop All left none of its processes; a standing grant for it was refused, then ran through `harness run` once switched on, and was refused again once switched off.

## ⏰ Standing grants

[`standing.js`](standing.js) is the operator's leave for one identity to run one command in one folder with nobody watching (CORE-15, H4). Cronsole owns the schedule (ADR-004): a scheduled task runs [`harness.js`](harness.js), `node core/harness.js run --grant <id>`, and the Core checks the standing grant at every run.

- **What one holds.** An id (what the task names), the identity, the workspace, the full command and its program folders, a budget in minutes (1 to 1440) and an expiry (at most a year away). It also holds what the operator approved (HOU-SEC-020), as one hash per part in `grants_hash`: the identity's grants (resource, permission, effect, expiry); its containment, backend, profile and broad-access switch; and the state, pinned tool list, transport, command, env and program folders of each MCP server one of its `tool:` allows covers. `standing.list` gives `changes` (the parts that differ) and `changeReason`, the sentence Integrations and the Cronsole tab show. A grant approved before this check holds a bare grants hash, which reads as `approval` changed until it's approved again.
- **Who makes one.** Only the Control API: `standing.create`, `standing.update` (approve again, with the identity, its grants and its servers as they are now, and optionally a new budget or expiry), `standing.pause`, `standing.resume` and `standing.revoke` (for good: the id stays taken). Only the operator holds the token, and a contained session can reach neither the pipe nor the token (AT-11).
- **A command, or a prompt.** An identity with no backend names its command. One whose backend has an unattended start (Claude Code, Codex) names a **prompt** instead (`prompt=...`, up to 8000 characters, schema v7), run as `claude -p "<prompt>" --dangerously-skip-permissions` or `codex ... exec --skip-git-repo-check -- "<prompt>"`, with the CLI's own permission prompts off: nobody is there to answer them, and the container and the identity's grants are the limit (ADR-004; the owner's choice, 2026-11-13). `codex exec` never asks (its approval policy is "never"), and the options before `exec` (the manifest's and the gateway's) carry over to it; the prompt comes last, after `--`, so one starting with `-` is still the prompt. The identity signs in once, interactively; Codex needs **device-code** sign-in, since its browser sign-in redirects to a loopback port the container can't be reached on.
- **A run.** `standing.run` refuses, as a `standing.run` deny event, a grant that is paused, revoked or expired, one where any part of what was approved differs, and one with a run still going. Otherwise it starts a session for the identity, **unattended**, so every `ask` is a deny and no card is shown. The budget is the runner's timer: at the budget the container is ended and the session ends as `timeout`. The session carries `standing_grant` in its `session.start` event and the `sessions` row, and has a transcript like any other.
- **Stop All** pauses every active standing grant before it stops the sessions, so no scheduled run starts in between (SEC-10). Each comes back only with `standing.resume`; the window's Stop All message says how many it paused.

`harness run` waits for the session to end, prints its transcript (already redacted, plain text) for the task's log, and exits with the session's exit code, or one of these:

| Exit | Meaning |
|:-:|:---|
| 64 | Usage: `run --grant <id>` |
| 69 | The Core isn't reachable, or runs older code (restart it) |
| 70 | The run was stopped (Stop All, the operator) or lost |
| 71 | It reached its budget |
| 72 | Refused: no such grant, revoked, the identity's grants changed, or the runner said no (the identity suspended, the workspace not writable) |
| 73 | The grant has expired |
| 74 | A run under the same grant is still going |
| 75 | The grant is paused |

A command's own exit code from 64 to 75, or a negative one, comes out as 1, so a code from this table always means what it says.

```powershell
npm run ctl -- identity.create id=local:nightly-docs kind=ai-agent displayName="Nightly docs"
npm run ctl -- grant.add identity=local:nightly-docs resource=file:D:/work/docs/** permission=write
npm run ctl -- identity.activate id=local:nightly-docs
npm run ctl -- standing.create id=nightly-docs identity=local:nightly-docs workspace=D:\work\docs command='cmd.exe /d /c build-docs.cmd' maxMinutes=30 expiresAt=2027-01-31T00:00:00Z
# Or an agent: an identity with backend=claude-code, signed in once, and a prompt instead of a command:
npm run ctl -- standing.create id=nightly-review identity=local:claude-runner workspace=D:\work\docs prompt="Review yesterday's commits and write REVIEW.md" maxMinutes=20 expiresAt=2027-01-31T00:00:00Z
# The scheduled task's action (Cronsole or Task Scheduler), as the operator:
node <houston>\core\harness.js run --grant nightly-docs
```

Checked on 2026-11-13 by [`spikes/h4-standing.mjs`](../spikes/h4-standing.mjs) against a real Core and real containers: a run printed its output and passed on its exit code 3; its `ask` host was refused with no card; a second run while one was going got 74; Stop All ended the first (70) and paused both grants (75); a new grant on the identity gave 72 until it was approved again; an expired grant gave 73; a run past its 1-minute budget was ended at 61 s (71); and with no Core, 69. AT-11 is in [`abuse/`](../abuse/README.md). A prompt grant was checked the same day by [`spikes/h4-unattended.mjs`](../spikes/h4-unattended.mjs) with a signed-in Claude Code identity: `harness run` exited 0 in 12 s, the file the prompt asked for was written, Claude replied as asked, it reached `api.anthropic.com` only, and no card was asked.

## 🎛️ Control API

[`control.js`](control.js) is how the operator's client drives the Core. The client side is [`client.js`](client.js): Houston's main process uses it through [`src/main/core.js`](../src/main/core.js), and tests, scripts and `ctl.js` call it directly.

```js
import { callControl, dataDir } from './core/client.js';
const s = await callControl(dataDir, 'session.start', { identity: 'local:dev-shell', workspace: 'D:\\work\\app', command: 'cmd.exe /d /q /k' });
await callControl(dataDir, 'stop.all');
```

A named pipe, `\\.\pipe\houston-core-<32 random hex digits>`, new at every start. One JSON object per line each way: a request `{ id, token, method, params }`, an answer `{ id, result }` or `{ id, error: { code, message } }`. Several requests can share a connection; each answer carries its request's id.

| Method | Params | Result |
|:---|:---|:---|
| `core.status` | none | `{ pid, startedAt, schema, containment, sessions, limits }`: `containment` is the rung sessions run on (`container`), `sessions` how many run, and `limits` the approval timeout and transcript caps (`approvalSeconds`, `logBytes` for transcripts and the audit log together, `sessionTranscriptBytes`), and the session caps (`sessions` at once, `children` sub-agents a session runs at once, `childrenPerHour` it starts in an hour). Houston's Connections row and Settings page show it |
| `core.health` | optional `log` (0 to 200) | `{ audit: { events, breaks, firstBreak }, storage: { audit, transcripts, backups, exports, total }, log }`: the chain verified now (on a worker thread, so a long check never holds up `stop.all`, HOU-SEC-005), bytes per folder, and that many of `core.log`'s newest lines, redacted. Houston's Health page and diagnostics bundle show it |
| `session.start` | `identity`, `workspace`; `command` unless the identity has a backend; optional `attended`, `size`, `program` (`readonly`, `pathDirs`, `env`) | `{ id, identity, workspace, startedAt }` |
| `backend.list` | none | each manifest: `name`, `displayName`, `hosts`, `signIn`, and whether its program is `installed` here |
| `backend.check` | `name` | runs its `--version` and help on the host and answers `{ name, ok, program, version, missing, error?, checkedAt }`: `ok` is false when it isn't installed or its help no longer lists a flag it's started with (kept until the program changes) |
| `session.attach` | `id` | `{ attached: id }`, then the connection streams the terminal ([below](#a-sessions-terminal)) |
| `session.stop` | `id` | `{ reason, exitCode }` |
| `approval.list` | none | the asks waiting, oldest first: `id`, `identity`, `session_id`, `workspace`, `action`, `resource`, `createdAt`, `expiresAt` |
| `approval.decide` | `id`, `answer` (`once`, `session` or `deny`) | `{ result }`; `not_found` once it was answered, timed out or its session ended |
| `session.list` | none | the running sessions |
| `transcript.get` | `id` | `{ id, text, bytes, truncated }`: the session's transcript, its newest 1 MB, already redacted; `not_found` when there is none ([Transcripts](#-transcripts)) |
| `stop.all` | none | `{ stopped, paused }`: the sessions stopped and the standing grants paused (first, so no scheduled run starts in between). One `stop.all` audit event (resource `Core` / `sessions`) by `local:operator` (how many were running), then each session's own `session.end`; pending approvals end denied with their sessions. A session whose terminal hasn't ended in 3 s (`STOP_DEADLINE_MS` in `runner.js`) has its container's `wxc-exec.exe` broker ended by name, and its end reason says so. Houston's **Stop All** button, Ctrl+Shift+Backspace and the tray call it, with a 5 s deadline: a Core that doesn't answer by then is ended with its whole process tree (`taskkill /T`), which ends every container under it, once its pid from `control.json` checks out as `core\main.js` (HOU-SEC-005). Standing grants aren't paused then, and the sessions are marked `interrupted` when the Core next starts |
| `audit.query` | optional `type`, `session_id`, `identity`, `result`, `since`, `limit` (1 to 1000, default 100) | `{ events, truncated }`: the newest matches, oldest first |
| `transcript.delete` | `id` or `before` (a date), not both | `{ deleted }`: the session ids whose finished transcripts went, each a `log.deleted` event by `local:operator` ([retention](#segments-retention-and-export-log-04)) |
| `audit.prune` | `before` (a date) | `{ deleted }`: the audit segments deleted, oldest first, never the open one |
| `log.export` | optional `since` (a date) | `{ folder, created, since, events, breaks, prunedThrough, transcripts }`: the folder under `exports` it wrote; a `log.exported` event |
| `profile.list` | none | every profile: `id`, `displayName`, `createdAt`, `folder` |
| `profile.create` | `id`, `displayName`; optional `preset` (`quarantine`) | the new profile; its folder is made, and a quarantine one's work folder (`workFolder`) ([The quarantine preset](#-the-quarantine-preset)) |
| `profile.export` | `id` | the profile as a `houston-profile` document, version 1, with no secret value in it ([Export and restore](#-export-and-restore)) |
| `profile.restore` | `export` (that document) | `{ profile, created, identities, servers, standing, memory, secrets, skills, skipped }`: what came back (drafts, discovered, paused), what to set and install again, and what a check refused; `conflict` before any write when an id in it exists |
| `runtime.list` | none | the local runtimes answering now: `id`, `name`, `port`, `baseUrl`, `models`, `apis` (`chat`, `responses`, `messages`) ([Local model runtimes](#️-local-model-runtimes)) |
| `memory.list` | optional `profile`, `state` (`pending`, `approved`, `rejected`) | items, newest first: `id`, `profile`, `text`, `state`, `source` (`identity`, `session`), `createdAt`, `reviewedAt`, `reviewedBy`, `note` ([Profile memory](#-profile-memory)) |
| `memory.add` | `text`; optional `profile` | the item, approved, its source the operator |
| `memory.review` | `id`, `decision` (`approve` or `reject`); optional `note` | the item |
| `memory.remove` | `id` | `{ removed }` |
| `skill.list` | optional `profile` | installed skills: `name`, `profile`, `source`, `hash`, `files`, `bytes`, `installedAt`, `installedBy`, `folder` ([Skills](#-skills)) |
| `skill.preview` | `from`; optional `name`, `profile`, `source` | what install would copy, installing nothing: `files` (`rel`, `size`), `bytes`, `hash`, `head` (the first 40 lines of `SKILL.md`), `headCut`, `warnings`, `provenance` ([Skills](#-skills)) |
| `skill.install` | `from` (an absolute folder with a `SKILL.md`), `hash` (from `skill.preview`); optional `name` (the folder's, lower-cased), `profile`, `source` | the installed skill; a name already installed in the profile, or a folder whose hash isn't `hash`, is a conflict |
| `skill.remove` | `name`; optional `profile` | `{ removed }`; its folder goes, and its links go at the next session start |
| `identity.list` | optional `status`, `profile` | identities with their grants and profile; with `profile`, that profile's and the operator |
| `identity.get` | `id` | one identity with its grants |
| `identity.create` | `id`, `kind`, `displayName`; optional `profile` (default `default`), `owner`, `parent`, `purpose`, `backend` (`claude-code` or `codex`), `containment`, `expiresAt`, `tags` | the new identity, in `draft` |
| `identity.activate` | `id`; optional `reason` | the identity |
| `identity.suspend`, `identity.retire` | `id`; optional `reason` | `{ identity, stopped }`: its running sessions are stopped |
| `identity.allowStanding` | `id`, `allowed` (true or false) | the identity; a broad-access (unconfined) one only ([Broad-access identities](#-broad-access-identities)) |
| `identity.review` | `id`; optional `days` (1 to 366, default 90) | the identity, with `reviewedAt` now and `reviewBy` that many days on |
| `identity.learn` | as `session.start` but `attended` and `size`; optional `minutes` (1 to 60, default 5) | when it ends: `{ session, identity, workspace, reason, exitCode, proposals, ignored, truncated }`, and `captureError` when no report could be read. Each proposal is `{ resource, permission, effect, evidence }`; none is granted ([Learning runs](#-learning-runs)) |
| `policy.explain` | `identity`, `action` (`net.connect`, `tool.call`, `file.read`, …), `resource` (the bare id: `host:port`, `server/tool`, a path), `attended?` (default true) | how the policy decides it with today's grants: `decision`, `reasons`, `grants` (the rows that decided it), and `fix`: the `grant.add` line that would open it, or why no grant can (a global deny never gets one). Reads only. A gateway refusal quotes this line for the agent to pass on |
| `identity.reach` | `id` | what its grants open now: `types` (live grants by type and effect), `expired`, `notApplied`, `alwaysDenied`, `backend` (with `missingHosts`), `standing`, `enforced` ([Identity registry](#-identity-registry)) |
| `grant.add` | `identity`, `resource`, `permission`; optional `effect` (default `allow`), `expiresAt` | the grant, with its id, and `running`: the identity's running session ids, with a `runningNote` on what the change does to them when there are any |
| `grant.remove` | `id` | the grant removed, with `running` and `runningNote` as for `grant.add` |
| `mcp.list`, `mcp.get` | `name` for get; optional `profile` for list | registrations: `name`, `identity`, `transport`, `command` (or `url` for http), `env` (names and `secret:` references, never values), `pathDirs`, `state`, `tools`, `toolsHash`, `pinnedHash`, and since the Core started `lastStart` (`at`, `ok`, `ms`, `error`) and `lastCall` (`at`, `status`) ([Gateway](#-mcp-gateway)) |
| `mcp.add` | `name`, then `command`, or `transport=http` and `url`; optional `profile` (its identity's; default `default`), `transport` (`container`, the default, or `host`), `env` (an http server's request headers; a value whose name ends in KEY, TOKEN, SECRET, PASSWORD, AUTH or the like, 8 characters or more, or one shaped like a token, is refused: store it with `secret.set` and give `secret:<name>`), `pathDirs` | the registration, `discovered`, with the full command; its identity `local:mcp/<name>` is made active with no grants, `unconfined` unless it runs in a container |
| `mcp.update` | `name`, `url` | an http server at its new address; its state stays, and its tools are still checked against the pin at every start |
| `mcp.install` | `name` | runs it once (in its container, on the host, or over http) and reads its tools: `installed` (or `needs_review` if it was pinned and the list changed), with `flags` naming each tool whose text has hidden characters, reads like instructions to the model, or runs past 2,000 characters. A list past 200 tools, a description past 8,192 characters or 512 KB in all is refused, here and at every start, with an `mcp.list_tools` deny (HOU-AIMCP-002) |
| `mcp.pin` | `name`, `hash` (the `toolsHash` the operator read) | `pinned`: sessions get its tools. `conflict` when the hash isn't the list as last read |
| `mcp.disable` | `name` | `disabled`: calls are refused at once; `mcp.pin` enables it again |
| `mcp.remove` | `name` | `{ name, removed }`: the registration goes, its identity's grants are removed and the identity suspended, each with its audit event. `mcp.add` with the same name reactivates the identity (same transport and profile only; a retired one keeps the name taken) |
| `secret.set` | `name`, `value`; optional `profile` | `{ name, profile, created_at, updated_at, last_used_at }`, never the value. `ctl` reads the value from stdin ([Vault](#-vault)) |
| `secret.list` | optional `profile` | names, profiles and dates |
| `secret.delete` | `name` | `{ name, deleted }` |
| `standing.list`, `standing.get` | `id` for get; optional `profile` for list | standing grants: `id`, `identity`, `workspace`, `command`, `pathDirs`, `maxMinutes`, `expiresAt`, `status`, `lastRunAt`, `grantsChanged` (a run is refused until it is approved again), `running` (its live session) ([Standing grants](#-standing-grants)) |
| `standing.create` | `id`, `identity`, `workspace`, `command` (or `prompt`, for a Claude Code identity), `maxMinutes`, `expiresAt`; optional `pathDirs` | the standing grant, active, approving the identity's grants as they are now |
| `standing.update` | `id`; optional `maxMinutes`, `expiresAt` | approved again with the identity's grants as they are now |
| `standing.pause`, `standing.resume`, `standing.revoke` | `id` | the standing grant; revoked is for good |
| `standing.run` | `id` | `{ id, identity, workspace, startedAt, standingGrant }` of the unattended session it started. Refusals have the codes `not_found`, `revoked`, `paused`, `expired`, `changed`, `overlap` and `refused`, each a `standing.run` deny event. `harness.js` is its caller |

Error codes: `unauthorized`, `bad_request`, `unknown_method`, `not_found`, `conflict` (the lifecycle doesn't allow it, or the id exists), `refused` (the runner said no, with its reason), `internal`, and `standing.run`'s own (above). Every call acts as the operator: only the operator holds the token.

### A session's terminal

The Core reads every session's output whether or not anyone watches, so a session never stalls on a full buffer, and keeps the newest 256 KB of it. `session.attach` turns its connection into that session's terminal, on a connection of its own:

1. The answer `{ id, result: { attached } }`, then `{ "data": "..." }` with the kept output, then one `{ "data" }` line per chunk as it comes, decoded as UTF-8 across chunk edges.
2. The client sends `{ "input": "..." }` (up to 64 KB a line) to type and `{ "resize": { "rows", "columns" } }` to resize (clamped to 5 to 200 rows and 20 to 500 columns). Anything else gets a `bad_request` and the connection closes; the session runs on.
3. When the session ends, `{ "end": { reason, exitCode } }` and the Core closes the connection.

Several connections can attach to one session; closing one detaches it and leaves the session running. Only the `session.attach` request carries the token. The client side is `attachSession()` in [`client.js`](client.js); Houston's Agents tab uses it ([`src/main/agents.js`](../src/main/agents.js)).

**Who can call it.** Three layers:

1. **The pipe's ACL.** Node can't set one, so the pipe has Windows' default: full control for the operator, SYSTEM and administrators, and read-only for everyone else, which can't send a request. A contained process can't open a host pipe at all (spike S3).
2. **The token.** Every request carries a 32-byte random token, new at every start, compared in constant time. A wrong or missing one gets `unauthorized` and a closed connection, and a `control.denied` audit event: one a minute per reason, with `repeated` counting the rest, so a process hammering the pipe can't fill the log (HOU-SEC-015). The gateway's port folds its refusals before authentication (`gateway.denied`) the same way, per session.
3. **The data folder.** The pipe name and the token are in `control.json` in the data folder, which the Core restricts to the operator and SYSTEM at every start ([below](#-data-folder)). Every session is denied that folder too.
4. **The window's key** (HOU-SEC-004, D-03). The methods in `ADMIN_METHODS` ([`client.js`](client.js)) answer approvals, loosen policy, put text in front of agents, run a server outside a container or delete evidence: `approval.decide`, `grant.add`, `grant.remove`, `identity.activate`, `identity.allowStanding`, `standing.create`, `standing.update`, `standing.resume`, `mcp.update`, `mcp.install`, `mcp.pin`, `secret.set`, `secret.delete`, `skill.install`, `memory.add`, `memory.review`, `profile.restore`, `audit.prune` and `transcript.delete`. They also need the request's `window` field: a 32-byte key the window makes once and keeps sealed by Windows (Electron safeStorage) in its own profile, never in this folder ([`src/main/window-key.js`](../src/main/window-key.js)). The first key any caller sends pairs it: the Core keeps only its SHA-256, in the database (`window_pairing`), and audits `control.paired`. After that a request with another key is refused (`not_paired`, audited as `control.denied`). Without a key, an admin call becomes a card in the window, from **A program running as you**, with its parameters shown and a secret's value hidden; it runs on **Run** and is refused (`denied`) otherwise. It allows once, never for a session. It's refused at once (`needs_window`) when no window has paired or the window hasn't called in 10 s. `ctl` waits up to 2.5 minutes for the card. A draft (`identity.create`, `mcp.add`), a stop, a pause, a removal and every look stay open to the token alone.

To pair another window (a new profile, or a key lost with one), stop the Core and start it once with `--unpair` (`node core/main.js --unpair`, audited as `control.unpaired`); the next key sent pairs.

The first three layers hold against contained sessions. The fourth keeps a program that runs as you outside a container (a broad-access identity, a host or http MCP server, a script an agent was talked into) from answering approvals or changing policy with the file and the commands it can find. It isn't a wall: such a program can also edit Houston's own files, read the window's memory, restart the Core with `--unpair` or drive the window's buttons ([SECURITY.md](../SECURITY.md), *Not promised*). A pairing it made shows: the real window is then refused, and says so. Two things stay open to the token alone on purpose, since they give a program running as you nothing it lacks: `session.start` and `session.attach` (a broad-access identity runs on the host anyway, and `program.readonly` mounts only what that program could read itself), and the first pairing, which goes to whichever key comes first after a new install or `--unpair`. An admin call too long for the card (4,000 characters, a large `profile.restore` among them) is refused rather than summarised.

Requests are capped at 1 MB. `control.json` is deleted when the Core stops; after a crash it is stale until the next start replaces it.

Checked on this machine on 2026-11-12 with [`spikes/h1-control.mjs`](../spikes/h1-control.mjs), against the real `node core/main.js`:

```text
core.start: pipe \\.\pipe\houston-core-<random>
session.list: 4 running
wrong token: {"id":1,"error":{"code":"unauthorized","message":"bad or missing token"}}
stop.all: {"stopped":2} in 155 ms; then session.list: 0
contained shell writes to the Core pipe: exit 1
contained shell reads control.json: exit 1
audit: 1 control.denied (wrong token), 4 session.end
--- pipe ACL ---
Everyone: Allow Read, Synchronize
NT AUTHORITY\ANONYMOUS LOGON: Allow Read, Synchronize
NT AUTHORITY\SYSTEM: Allow 2032127
BUILTIN\Administrators: Allow 2032127
<machine>\<operator>: Allow 2032127
--- data folder ACL ---
NT AUTHORITY\SYSTEM:(OI)(CI)(F)
<machine>\<operator>:(OI)(CI)(F)
```

`2032127` is full control. The first run found the data folder readable by a local `CodexSandboxUsers` group, inherited from `%LOCALAPPDATA%`; that is why the Core now sets the folder's ACL itself.

## 🚧 Not built yet

Where each milestone stands is on the [roadmap](../docs/ROADMAP.md), and only there. What the Core doesn't do yet:

- **An installer and signed updates.** It runs from a clone, started at logon by [`Register-HoustonCore.ps1`](../scripts/Register-HoustonCore.ps1); packaging needs ADR-006 and a signing certificate first.
- **A fallback containment rung.** The restricted-token rung was dropped (ADR-004, 2026-11-22): its write-restricted token doesn't hold deletes ([spike](../docs/decisions/spikes/2026-11-15-h7-limited-token.md)). Where containers aren't available, sessions don't start; `core.status`'s `check` says so first.
- **Command grants inside a session, enforced.** A `command:` grant is checked against the command a session starts, and in a Claude Code session against each command through a hook the agent's CLI runs (best effort). Nothing checks what a Codex session runs inside it.
- **Audit verification off the main loop.** `core.health` re-verifies the whole chain on the Core's event loop; Stop All has a fallback for that (the window ends a Core that doesn't answer in 5 s), but the verify itself still blocks.

Module rules: `policy` and `audit` import nothing from `runner` or `gateway`; only `vault` stores or opens a secret, and only the gateway asks it for one, to hand straight to a server's container; nothing binds beyond `127.0.0.1`; the Control API is a named pipe, never a port; the Core imports nothing from the window (`src/`).

---

<p align="center">
  <a href="../README.md">← Repository home</a> ·
  <a href="../docs/product/harness-requirements.md">Harness requirements</a> ·
  <a href="../docs/decisions/adr-004-core-companion-process.md">ADR-004 →</a>
</p>
