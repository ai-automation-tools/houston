// The sidebar's Agents tab: each identity that could run, its lifecycle buttons and its sessions
// (sub-agents under their parent), and the New agent dialog. A panel class whose methods mixin
// (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { STARTERS, lifecycleText, runningCount, startTitle } from './shared/agents.js';
import { IDENTITIES_URL, identityAnchor } from './shared/identities.js';
import { sessionUrl } from './shared/logs.js';
import { askInline, baseName, button, chooseWorkspace, errText, note, q, say, toast } from './sidebar-ui.js';

export class AgentsPanel {
  /**
   * New agent (HOU-UX-001): pick what it runs, a name and a folder; the plan below says in words
   * what it will be able to do; Create makes the identity, its grants and activates it, and starts
   * it when the folder is this workspace's. Main checks everything again.
   */
  async newAgent() {
    const dlg = /** @type {HTMLDialogElement} */ (document.getElementById('new-agent'));
    const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
    const [backend, name, folder, plan, problem, create, starter] = ['new-agent-backend', 'new-agent-name', 'new-agent-folder', 'new-agent-plan', 'new-agent-problem', 'new-agent-create', 'new-agent-starter'].map($);
    // What kind of project: the hosts it needs past the folder and the CLI's own (HOU-PRODUCT-007).
    starter.replaceChildren(...STARTERS.map((s) => new Option(s.label, s.id)));
    let first;
    try { first = await this.api.agents.plan({}); } catch (err) { toast(errText(err), null, { error: true }); return; }
    backend.replaceChildren(new Option('A plain shell (cmd)', ''), ...first.backends.map((/** @type {any} */ b) => {
      const o = new Option(`${b.displayName}${b.installed ? '' : ' (not installed)'}`, b.name);
      o.disabled = !b.installed;
      return o;
    }));
    backend.value = first.backends.find((/** @type {any} */ b) => b.installed)?.name ?? '';
    name.value = '';
    folder.value = first.folder;
    const workspaceFolder = first.folder;
    const draft = () => ({ name: name.value || (backend.selectedOptions[0]?.textContent ?? '').replace(/ \(.*\)$/, ''), folder: folder.value, backend: backend.value, starter: starter.value });
    const refresh = async () => {
      const r = await this.api.agents.plan(draft());
      plan.replaceChildren(...(r.plan?.grants ?? []).map((/** @type {any} */ g) => Object.assign(document.createElement('li'), { textContent: g.words })));
      if (r.plan?.signIn) plan.append(Object.assign(document.createElement('li'), { textContent: `First time: ${r.plan.signIn}` }));
      problem.textContent = r.problem;
      create.disabled = Boolean(r.problem);
      create.textContent = folder.value && folder.value === workspaceFolder ? 'Create and start' : 'Create';
    };
    name.placeholder = draft().name;
    name.oninput = refresh;
    backend.onchange = () => { name.placeholder = draft().name; refresh(); };
    starter.onchange = refresh;
    $('new-agent-pick').onclick = async () => { const f = await this.api.agents.pickFolder(); if (f) { folder.value = f; refresh(); } };
    $('new-agent-close').onclick = $('new-agent-cancel').onclick = () => dlg.close();
    $('new-agent-form').onsubmit = async (/** @type {SubmitEvent} */ e) => {
      e.preventDefault();
      create.disabled = true;
      try {
        const made = await this.api.agents.create(draft());
        dlg.close();
        say(`Made ${made.id}.`);
        await this.loadAgents();
        if (folder.value === workspaceFolder) this.focusTerminal((await this.api.agents.start(made.id)).terminal);
      } catch (err) {
        problem.textContent = errText(err);
        create.disabled = false;
      }
    };
    await refresh();
    dlg.showModal();
    name.focus();
  }

