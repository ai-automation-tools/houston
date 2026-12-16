<h1 align="center">📱 ADR-007: The Remote Window</h1>

<p align="center">
  <em>Houston's own window, opened in a phone or laptop browser over the operator's tailnet: the same renderer, a paired device behind a passkey, and nothing on a public port.</em>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-accepted-2ea44f?style=for-the-badge" alt="Status: accepted">
  <img src="https://img.shields.io/badge/door-two--way-2ea44f?style=for-the-badge" alt="Two-way door">
  <a href="README.md"><img src="https://img.shields.io/badge/↩-decisions-6B7280?style=for-the-badge" alt="Back to decisions"></a>
</p>

---

**Date:** 2026-12-15 · **Decided by:** Mike · **Work:** Milestone R in [ROADMAP.md](../ROADMAP.md) · **Changes:** *Won't, this version* in [harness-requirements.md](../product/harness-requirements.md), the one-listener invariant in `AGENTS.md`, and the phone-channel line under *Later* in [ROADMAP.md](../ROADMAP.md)

## Context

Mike wants to use Houston from a phone or a laptop away from the PC, over Tailscale, in a browser. Four things stand in the way today:

- **The requirements rule it out.** *Won't, this version* says "Multi-user or remote access. One operator, one machine."
- **The last remote path was removed on purpose.** ADR-005 dropped Project Hub's Tailscale access with the standalone Hub (Mike's call, 2026-12-03).
- **One listener.** `AGENTS.md`: nothing the app runs listens on a network port except the MCP server, on `127.0.0.1` with a per-launch token. The roadmap's phone-channel line adds: never expose the MCP port as it is.
- **The window talks over Electron IPC.** About 100 channels go from `src/preload/shell.cjs` to handlers in `src/main/`, each through `handle()`/`on()`, which refuse any sender but the shell view.

Two facts make it cheaper than it looks:

- **The renderer already runs in a plain browser.** The demo (`src/demo/acc.js`) answers every `window.acc` call from made-up data and serves the real `src/renderer/` files on Pages. A remote window is the same trick with real answers.
- **Tailscale Serve proves who's asking.** `tailscale serve` proxies `https://<pc>.<tailnet>.ts.net` to a local port, terminates TLS with a real certificate, and adds `Tailscale-User-Login` to each request from a tailnet user. It strips that header from incoming requests, sends none for tagged devices and none for Funnel (public) traffic. It does send one for a user the device was shared with, so the login has to be checked, not just present.

This ADR is the "new ADR" the *Won't* list asks for.

## Options considered

1. **Remote Desktop over Tailscale.** No code; the whole desktop, approvals included. Cost: not a browser, poor on a phone, and it takes over the PC's session. Stays the documented fallback.
2. **A remote window: Houston's renderer served over HTTP by the main process, `window.acc` carried over `fetch` and Server-Sent Events to a fixed list of channels, behind `tailscale serve` and a paired device (chosen).**
3. **Stream the window's pixels** (`capturePage` frames, injected input). A worse Remote Desktop, built and maintained here.
4. **Expose the MCP server on the tailnet and write a phone app over it.** A second UI to keep in step, and the roadmap says never expose the MCP port as it is.
5. **Embed Tailscale (`tsnet`).** Go only. It would add a Go sidecar to a repo that has no build step, to save one `tailscale serve` command.

## Decision

Option 2: a **remote window**, off by default.

### The listener

- `src/main/remote.js` starts a `node:http` server **on `127.0.0.1` only**, on a fixed port from the app's preferences (default `47821`), and only while **Remote window** is on. Never `0.0.0.0`, never the Tailscale address.
- The operator runs `tailscale serve --bg --https=443 http://127.0.0.1:47821` once. Houston doesn't run `tailscale` itself; Settings shows the line to copy. Funnel is refused by design: a Funnel request carries no `Tailscale-User-Login`.
- Only the window turns it on or off (**Settings › Remote**), never the remote window, an MCP tool or the chat. The tray menu gets **Turn off remote window**. Quitting Houston ends it.

### Who gets in: every request passes all four

