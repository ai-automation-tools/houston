// The Integrations tab's logic: the Core's MCP server registrations, vault secret names and agent
// backends, shaped for the window. The Core decides; this says what each row shows and which of
// install, pin, disable and remove it offers. No Node imports: the browser demo loads it too.
//
// The window names a server (and, to pin, the hash of the list it showed) and nothing else.
// Registering a server and setting a secret stay with `npm run ctl`: no command line or secret
// value travels through the window (core/README.md, MCP gateway and Vault).

/**
 * A tool whole, as text for its fold in the Integrations tab: the description and the input
 * schema, which the sidebar's one-line row clips. Shown as text, never as HTML.
 * @param {Tool} tool
 */
export function toolDetail(tool) {
  const schema = tool.inputSchema === undefined ? 'none given' : JSON.stringify(tool.inputSchema, null, 2);
  // A description that changed since the pin shows what it said then, so the review has something to compare (HOU-AIMCP-002).
  const was = tool.was === undefined ? '' : `\n\nWhen you pinned it, the description was:\n${tool.was.trim() || '(no description)'}`;
  return `${tool.description?.trim() || '(no description)'}${was}\n\nInput schema: ${schema}`;
}

/**
 * The change since the pin, in one line: what was added, removed and changed, and any tool that
 * newly says it destroys or reaches the open world. '' when there's nothing to compare.
 * @param {Server['diff']} diff
 */
export function diffSummary(diff) {
  if (!diff) return '';
  const parts = [];
  if (diff.added.length) parts.push(`added ${diff.added.join(', ')}`);
  if (diff.removed.length) parts.push(`removed ${diff.removed.join(', ')}`);
  if (diff.changed.length) parts.push(`changed ${diff.changed.map((c) => `${c.name} (${c.fields.join(', ')})`).join(', ')}`);
  return `${parts.join('; ')}${diff.newHints.length ? `. ⚠ Newly claims: ${diff.newHints.join('; ')}` : ''}`;
}

/**
 * What to confirm before a server first runs outside a container (HOU-SEC-004): a host or http
 * server runs as you, so it can read the Core's control token and drive the Core. Null for a
 * contained one, one already read, and Houston's own (the app itself).
 * @param {Pick<Server, 'name' | 'transport' | 'state' | 'command' | 'url'>} s mcp.get's answer
 * @returns {{ message: string, detail: string } | null}
 */
export function unconfinedInstallWarning(s) {
  if (s.transport === 'container' || s.state !== 'discovered' || s.name === 'houston') return null;
  const what = s.transport === 'http' ? `connects to ${s.url}` : `runs ${s.command} on this PC`;
  return {
    message: `Run ${s.name} outside a container?`,
    detail: `It ${what} with your permissions, not in a container. A program running as you can read the Core's control token and drive the Core: answer approval cards, add grants, stop sessions and prune the audit log. Install it only if you trust it as you would any program you install.`,
  };
}

/** A server's name, as core/gateway.js SERVER_NAME. */
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * @typedef {{ name: string, description?: string, inputSchema?: unknown, was?: string }} Tool
 * @typedef {{ added: string[], removed: string[], changed: { name: string, fields: string[], was?: string, is?: string }[], newHints: string[] }} Diff
 * @typedef {{ name: string, identity: string, transport: 'container' | 'host' | 'http', command: string | null, url?: string,
 *   env: Record<string, string>, pathDirs: string[], state: string, tools: Tool[] | null, toolsHash: string | null, pinnedHash: string | null, diff?: Diff,
 *   flags?: { name: string, flags: string[] }[], unserved?: string[] | null,
 *   lastStart?: { at: string, ok: boolean, ms: number, error?: string }, lastCall?: { at: string, status: string } }} Server
 * @typedef {'install' | 'pin' | 'disable' | 'remove'} Act
 * @typedef {{ act: Act, label: string, title: string }} Action
 * @typedef {{ name: string, state: string, tone: 'ready' | 'idle' | 'exited', icon: string, where: string, sub: string,
 *   runs: string, env: string[], tools: Tool[], showTools: boolean, hash: string | null, actions: Action[] }} ServerRow
 */

/** @param {unknown} name the renderer's; must be a server name */
export function serverName(name) {
  if (typeof name !== 'string' || !NAME.test(name)) throw new Error('That is not an MCP server name.');
  return name;
}

/** A vault secret's name, as core/vault.js NAME. @param {unknown} name the renderer's */
export function secretName(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(name)) throw new Error('That is not a secret name.');
  return name;
}

