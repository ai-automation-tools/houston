<h1 align="center">🧩 Codex off <code>-c</code>: a profile file per session</h1>

<p align="center">
  <em>Run 2026-12-20 by the roadmap routine, for the Upstream changes item "Move Codex's MCP and provider settings off <code>-c</code>".</em>
</p>

<p align="center">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-spikes-6B7280?style=for-the-badge" alt="Back to spikes"></a>
</p>

---

## Verdict

| Check | Result |
|:---|:---|
| The flag | Codex's `-p, --profile <name>` layers `$CODEX_HOME/<name>.config.toml` over the base `config.toml` (in its help since at least 0.140.0; a plain name of letters, digits, `_` and `-`). That is the dedicated flag the item allowed, so the Core writes `houston-<session id>.config.toml` into the identity's `CODEX_HOME` and starts Codex with `-p houston-<session id>` |
| Host, Codex 0.179.0 | `codex -p <name> mcp list` shows `houston` with its URL and `HOUSTON_MCP_TOKEN` as the bearer variable; `codex exec` sent `initialize` and `tools/list` to the gateway and `POST /v1/responses` for the model to the provider, each with the token from the environment |
| Contained, the gateway | An unattended run (ChatGPT sign-in) named `mcp__houston__harness_recall`, the tool its `memory:default` read grant gives it on the gateway |
| Contained, a local model | An interactive session on a runtime sent `POST /v1/responses` for its model through the session's relay, which left the token behind |
| The command line | `--sandbox danger-full-access -p houston-<id>` (and `-m <model>` with a runtime); no `-c` or `--config` |
| The file | Names the gateway and the provider, keyed by `HOUSTON_MCP_TOKEN`; holds no token. Gone when the session ends |
| `backend.check` | `ok`, Codex 0.179.0, nothing missing (the contract now asks for `--profile`, not `--config`) |

## Setup

Windows 11 Home, build 26300.10251, Node 24.22.3, `@microsoft/mxc-sdk` 1.2.0, Codex 0.179.0 (npm), process container backend, not elevated, run from PowerShell. `<root>` is a scratch folder outside the user profile.

No real local runtime could run here: Ollama 0.12.3 is installed, but Windows refuses its port (`listen tcp 127.0.0.1:11434: bind: An attempt was made to access a socket in a way forbidden by its access permissions`), and LM Studio isn't installed. The spike serves a fake one on LM Studio's port, 1234, that answers `/v1/models` and records each `/v1/responses` request. That is enough to see the request arrive; whether a real model answers is the 2026-11-13 H6 check's.

## Where Codex writes

With `-p`, Codex's own setting changes in the TUI (the model picker's default, for one) go to the profile file, which the Core removes when the session ends, so they last one session. Folder trust still goes to the base `config.toml` (`set_project_trust_level` writes `CODEX_HOME/config.toml`, `codex-rs/core/src/config/mod.rs` at `rust-v0.179.0`). A trusted folder's own `.codex/config.toml` sits above the profile, as it sat below `-c`; it can't set `model_provider` or `model_providers` (Codex's project denylist), and a gateway address it changed would still meet the egress proxy.

## Host check

The profile `core/backends.js` writes for a session with a gateway and a runtime:

```toml
check_for_update_on_startup = false
model_provider = "houston-local"

[analytics]
enabled = false

[mcp_servers.houston]
url = "http://127.0.0.1:50777/mcp"
bearer_token_env_var = "HOUSTON_MCP_TOKEN"
tool_timeout_sec = 300

[model_providers.houston-local]
name = "Houston local runtime"
base_url = "http://127.0.0.1:50777/runtime/v1"
env_key = "HOUSTON_MCP_TOKEN"
wire_api = "responses"
```

```text
PS> $env:CODEX_HOME = '<scratch>\codexhome'; codex -p houston-0b5e7c1a-1d2e-4f3a-9b8c-7d6e5f4a3b2c mcp list
Name     Url                         Bearer Token Env Var  Status   Auth
houston  http://127.0.0.1:50777/mcp  HOUSTON_MCP_TOKEN     enabled  Bearer token
PS> codex mcp list
No MCP servers configured yet. Try `codex mcp add my-tool -- my-command`.
```

`codex --sandbox danger-full-access -p houston-… -m tiny:1b exec --skip-git-repo-check -- hello` with `HOUSTON_MCP_TOKEN=made-up-token-123`, against a fake server on 50777 that records each request:

```text
POST /mcp auth=Bearer made-up-token-123 {"jsonrpc":"2.0","id":0,"method":"initialize",...
POST /mcp auth=Bearer made-up-token-123 {"jsonrpc":"2.0","method":"notifications/initialized"}
GET /mcp auth=Bearer made-up-token-123
POST /mcp auth=Bearer made-up-token-123 {"jsonrpc":"2.0","id":1,"method":"tools/list",...
POST /runtime/v1/responses auth=Bearer made-up-token-123 {"model":"tiny:1b","stream":true,...
(the same request 29 more times: Codex retries a 500)
DELETE /mcp auth=Bearer made-up-token-123
```

## Contained check

`$env:H1_ROOT = '<root>'; node spikes/codex-profile.mjs` ([script](../../../spikes/codex-profile.mjs)), using the `local:codex-runner` sign-in:

```text
unattended: harness exit 0
unattended command ends " tools you have from the MCP server named houston, separated by commas, and nothing else. If you have none, reply NONE.\""
ok   unattended: -p houston-<its session id>
ok   unattended: no -c or --config
--- its last lines ---
Without running any command, reply with the exact names of the tools you have from the MCP server named houston, separated by commas, and nothing else. If you have none, reply NONE.
codex
mcp__houston__harness_recall
tokens used
2,903
# ended: exit 0
---
ok   unattended: it names the gateway's harness.recall, so it reached the gateway
ok   unattended: its profile file is gone after the run
ok   runtime.list finds the fake runtime on 1234 serving the Responses API
ok   interactive: its profile file is in the identity's home while it runs
ok   interactive: the file names the gateway and the provider, keyed by HOUSTON_MCP_TOKEN
ok   interactive: the file holds no token
ok   interactive: Codex's request reached the runtime through the relay (6 seen)
ok   interactive: POST /v1/responses for fake-1b, the session's token left at the relay
relay events: allow 503
interactive command ends "64-pc-windows-msvc\\bin\\codex.exe --sandbox danger-full-access -p houston-30bb4c56-1d17-4d38-9dcf-6bb3c363b9d1 -m fake-1b"
ok   interactive: -p houston-<its session id>
ok   interactive: no -c or --config
ok   interactive: the model as -m
ok   interactive: its profile file is gone when it ends

PASS: Codex took its gateway and its local provider from the session profile, with no -c
```

`backend.check`'s function on the host: `{"ok":true,"version":"0.179.0","missing":[],"error":null}`.

---

<p align="center">
  <a href="README.md">← Spikes</a>
</p>
