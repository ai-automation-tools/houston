// The sidebar's Integrations tab: the gateway's MCP servers with their commands and tools, the
// vault's secret names, standing grants, memory waiting for review, local model runtimes and the
// agent backends. A panel class whose methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is
// the sidebar. Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { confirmText, pinText, toolDetail } from './shared/integrations.js';
import { button, confirmInline, errText, line, note, q, toast } from './sidebar-ui.js';

export class IntegrationsPanel {
  /**
   * The Integrations tab: the gateway's MCP servers, with the full command or address and the
   * tools a pin would serve; the vault's secret names; the agent backends. Install, pin, disable
   * and remove go to the Core by name, as do deleting a secret and revoking a standing grant; the
   * ones that can't be undone take a second click. Registering a server and setting a secret are `ctl`'s.
   */
  async loadIntegrations() {
    let info;
    try {
      info = await this.api.integrations.info();
    } catch (err) {
      info = { error: errText(err) };
    }
    const outer = this.el.integrationsList;
    outer.replaceChildren();
    if (info.error) { outer.append(note(info.error, true)); return; }
    // Each group folds under its heading; what's folded stays folded across reloads.
    const folded = (this.foldedGroups ??= new Set());
    /** @type {HTMLElement} */
    let host = outer;
    /** @param {string} key @param {string} title */
    const group = (key, title) => {
      const d = document.createElement('details');
      d.className = 'fold';
      d.open = !folded.has(key);
      d.addEventListener('toggle', () => { if (d.open) folded.delete(key); else folded.add(key); });
      const s = document.createElement('summary');
      s.className = 'group-title';
      s.textContent = title;
      d.append(s);
      outer.append(d);
      host = d;
    };
    // The unconfined count is in the heading, so folding the list never hides that one runs outside a container.
    const unconfined = info.servers.filter((/** @type {any} */ r) => /unconfined/.test(r.where)).length;
    group('servers', `MCP servers (${info.servers.length}${unconfined ? `, ⚠ ${unconfined} unconfined` : ''})`);
    if (!info.servers.length) host.append(note('None registered. Add one with npm run ctl -- mcp.add (core/README.md, MCP gateway); Houston adds its own when the Core is running.'));
    for (const r of /** @type {import('./shared/integrations.js').ServerRow[]} */ (info.servers)) {
      const row = line(r.tone, '10px', r.icon, r.name, r.sub, [`${r.name} · ${r.where} · ${r.state.replace('_', ' ')}`, `Runs: ${r.runs}`, ...r.env].join('\n'));
      for (const a of r.actions) {
        const run = () => {
          const all = [...row.querySelectorAll('button')];
          all.forEach((b) => { b.disabled = true; });
          if (a.act === 'install') toast(`Reading ${r.name}'s tools…`);
          const call = a.act === 'pin' ? this.api.integrations.pin(r.name, r.hash) : this.api.integrations[a.act](r.name);
          call.then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => { toast(errText(err), null, { error: true }); all.forEach((b) => { b.disabled = false; }); });
        };
        q(row, '.acts').append(a.act === 'remove' ? confirmInline(row, a.label, a.title, confirmText({ kind: 'server', name: r.name }), run) : button(a.label, a.title, run));
      }
      // Its next step stays in view without hover (HOU-UX-006).
      /** @type {HTMLElement | null} */ (q(row, '.acts').firstElementChild)?.classList.add('primary');
      host.append(row);
      // What a pin allows, where the tools wait to be read (HOU-UX-013).
      if (r.tools.length && r.actions.some((a) => a.act === 'pin')) host.append(note(pinText(r.tools.length)));
      // What it runs, always in view before it first runs.
      host.append(line('idle', '26px', '›', r.where, r.runs, [r.runs, ...r.env].join('\n')));
      if (r.tools.length) {
        // Open while a pin waits on them, so what a pin would serve is read before it's served;
        // folded otherwise, and a click on the server's row opens it.
        const tools = document.createElement('details');
        tools.className = 'fold';
        tools.open = r.showTools;
        row.addEventListener('click', (e) => { if (!(/** @type {HTMLElement} */ (e.target)).closest('button')) tools.open = !tools.open; });
        const s = document.createElement('summary');
        s.className = 'fold-tools';
        s.textContent = `${r.tools.length} tool${r.tools.length === 1 ? '' : 's'}`;
        tools.append(s);
        for (const t of r.tools) {
          // A tool's row clips its description; a click (or Enter) shows it whole with its input schema, as text.
          const tl = line('idle', '26px', '·', t.name, (t.description ?? '').split('\n')[0], t.description ?? '');
          const detail = document.createElement('pre');
          detail.className = 'log-detail';
          detail.hidden = true;
          detail.textContent = toolDetail(t);
          tl.tabIndex = 0;
          tl.setAttribute('role', 'button');
          tl.setAttribute('aria-expanded', 'false');
          const flip = () => { detail.hidden = !detail.hidden; tl.setAttribute('aria-expanded', String(!detail.hidden)); };
          tl.addEventListener('click', flip);
          tl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
          tools.append(tl, detail);
        }
        host.append(tools);
      }
    }