1. **Host** equals the MagicDNS name set in Settings (exact match, as Hub's `allowedHosts` did).
2. **`Tailscale-User-Login`** equals the operator's login set in Settings. This keeps out a user the PC is shared with.
3. **A paired-device credential:** a `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`, 32 random bytes). The profile stores only its SHA-256, the device's name, when it was paired and last seen, and an expiry (30 days, renewed on use). Checks 1 and 2 alone aren't enough: any process on the PC can reach `127.0.0.1:47821` with forged headers, since Serve strips them only from traffic it proxies. A local process can't make a cookie whose hash is in the profile.
4. **Origin** equals `https://<magicdns-name>` on every `POST`. The event stream is a `GET`, which a browser may send without `Origin`: it needs that Origin when one is sent, else `Sec-Fetch-Site: same-origin`.

Pages are served with `script-src 'self'`, `frame-ancestors 'none'`, no inline scripts, `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. A body is capped at 1 MB.

### Pairing and revoking

- **Pair a device** in Settings › Remote shows a one-time code for 2 minutes. The code shows only in the window on the PC, so reading it proves someone is at the PC: that's the root of trust. The remote page asks for it and the device names itself. A right code sets the cookie **and registers a passkey** on the device (see *Unlock and step-up*). Five wrong tries burn the code.
- Settings lists the paired devices. **Revoke** deletes one device's hash and passkey and closes its open event stream at once; **Sign out all** deletes every one. Turning the remote window off signs no one out but stops every request.

### What the remote window can do

**A paired device can do anything the window on the PC can do** (Mike's call, 2026-12-15), under the extra controls below. The only exceptions protect the root of trust, plus what physically can't cross the wire.

`src/shared/remote.js` classifies every IPC channel into one of four classes. A test fails while any channel is unclassified, so a new channel is refused until someone puts it in a class (the same guard `tests/demo.test.js` gives the demo).

| Class | Channels | Needs |
|:---|:---|:---|
| **Look** | Reads: app info, the sidebar tree and documents, bookmarks, news, feed, home, recent, runs, Git status, dev servers, agents, logs, approvals list, Cronsole tasks and history, Settings. Nothing that holds what an MCP client or the chat was asked, and nothing that starts a probe | An unlocked device |
| **Act** | The MCP activity and its log (tool-call arguments and asked commands), Connections (it rescans the shells and hands the Core the MCP token), terminals (open, type, resize, close, share), chat and its transcript, dev servers (start, stop, restart), agent sessions (start, open, stop), browser tabs on the PC (list, open, navigate, close), layout, **Stop All**, **Turn off remote window**, **Revoke** | An unlocked device |
| **Elevated** | Answering the confirm bar (`mcp:answer`) and approval cards (`approvals:decide`); integrations (install, pin, disable, remove, delete a secret, standing grants, memory review); New agent; profile create and switch; Settings changes, Hub folders and depth; restart | An unlocked device **and a passkey step-up for that one action** |
| **PC only** | Pairing a device; Settings › Remote (on, port, host name, allowed login); Windows' own dialogs (folder pickers, Hub import), native menus, Show in folder, extensions | Being at the PC |

Why *PC only*: pairing and Settings › Remote decide who gets in. If a stolen device could pair another device or change the allowed login, revoking it would stop nothing. Dialogs, native menus and extensions open on the PC's screen; the remote renderer gets an HTML menu, and a folder picker over the sidebar's tree, where it needs one (R3).

Browser tabs are native views on the PC, not part of the renderer, so the remote window shows a tab's title and address with **Open on this device**, not the page.

The server calls the **same handler functions** the IPC channels call, with the same argument checks. Nothing reaches a handler by a route the window doesn't have. An elevated answer still goes through main with the window's key, so the Core's checks don't change. Card rules stay the same (a control card allows once, never for a session), and the Core's audit event for the answer names the device (`via: "remote:<device>"`).

### Unlock and step-up: the extra controls

The cookie says *which device*. It doesn't say *who's holding it*. Remote access adds these controls on top of the four checks:

1. **Unlock with a passkey.** Opening the remote window asks for the device's passkey (Face ID, fingerprint or PIN; WebAuthn with user verification required, `rpId` the MagicDNS name). An unlock lasts until 15 minutes without a request, or 8 hours at most, then it asks again. Until then, only the unlock page answers.
2. **Step-up per elevated action.** Each elevated call carries a fresh passkey assertion whose challenge is the server's nonce plus the SHA-256 of the channel and its arguments. It's good for that call once, within 60 seconds. A replayed or reused assertion is refused, and so is one for other arguments.
3. **Lockout.** Five failed unlocks or step-ups in a row lock the device until it's paired again at the PC.
4. **The PC can see it.** While any device is unlocked, the navbar shows **Remote: \<device\>**, next to Stop All, where nothing can hide it. Clicking it opens the device list. Each unlock and each elevated action raises a Windows notification on the PC.
5. **One kill switch at the PC.** The tray's **Turn off remote window** and Settings' **Sign out all** act at once, without a confirm, like Stop All.

Passkeys take one dependency in the main process, `@simplewebauthn/server` (MIT): WebAuthn verification is where a hand-rolled check hides its bugs. The page stays native, with `PublicKeyCredential.parseCreationOptionsFromJSON()`, `parseRequestOptionsFromJSON()` and `toJSON()` and no library. *(Changed in R1, 2026-12-15: this said `node:crypto` with `getPublicKey()`.)* Each check verifies the client data's type, challenge and origin, the authenticator data's `rpId` hash and its user-present and user-verified flags, the signature counter where the authenticator keeps one, and the signature over the authenticator data plus the client data's hash.

*Changed in R1, 2026-12-15, after its security review:* the MCP activity, the chat's transcript and Connections moved from *look* to *act*; a device makes at most 20 calls a second after a burst of 40 (429 past that); a device's `hub:scan` never forces a full rescan; and changing the host name or login in Settings signs every device out.

*Changed in R2, 2026-12-15:* `tabs:restore` and `layout:save` are *pc* (a device opening the window would restore the PC's tabs and save its panel sizes over the PC's); `remote:revoke` and a new `remote:turnOff` are *act*, since they only take access away, and `remote:devices` (the list without the pairing code) is *look*. A new `term:list` (*act*) gives a device the PC's running terminals with their recent output. The remote window never resizes the PC's terminals: their output keeps the PC's width *(ponytail: one PTY, one size; a device-sized view needs a renderer-side reflow)*. Keystrokes are batched every 16 ms per terminal, so the rate limit is 60 calls a second after a burst of 120.

*Changed in R3, 2026-12-15:* `menu:popup`, `workspace:pick` and `agents:pickFolder` stay *pc*: the remote window answers them itself (`local` in `remoteApi()`, `src/remote/menu.js` and `picker.js`) and never sends them. The picker offers only the Files tree's folders. The phone pass is `src/renderer/phone.js` and `src/remote/remote.css`; the PC's window loads neither *(ponytail: the drawers have no swipe to close; a scroll-snap drawer needs a wrapper around the sidebar that the PC's grid doesn't have)*.
*Changed in R4, 2026-12-15:* *elevated* is served. `POST /api/stepup/options` makes a challenge of 32 random bytes and the SHA-256 of the channel and its arguments as JSON (`callHash()` in `src/main/remote.js`), and the call carries the assertion. A step-up that was used, ran out or was pushed out by newer ones (4 may wait per device) is refused without counting toward lockout, so a slow phone can't lock itself out; one made for another call or signed by another key counts. The handler runs inside `remoteCaller` (`src/main/remote-caller.js`), so `approvals.decide` sends the Core `via`: the device's name and the start of its id, since two devices can share a name. The Core refuses `via` from any caller but the window.

### Events

`send()` in `src/main/main.js` goes to the shell view and to each open remote stream, filtered by the same list. A revoked device's stream is closed, not just left unfed.

### The page

- `src/remote/acc.js`: a `window.acc` built like the demo's, over `fetch` for calls and `EventSource` for events. Typing in a terminal is batched every 16 ms. No WebSocket, so no new dependency. *(ponytail: SSE plus POST; move to a WebSocket if typing latency is a problem in use.)*
- It serves the files `shellRoutes()` already maps, plus `/remote/`. The map isn't widened.
- A phone pass on the renderer (house style: 16 px fields, tap targets of 36 px or more, `dvh` heights, drawer navigation), and a key row above a terminal on a phone (Esc, Tab, Ctrl, arrows).

### Logging

Each remote request appends a line to `logs/remote.log` (`appendLog`): time, device name, channel, class and outcome. Never the arguments of `term:write` or `chat:send`, since keystrokes and prompts can hold secrets. Pairing, unlocks, failed unlocks and step-ups, lockouts, revoking and turning it on or off are logged too. Elevated actions also reach the Core's audit with the device's name. The Health page shows whether the remote window is on, how many devices are paired and which were seen in the last day.

## Why

- **One UI.** The renderer already runs against any `window.acc`. A remote window costs a transport and a classification, not a second app.
- **No new exposure on the PC.** The listener is loopback-only, like the MCP server. Tailscale does the network part and the certificate; Houston checks the tailnet login, its own device credential and a passkey.
- **Full reach, with friction where it counts.** Mike wants the whole window remotely. A passkey per elevated action means a stolen, unlocked phone still can't answer an ask or install a server without the owner's face or finger.
- **Classified, not filtered.** New channels start refused until someone puts them in a class.
- **One small dependency.** `node:http`, `fetch`, `EventSource` and the browser's WebAuthn, plus `@simplewebauthn/server` to check the passkeys.

## Consequences

- **The threat model grows.** A paired, unlocked device can do what the operator can do at the PC, elevated actions included. The mitigations are the passkey unlock and step-up, the lockout, the navbar badge and notifications on the PC, Revoke and Sign out all, the 30-day expiry, Tailscale's own device approval and key expiry, and an ACL that lets only the operator's devices reach the PC's port 443. The docs recommend that ACL.
- **`AGENTS.md` changes.** The one-listener invariant names a second app listener, the remote window. HOU-SEC-004 ("only the paired window answers approvals") becomes "the window, or a paired remote device with a passkey step-up for that answer". The approval-bar invariant's "no way to answer from an MCP tool or the chat" stays. A new security invariant covers the four classes, the four checks, unlock and step-up, *PC only*, and the logging.
- **harness-requirements.md changes.** *Won't* keeps "multi-user" and drops "remote access": still one operator, now on more than one device.
- **The Core barely changes.** It still binds nothing beyond `127.0.0.1` and talks to Houston only over its pipe, and the remote window never talks to it directly. Its one change is an optional `via` field on an answer's audit event.
- **The abuse suite grows.** New AT tests:
  - a request without the cookie, with forged headers from the PC, with the wrong Host, or from another Origin;
  - an unclassified channel, a *PC only* channel, a locked device, an expired unlock;
  - an elevated call with no assertion, with a replayed one, or with one made for other arguments;
  - lockout after five failures;
  - a device revoked mid-stream.
- **Docs.** A `remote.html` page on the docs site, and updates to `security-model.html`, `settings.html` and `setup.html`.
- **Two-way door.** It's off by default and lives in one module, one shared list and one page folder. Removing it deletes those and the Settings section; no data format depends on it.

## Build order

| Step | What | Done when |
|:---|:---|:---|
| **R1** | Listener, the four checks, pairing with a passkey, unlock, lockout, the device list, the navbar badge and notifications, the *Look* class, the remote `acc.js`, logging, the abuse tests | A phone on the tailnet unlocks with Face ID and sees the sidebar, Home and logs; every AT test passes |
| **R2** | The *Act* class: terminals, chat, dev servers, agent sessions, tabs on the PC, Stop All, turn off, revoke | A phone runs `git status` in a terminal and stops a dev server |
| **R3** | The phone pass, the terminal key row, the HTML menu and the tree folder picker | Usable on a phone without zooming |
| **R4** | The *Elevated* class with step-up, and the Core's `via` field | A phone answers a confirm bar and an approval card with Face ID each time; a replayed assertion is refused |

## Decided

Mike, 2026-12-15:

1. **Reach.** A paired device can do anything the window can, with extra controls on remote access: unlock and step-up, above.
2. **Terminals** come in R2.
3. **Device expiry.** 30 days, renewed on use.
4. **`tailscale serve`** is run by hand, once. Houston shows the line and doesn't run `tailscale`. *(The default; Mike didn't say otherwise.)*

5. **The control numbers** stand: 15 minutes idle, 8 hours per unlock, 60 seconds per step-up, lockout after 5 failures.

---

<p align="center">
  <a href="README.md">← Decisions</a> ·
  <a href="adr-005-project-hub-built-in.md">ADR-005</a> ·
  <a href="adr-004-core-companion-process.md">ADR-004</a>
</p>