/** @param {unknown} hash the renderer's; must be a tools hash */
export function toolsHashArg(hash) {
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw new Error('That is not a tool list hash.');
  return hash;
}

/**
 * One row per registration, servers needing a decision first (needs review, then read but not
 * pinned), then by name. A row lists the tools the operator would be pinning; a pinned one
 * shows only how many it serves.
 * @param {Server[]} servers mcp.list's answer
 * @returns {ServerRow[]}
 */
/**
 * A server's last start and call since the Core started (HOU-AIMCP-008), as the row's tail:
 * " · last start 2.1 s ok", " · ⚠ last start failed: <why>", " · last call failed".
 * @param {Pick<Server, 'lastStart' | 'lastCall'>} s
 */
export function healthText(s) {
  const st = s.lastStart;
  if (st && !st.ok) return ` · ⚠ last start failed: ${(st.error ?? 'no reason given').slice(0, 160)}`;
  const parts = [];
  if (st) parts.push(`last start ${(st.ms / 1000).toFixed(1)} s ok`);
  if (s.lastCall && s.lastCall.status !== 'ok') parts.push(`last call ${s.lastCall.status === 'denied' ? 'refused' : 'failed'}`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

export function serverRows(servers) {
  const order = ['needs_review', 'installed', 'discovered', 'pinned', 'disabled'];
  return servers
    .map((s) => {
      const n = s.tools?.length ?? 0;
      const tools = `${n} tool${n === 1 ? '' : 's'}`;
      const http = s.transport === 'http';
      const read = { act: /** @type {Act} */ ('install'), label: s.state === 'discovered' ? 'Install' : 'Read again',
        title: http ? `Connect to ${s.url} and read its tools` : `Run it once ${s.transport === 'host' ? 'on the host' : 'in its container'}, as ${s.identity}, and read its tools` };
      const pin = { act: /** @type {Act} */ ('pin'), label: s.state === 'disabled' ? 'Enable' : `Pin ${tools}`, title: `Serve these ${tools} to sessions whose identities are granted them` };
      const off = { act: /** @type {Act} */ ('disable'), label: 'Disable', title: 'No session gets its tools; calls are refused at once' };
      const remove = { act: /** @type {Act} */ ('remove'), label: 'Remove',
        title: `Take it off the list: calls are refused, its grants go and its identity is suspended. Registered again, it starts fresh${s.name === 'houston' ? "; Houston registers its own again at its next start" : ''}` };
      const by = /** @type {Record<string, { sub: string, tone: ServerRow['tone'], icon: string, actions: Action[] }>} */ ({
        discovered: { sub: 'registered: Install runs it once to read its tools', tone: 'idle', icon: '○', actions: [read, remove] },
        installed: { sub: `${tools} read: pin them to serve sessions`, tone: 'idle', icon: '◐', actions: [pin, read, off, remove] },
        pinned: { sub: `${tools} served`, tone: 'ready', icon: '●', actions: [read, off, remove] },
        needs_review: { sub: `its tools changed since you pinned them${diffSummary(s.diff) ? `: ${diffSummary(s.diff)}` : ` (${tools} now)`}. Review them and pin again; calls are refused until then`, tone: 'exited', icon: '⚠', actions: [pin, off, remove] },
        disabled: { sub: 'disabled', tone: 'exited', icon: '■', actions: s.toolsHash ? [pin, read, remove] : [read, remove] },
      })[s.state] ?? { sub: s.state, tone: 'exited', icon: '?', actions: [remove] };
      // Before a pin, what the gateway flagged in the tools (HOU-AIMCP-002): hidden characters, instruction-like text.
      const flagged = ['installed', 'needs_review'].includes(s.state) && s.flags?.length
        ? ` · ⚠ read before pinning: ${s.flags.map((f) => `${f.name} (${f.flags.join(', ')})`).join('; ')}` : '';
      // What it offers beyond tools that sessions won't see through Houston (HOU-AIMCP-012).
      const unserved = s.unserved?.length ? ` · it also offers ${s.unserved.join(' and ')}, which Houston doesn't serve: sessions get its tools only` : '';
      return {
        name: s.name, state: s.state, tone: s.lastStart?.ok === false && by.tone === 'ready' ? 'exited' : by.tone, icon: by.icon, sub: by.sub + flagged + unserved + healthText(s), actions: by.actions,
        where: http ? 'http · unconfined' : s.transport === 'host' ? 'host · unconfined' : 'contained',
        runs: http ? s.url ?? '' : s.command ?? '',
        env: Object.entries(s.env ?? {}).map(([k, v]) => `${k} = ${v}`),
        tools: (s.tools ?? []).map((t) => { const c = s.diff?.changed.find((x) => x.name === t.name && x.was !== undefined); return c ? { ...t, was: c.was } : t; }), showTools: ['installed', 'needs_review'].includes(s.state), hash: s.toolsHash,
      };
    })
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || a.name.localeCompare(b.name));
}

/**
 * What an inline confirm says before something that can't be undone (HOU-UX-013). The sentence
 * stays under the row until Confirm, Cancel or Esc; there is no timer.
 * @param {{ kind: 'secret', name: string, servers: { name: string, env: string[] }[] } | { kind: 'server', name: string } | { kind: 'standing', id: string }} what
 *   servers: the Integrations rows, to count who names the secret
 */
export function confirmText(what) {
  if (what.kind === 'secret') {
    const users = what.servers.filter((r) => r.env.some((e) => new RegExp(`(^|\\s)secret:${what.name}$`).test(e))).map((r) => r.name);
    const who = users.length
      ? `${users.length === 1 ? '1 server uses it' : `${users.length} servers use it`} (${users.join(', ')}) and will get nothing until it is set again.`
      : 'No server names it.';
    return `Delete the secret "${what.name}" for good? ${who}`;
  }
  if (what.kind === 'server') return `Remove ${what.name}? Calls to it are refused at once, its grants go and its identity is suspended. Registered again, it starts fresh.`;
  return `Revoke ${what.id} for good? No scheduled run starts under it again, and its id stays taken. A run going now carries on.`;
}

/** What pinning allows, said where the tools wait (HOU-UX-013). @param {number} n */
export const pinText = (n) => `Pin lets this server's ${n} tool${n === 1 ? '' : 's'} run for every identity whose grants name it. Read the tools below first.`;

/**
 * @param {{ name: string, created_at: string, updated_at: string, last_used_at: string | null }[]} secrets secret.list's answer: names and dates, never values
 * @param {(iso: string) => string} [date]
 */
export function secretRows(secrets, date = (iso) => new Date(iso).toLocaleDateString()) {
  return secrets.map((s) => ({
    name: s.name,
    sub: `set ${date(s.updated_at)} · ${s.last_used_at ? `last given to a server ${date(s.last_used_at)}` : 'never given to a server'}`,
  }));
}

/** @param {{ name: string, displayName: string, installed: boolean, signIn: string, hosts?: string[] }[]} backends backend.list's answer */
export function backendRows(backends) {
  return backends.map((b) => ({
    name: b.displayName, installed: b.installed, sub: !b.installed ? 'not installed on this machine' : backendCheckText(b.check),
    title: [b.name, b.hosts?.length ? `Reaches ${b.hosts.join(', ')}` : '', b.signIn && `First time: ${b.signIn}`].filter(Boolean).join('\n'),
  }));
}

/**
 * An installed backend's line from its check (backend.check, HOU-AIMCP-003): its version, and whether
 * its CLI still lists the flags Houston starts it with.
 * @param {{ version: string | null, missing: string[], error?: string, checkedAt: string } | null | undefined} c
 */
export function backendCheckText(c) {
  if (!c) return 'installed';
  const v = c.version ? `${c.version} · ` : '';
  if (c.missing.length) return `${v}⚠ no longer lists ${c.missing.join(', ')}: unattended runs are refused until it does`;
  if (c.error) return `${v}installed; its flags weren't checked (${c.error})`;
  return `${v}flags checked ✓`;
}

/** A memory item's id: a UUID (core/memory.js). @param {unknown} id */
export function memoryId(id) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('That is not a memory item id.');
  return id;
}

