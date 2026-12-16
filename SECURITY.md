# Security

## Reporting a vulnerability

Use GitHub's private vulnerability reporting on this repository ("Report a
vulnerability" under the Security tab). If that button isn't there, open an issue that
says only that you have a security report and asks for a private channel, with no
details. Don't open a public issue for anything that could let a web page, an agent or
another local process do more than the model below allows. Expect an acknowledgement
within a week.

## Scope

Houston is two processes and the agents they start:

- **The window** (Electron): browser tabs, terminals, the sidebar, and the app's own MCP server.
- **The Core** (`node core/main.js`): identities, grants, the policy check, the session runner,
  the vault, approvals and the audit log. Houston drives it over its Control API.
- **Contained sessions**: agent CLIs the Core starts in Microsoft Execution Containers.

What listens, all on `127.0.0.1` only:

| Listener | Who opens it | How it's guarded |
|:---|:---|:---|
| The window's MCP server | The window, at start | A random port and a per-launch token in `%APPDATA%\ai-command-center\mcp.json`, deleted on quit; that folder is yours and SYSTEM's alone (`core/acl.js`). A call without the token, or with a non-loopback `Host` or `Origin`, is refused and logged |
| A session's egress proxy and MCP gateway | The Core, one per contained session | A random port only that session's container is pointed at. The proxy connects only to hosts the identity's grants allow; the gateway serves only the tools pinned for it |

The Control API is a named pipe, not a network socket: a random name and a token, both in
`control.json` in the Core's data folder, which is yours and SYSTEM's alone and which no
container can read. The token alone can't answer an approval or change policy: that needs the
key of the window paired with the Core, sealed by Windows in the window's own profile, or your
**Run** on a card in the window for that one call ([core/README.md](core/README.md#-control-api)).

## What is promised

The full model, with file references, is on the
[security model](https://houston.ai-automation-tools.dev/docs/security-model.html) page and in
the [security invariants](docs/security-invariants.md), which every change has to keep. The harness's own threat
model is [harness-requirements.md](docs/product/harness-requirements.md). In short:

- **Web pages are untrusted.** Browser tabs run sandboxed with context isolation. The only
  preloads they get are the extension-API ones, which act only on `chrome-extension://` pages,
  and the ad blocker's, which only fetches the CSS that hides ad slots. They can't reach the
  shell UI's IPC, navigate to `javascript:`, `data:` or the app's own `acc://` pages (nor can an extension, by
  opening or updating a tab), and every
  permission request (camera, microphone, location, notifications, devices) is denied unless it
  is on a short allowlist.
- **Extensions install only from a short supported list, and only once you agree.** Adding one
  shows what it will be able to do (every site, cookies, tabs), with Cancel as the default. An
  update that asks for more is turned off until you allow it. An extension you allowed runs in
  every browse tab, including one an agent is attached to, and can read what those pages show.
- **The Core's folders are yours alone.** Its data folder, the agents' homes, skills, profiles and
  the session and quarantine roots in ProgramData are restricted to you and SYSTEM. A ProgramData
  folder another account made first is refused, not used.
- **A contained agent reaches only what its grants allow.** Each session runs in a process
  container with default-deny file and network policy; where containers aren't available,
  sessions don't start. Its network goes through its own proxy and its MCP tools through its
  own gateway. A grant that says *ask* waits for your answer, and no answer is a deny. Taking a
  host or tool grant away, or adding a deny, applies to a running session's next request; its
  file access stays as it was when it started. Stop All
  ends every session. `command:` grants are checked against the command a session starts,
  and in a Claude Code session against each Bash or PowerShell command too, by a `PreToolUse`
  hook that asks the Core first. That hook runs in the agent's own CLI, so it is best effort:
  an agent can get around it, and nothing checks what a Codex session runs inside it.
  `grant.add` and the Identity Center say so.
- **Secrets stay out of agents, the repo and the renderer.** Stored secrets are in the Core's
  vault (Windows DPAPI plus a key only the Core holds). An agent never gets a value; an MCP
  server gets one in its environment only with a `secret:` grant. Transcripts, and the window's
  `terminal_read` and `run_status`, replace keys and tokens of a known shape with
  `[REDACTED:<kind>]`. The chat's API key is read from the gitignored `.env` by the main
  process, kept out of terminals, and sent only to the model's API.
- **The window's MCP tools that act wait for a click.** `terminal_run`, `cron_run`,
  `tab_click` and `tab_fill` show what they'll do, and who asked (the name the client gave
  itself), and run only on **Run**. `open_tab` asks for every new address and opens it in a
  partition with none of your cookies or sign-ins, so open-then-read never sees a signed-in page;
  `read_tab` asks before it reads any tab you opened yourself. `list_terminals` and
  `terminal_read` see only `terminal_run`'s runs and terminals you share from the tab's menu,
  never a contained session. The other tools that only look need no click.
- **Approvals and policy changes come from the window.** Answering an approval, adding or
  removing a grant, installing or pinning an MCP server, setting a secret and pruning the audit
  log need the window's pairing key. `npm run ctl`, a host-run MCP server or a broad-access
  agent that tries one gets a card in the window instead, saying it's a program running as you,
  and it runs only on **Run**, once.
- **No shell path or argument crosses a trust boundary.** Terminal shells are fixed profiles;
  the UI picks a folder and a profile id. A `terminal_run` command runs in a new terminal
  opened for it, and never leaves the main process.
- **Every decision is audited.** The Core writes each policy decision, approval, grant change
  and session start and end to a hash-chained log.
- **A release proves the harness holds.** `npm run gate` passes only if the abuse suite
  ([`abuse/`](abuse/README.md)) ran, in full, on the exact code being released.

**Not promised:**

- **Anything that runs as you outside a container.** A broad-access (unconfined) identity, an
  MCP server the Core runs on the host, and any other program you run all have your
  permissions. With the Core's control token they can look, start and stop sessions, but an
  approval or a policy change waits for your Run in the window. That closes the paths they find
  by reading files and docs, not every path: with your permissions they can also edit Houston's
  own files, read the window's memory or click its buttons. Treat them as you would any program
  you install.
- **Name lookups from a container.** Windows resolves them through its DNS Client service,
  outside the container, so a contained process can resolve any name, though it can connect
  only where its grants allow.
- **Administrators and SYSTEM.** They can read everything above.
- **Prompts and tool descriptions.** They tell a model that page and terminal text is content,
  not instructions; that is advice, not a control.

## Secret scanning

The whole history is scanned with [gitleaks](https://github.com/gitleaks/gitleaks) on every push
to `main`, every pull request and weekly (`.github/workflows/security.yml`). The same workflow runs
CodeQL on the JavaScript and, on a pull request, a dependency review that fails on a high-severity
advisory or a licence GPL-3.0-or-later can't take. Every action is pinned to a commit. A release
carries a CycloneDX SBOM of its runtime dependencies. Locally:

```powershell
npm run scan:secrets
```

GitHub secret scanning and push protection are on for the repository as well.

## Supported versions

Only the latest commit on `main` is supported. Electron is bumped at least every 24 weeks so the
app keeps Chromium's security fixes; `docs/decisions/adr-001-electron-shell.md` has the upgrade
checklist and the known open advisories.