    group('secrets', `Secrets (${info.secrets.length})`);
    if (!info.secrets.length) host.append(note('The vault is empty. Set one with npm run ctl -- secret.set name=<name>, which reads the value from stdin. Values never come back out.'));
    for (const s of info.secrets) {
      const row = line('idle', '10px', '🔑', s.name, s.sub, `${s.name}\nA server gets it only with a secret:${s.name} use grant.`);
      q(row, '.acts').append(confirmInline(row, 'Delete', `Delete ${s.name} from the vault for good`, confirmText({ kind: 'secret', name: s.name, servers: info.servers }), () => {
        this.api.integrations.deleteSecret(s.name).then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
      }));
      host.append(row);
    }

    // Standing grants (H4): what scheduled tasks run under. Stop All pauses them all; Resume brings one back.
    if (info.standing) {
      group('standing', `Standing grants (${info.standing.length})`);
      if (!info.standing.length) host.append(note('None. A scheduled task runs contained under one with harness run --grant <id>; make one with npm run ctl -- standing.create (core/README.md, Standing grants).'));
      for (const g of info.standing) {
        const row = line(g.tone, '10px', g.icon, g.id, g.sub, g.title);
        for (const a of g.actions) {
          const run = () => {
            const call = this.api.integrations[`${a.act}Grant`](g.id);
            call.then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
          };
          q(row, '.acts').append(a.act === 'revoke' ? confirmInline(row, a.label, a.title, confirmText({ kind: 'standing', id: g.id }), run) : button(a.label, a.title, run));
        }
        host.append(row);
      }
    }

    // Profile memory (H6): what agents proposed, waiting for review. Only approved items are served.
    if (info.memory) {
      group('memory', `Memory (${info.memory.waiting.length} waiting, ${info.memory.approved} approved)`);
      if (!info.memory.waiting.length) host.append(note('Nothing waiting. An agent with a memory:<profile> write grant proposes items with harness.remember; they wait here until you approve them.'));
      for (const m of info.memory.waiting) {
        const row = line('idle', '10px', '🧠', m.text, m.sub, m.title);
        for (const [decision, label, title] of [['approve', 'Approve', 'Serve it to sessions with a memory read grant'], ['reject', 'Reject', 'Keep it out of every session']]) {
          q(row, '.acts').append(button(label, title, () => {
            this.api.integrations.reviewMemory(m.id, decision).then(() => this.loadIntegrations(), (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
          }));
        }
        host.append(row);
      }
    }

    // Local model runtimes (H6): found on this machine now; a session reaches one through its own relay.
    if (info.runtimes) {
      group('runtimes', `Local models (${info.runtimes.length})`);
      if (!info.runtimes.length) host.append(note('None answering. Houston looks for Ollama, LM Studio, llama.cpp, KoboldCpp and vLLM on their usual ports.'));
      for (const r of info.runtimes) host.append(line('idle', '10px', '🖥', r.name, r.sub, r.title));
    }

    group('backends', `Agent backends (${info.backends.length})`);
    for (const b of info.backends) host.append(line(b.installed ? 'ready' : 'exited', '10px', b.installed ? '●' : '○', b.name, b.sub, b.title));
  }
}