/** @param {unknown} d the renderer's; approve or reject */
export function memoryDecision(d) {
  if (d !== 'approve' && d !== 'reject') throw new Error('A memory item is approved or rejected.');
  return d;
}

/**
 * The profile's memory (H6): the items waiting for review, oldest first, each with who wrote it
 * and from which session, and how many are approved. Only approved ones reach a session.
 * @param {{ id: string, text: string, state: string, source: { identity: string, session: string | null }, createdAt: string }[]} list memory.list's answer
 */
export function memoryRows(list) {
  const waiting = list.filter((m) => m.state === 'pending').reverse();
  return {
    approved: list.filter((m) => m.state === 'approved').length,
    waiting: waiting.map((m) => ({
      id: m.id, text: m.text.length > 140 ? `${m.text.slice(0, 139)}…` : m.text,
      sub: `from ${m.source.identity} · ${new Date(m.createdAt).toLocaleString()}`,
      title: [m.text, '', `Written by ${m.source.identity}${m.source.session ? ` in session ${m.source.session}` : ''}.`, 'Approve to serve it to this profile\'s sessions that hold a memory read grant; reject to keep it out.'].join('\n'),
    })),
  };
}

/**
 * The local model runtimes answering now (runtime.list, H6): what each serves, and which agent CLI can use it.
 * @param {{ id: string, name: string, port: number, models: string[], apis: Record<string, boolean> }[]} list
 */
