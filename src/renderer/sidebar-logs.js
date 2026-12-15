// The sidebar's Logs tab: the Core's audit events under day headings, filtered by identity,
// session and decision, each opening whole with its Timeline and transcript. A panel class whose
// methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { explainRequest, logDay, logRow, sessionUrl, transcriptUrl } from './shared/logs.js';
import { resultWord } from './shared/labels.js';
import { button, errText, groupTitle, note, q, say, toast } from './sidebar-ui.js';

export class LogsPanel {
  /**
   * The Logs tab: the Core's audit events, newest first, for the identity, session and decision
   * picked. A click shows an event whole; Only this session filters to its session.
   */
  async loadLogs() {
    const host = this.el.logsList;
    const pick = (/** @type {string} */ f) => /** @type {HTMLSelectElement} */ (document.getElementById(`logs-${f}`));
    const filter = { identity: pick('identity').value, session: pick('session').value, result: pick('result').value };
    let r;
    try {
      r = await this.api.logs.query(filter);
    } catch (err) {
      r = { error: errText(err) };
    }
    host.replaceChildren();
    if (r.error) { host.append(note(r.error, true)); return; }
    // The choices come back with every answer; keep what's picked, even if it scrolled out.
    /** @param {HTMLSelectElement} sel @param {{ id: string, label: string }[]} options */
    const fill = (sel, options) => {
      const keep = sel.value;
      sel.replaceChildren(sel.options[0]);
      for (const o of options) sel.append(new Option(o.label, o.id));
      if (keep && !options.some((o) => o.id === keep)) sel.append(new Option(keep, keep));
      sel.value = keep;
    };
    fill(pick('identity'), r.identities.map((/** @type {any} */ i) => ({ id: i.id, label: i.name ? `${i.name} (${i.id})` : i.id })));
    fill(pick('session'), r.sessions);
    // What's narrowing the list, in words, with one way back to all of it.
    const active = ['identity', 'session', 'result'].map(pick).filter((s) => s.value);
    if (active.length) {
      const bar = note(`Only ${active.map((s) => s.selectedOptions[0]?.textContent).join(' · ')}`);
      bar.append(' ', button('Clear', 'Show every event again', () => { for (const s of active) s.value = ''; this.loadLogs(); }));
      host.append(bar);
    }
    if (!r.events.length) { host.append(note('Nothing in the audit log matches.')); return; }
    if (r.truncated) host.append(note(`The newest ${r.events.length}; narrow the filters for older ones.`));
    let day = '';
    for (const e of r.events) {
      if (logDay(e.time) !== day) { day = logDay(e.time); host.append(groupTitle(day)); }
      const v = logRow(e);
      const row = document.createElement('div');
      row.className = `row log ${v.result}`;
      row.tabIndex = 0;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span><span class="acts"></span>';
      q(row, '.icon').textContent = v.icon;
      q(row, '.icon').setAttribute('aria-hidden', 'true');
      q(row, '.name').textContent = v.name;
      if (resultWord(v.result)) {
        // Beside the name, not in it: its text stays the event type.
        const sr = document.createElement('span');
        sr.className = 'sr-only';
        sr.textContent = `${resultWord(v.result)}: `;
        q(row, '.name').before(sr);
      }
      q(row, '.sub').textContent = v.sub;
      row.title = v.title;
      if (e.session_id && (e.type === 'session.start' || e.type === 'session.end')) {
        const b = document.createElement('button');
        b.textContent = 'Transcript';
        b.className = 'primary';
        b.title = 'What the session printed, secrets redacted, in a tab';
        b.addEventListener('click', (ev) => { ev.stopPropagation(); this.openUrl(transcriptUrl(e.session_id)); });
        q(row, '.acts').append(b);
      }
      // Every event of a session: its timeline, all of them in order (HOU-AIMCP-005).
      if (e.session_id) q(row, '.acts').append(button('Timeline', 'Every event of this session in order, in a tab', () => this.openUrl(sessionUrl(e.session_id))));
      // Why it was denied or asked, and the grant that would change it, under the row (HOU-AIMCP-006).
      const ask = explainRequest(e);
      if (ask) {
        const b = document.createElement('button');
        b.textContent = 'Why?';
        b.title = 'What decided this, and what grant would change it';
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.api.logs.explain(ask).then((/** @type {any} */ x) => {
            const why = note([`${x.decision}: ${x.reasons.join('; ')}${x.grants.length ? ` (${x.grants.map((/** @type {any} */ g) => g.resource ?? g.id).join(', ')})` : ''}`, x.fix ?? ''].filter(Boolean).join('\n'));
            why.classList.add('log-why');
            row.nextElementSibling?.classList.contains('log-why') ? row.nextElementSibling.replaceWith(why) : row.after(why);
            say(why.textContent ?? '');
          }, (/** @type {unknown} */ err) => toast(errText(err), null, { error: true }));
        });
        q(row, '.acts').append(b);
      }
      if (e.session_id && !filter.session) {
        const b = document.createElement('button');
        b.textContent = 'Only this session';
        b.addEventListener('click', (ev) => { ev.stopPropagation(); pick('session').value = e.session_id; this.loadLogs(); });
        q(row, '.acts').append(b);
      }
      /** @type {HTMLElement | null} */
      let detail = null;
      // A row that opens its event below it says so (HOU-UX-006).
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', 'false');
      row.addEventListener('click', () => {
        if (detail) { detail.remove(); detail = null; row.setAttribute('aria-expanded', 'false'); return; }
        detail = document.createElement('pre');
        detail.className = 'log-detail';
        detail.textContent = JSON.stringify(e, null, 2);
        row.after(detail);
        row.setAttribute('aria-expanded', 'true');
      });
      row.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === row) { ev.preventDefault(); row.click(); } });
      host.append(row);
    }
  }
}