  /**
   * The Agents tab: each identity that could run, what it runs, and its sessions. Start opens a
   * contained session in the workspace's folder as a terminal tab; the Core says yes or why not.
   */
  async loadAgents() {
    const host = this.el.agentsList;
    let info;
    try {
      info = await this.api.agents.info();
    } catch (err) {
      info = { error: errText(err) };
    }
    host.replaceChildren();
    this.el.agentsFolder.textContent = info.folder ? baseName(info.folder) : '';
    this.el.agentsFolder.title = info.folder ? `Sessions start in ${info.folder}` : '';
    if (info.error) { host.append(note(info.error, true)); return; }
    // The list isn't a live region (HOU-UX-007): a change in how many run is said once instead.
    const running = runningCount(info.rows);
    if (this.agentsRunning !== undefined && running !== this.agentsRunning) say(`Agents: ${running} running`);
    this.agentsRunning = running;
    if (!info.rows.length) {
      host.append(note('No agents yet. New agent makes one that may work in one folder, and starts it.'), button('New agent', 'Make an agent identity that may work in one folder', () => this.newAgent()));
      return;
    }
    if (!info.folder) host.append(note('This workspace has no folder, so no session can start here.'), chooseWorkspace());
    /** @param {Promise<unknown>} p */
    const act = (p) => p.catch((err) => toast(errText(err), null, { error: true }));
    const open = (/** @type {Promise<{ terminal: number }>} */ p) => act(p.then((r) => this.focusTerminal(r.terminal)));
    for (const r of /** @type {import('./shared/agents.js').AgentRow[]} */ (info.rows)) {
      const row = document.createElement('div');
      row.className = `row dev-server ${r.sessions.length ? 'ready' : r.canStart ? 'idle' : 'exited'}`;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
      q(row, '.icon').textContent = r.sessions.length ? '●' : r.canStart ? '▷' : '■';
      q(row, '.name').textContent = r.name;
      // Broad access is its own badge, on a draft or suspended row too, not text a `why` replaces (HOU-UX-005).
      if (r.broad) {
        const badge = document.createElement('span');
        badge.className = 'badge broad';
        badge.textContent = 'BROAD ACCESS';
        badge.title = 'Unconfined: it runs on this PC with your own permissions, and nothing contains it';
        q(row, '.name').after(badge);
      }
      q(row, '.sub').textContent = [r.why || r.label, r.overdue ? 'review overdue' : ''].filter(Boolean).join(' · ');
      row.title = [r.id, r.what, r.why, r.signIn && `First time: ${r.signIn}`, `Review: ${r.review}`].filter(Boolean).join('\n');
      if (r.canStart && info.folder) {
        const b = document.createElement('button');
        b.textContent = 'Start';
        b.className = 'primary';
        b.title = startTitle(r, info.folder);
        b.addEventListener('click', () => { b.disabled = true; open(this.api.agents.start(r.id)).finally(() => { b.disabled = false; }); });
        q(row, '.acts').append(b);
      }
      // Lifecycle (H5). The Core checks each move; suspending or retiring ends the identity's sessions.
      // Start and Suspend or Activate stay in sight; Reviewed, Details and the final Retire sit behind … (HOU-UX-005, HOU-UX-006).
      const says = lifecycleText(r);
      const flip = r.status === 'active' ? button('Suspend', says.suspend, () => act(this.api.agents.lifecycle(r.id, 'suspend')))
        : button('Activate', 'Let it start sessions', () => act(this.api.agents.lifecycle(r.id, 'activate')));
      const more = button('…', `More for ${r.name}: Reviewed, Details, Retire`, () => this.agentMenu(r, row, says, act));
      more.setAttribute('aria-haspopup', 'menu');
      for (const b of [flip, more]) b.classList.add('primary');
      q(row, '.acts').append(flip, more);
      host.append(row);
      // Each session, then its sub-agents' under it, deeper ones further in (HOU-AIMCP-011).
      for (const s of r.sessions.flatMap((/** @type {any} */ x) => [{ ...x, depth: 0 }, ...x.children])) {
        const sub = document.createElement('div');
        sub.className = 'row dev-server ready';
        sub.style.paddingLeft = `${26 + 14 * s.depth}px`;
        sub.innerHTML = '<span class="icon">↳</span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
        const ends = s.endsAt ? new Date(s.endsAt).toLocaleTimeString() : '';
        q(sub, '.name').textContent = s.depth ? s.identity.replace(/^local:/, '') : baseName(s.workspace);
        q(sub, '.sub').textContent = s.depth ? `sub-agent${ends ? ` · ends by ${ends}, with its parent` : ''}` : `since ${new Date(s.startedAt).toLocaleTimeString()}`;
        sub.title = [s.id, s.depth ? `sub-agent ${s.identity}, started by session ${s.parent}` : '', s.workspace, `Started ${new Date(s.startedAt).toLocaleString()}`, ends && `Ends by ${new Date(s.endsAt).toLocaleString()} at the latest`].filter(Boolean).join('\n');
        /** @type {[string, () => void][]} */
        const buttons = [[s.shown ? 'Show' : 'Open', () => open(this.api.agents.open(s.id))], ['Timeline', () => this.openUrl(sessionUrl(s.id))], ['Stop', () => act(this.api.agents.stop(s.id))]];
        for (const [label, fn] of buttons) {
          const b = document.createElement('button');
          b.textContent = label;
          b.addEventListener('click', fn);
          q(sub, '.acts').append(b);
        }
        host.append(sub);
      }
    }
  }

  /**
   * An Agents row's … menu. Retire is final, so it asks in a sentence under the row, like Integrations (HOU-UX-013).
   * @param {import('./shared/agents.js').AgentRow} r
   * @param {HTMLElement} row
   * @param {ReturnType<typeof lifecycleText>} says
   * @param {(p: Promise<unknown>) => void} act
   */
  async agentMenu(r, row, says, act) {
    const picked = await this.api.menu([
      { id: 'review', label: `Mark reviewed: due again in 90 days (now: ${r.review})` },
      { id: 'details', label: 'Open in the Identity Center' },
      '-',
      { id: 'retire', label: `Retire… (${says.retire.replace(/^Final: /, '')})` },
    ]);
    if (picked === 'review') act(this.api.agents.lifecycle(r.id, 'review'));
    if (picked === 'details') this.openUrl(`${IDENTITIES_URL}#${identityAnchor(r.id)}`);
    if (picked === 'retire') askInline(row, 'Retire', says.retire, says.retireAsk, () => act(this.api.agents.lifecycle(r.id, 'retire')));
  }
}