export function runtimeRows(list) {
  const NEEDS = /** @type {const} */ ([['Codex', 'responses'], ['Claude Code', 'messages']]);
  return list.map((r) => {
    const can = NEEDS.filter(([, api]) => r.apis[api]).map(([cli]) => cli);
    return {
      id: r.id, name: `${r.name} :${r.port}`,
      sub: `${r.models.length} model${r.models.length === 1 ? '' : 's'} · ${can.length ? `for ${can.join(' and ')}` : 'no agent CLI can use it yet'}`,
      title: [`${r.name} on 127.0.0.1:${r.port}. APIs: ${Object.entries(r.apis).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}.`,
        `Models: ${r.models.slice(0, 30).join(', ')}${r.models.length > 30 ? ', …' : ''}`,
        `A session uses it with session.start runtime=${r.id} model=<model>; its identity needs net:127.0.0.1:${r.port} (connect).`,
        can.length < NEEDS.length ? `${NEEDS.filter(([, api]) => !r.apis[api]).map(([cli, api]) => `${cli} needs the ${api} API`).join('; ')}: a newer ${r.name} may serve it.` : ''].filter(Boolean).join('\n'),
    };
  });
}

/** A standing grant's id, as core/standing.js STANDING_ID. */
const STANDING = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** @param {unknown} id the renderer's; must be a standing grant id */
export function standingId(id) {
  if (typeof id !== 'string' || !STANDING.test(id)) throw new Error('That is not a standing grant id.');
  return id;
}

/**
 * One row per standing grant (H4), ones that won't run first: who it runs as, for how long, until when,
 * and Pause or Resume, and Revoke. Stop All pauses them all, so Resume is how a scheduled run comes back.
 * Revoked ones are left out; making and approving one stays with ctl.
 * @param {{ id: string, identity: string, workspace: string, command: string, maxMinutes: number, expiresAt: string, status: string,
 *   grantsChanged: boolean, changeReason?: string | null, lastRunAt: string | null, running: string | null, containment?: string }[]} list standing.list's answer
 * @param {number} now ms since the epoch
 */
export function standingRows(list, now) {
  return list
    .filter((s) => s.status !== 'revoked')
    .map((s) => {
      const expired = !(Date.parse(s.expiresAt) > now);
      const problem = s.status === 'paused' ? 'paused: no scheduled run starts' : expired ? 'expired' : s.grantsChanged ? `${s.changeReason ?? "its identity's grants changed"}: approve it again (ctl)` : '';
      return {
        id: s.id, problem: Boolean(problem),
        icon: s.running ? '●' : problem ? '⏸' : '⏱',
        tone: /** @type {'ready' | 'idle' | 'exited'} */ (s.running ? 'ready' : problem ? 'exited' : 'idle'),
        sub: problem || `${s.containment === 'unconfined' ? '⚠ unconfined · ' : ''}${s.identity} · up to ${s.maxMinutes} min${s.running ? ' · running now' : ''}`,
        title: [`${s.id}: runs ${s.identity}, unattended, in ${s.workspace}${s.containment === 'unconfined' ? ', unconfined: a broad-access identity, outside any container' : ''}`, s.command, `Budget ${s.maxMinutes} min; expires ${new Date(s.expiresAt).toLocaleString()}`,
          s.lastRunAt ? `Last run ${new Date(s.lastRunAt).toLocaleString()}` : 'Not run yet', `A task runs it with: harness run --grant ${s.id}`].join('\n'),
        actions: [s.status === 'paused'
          ? { act: /** @type {'resume' | 'pause' | 'revoke'} */ ('resume'), label: 'Resume', title: 'Let scheduled runs start again' }
          : { act: /** @type {'resume' | 'pause' | 'revoke'} */ ('pause'), label: 'Pause', title: 'Refuse scheduled runs until resumed; a run going now carries on' },
        { act: /** @type {'resume' | 'pause' | 'revoke'} */ ('revoke'), label: 'Revoke', title: 'For good: no scheduled run starts under it again, and its id stays taken. A run going now carries on' }],
      };
    })
    .sort((a, b) => Number(b.problem) - Number(a.problem) || a.id.localeCompare(b.id));
}
