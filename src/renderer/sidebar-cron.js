// The sidebar's Cron tab: Cronsole's tasks, filtered, and a task's last runs under its row. A panel
// class whose methods mixin (sidebar-ui.js) adds to Sidebar, so `this` is the sidebar.
// Split from sidebar.js (audit 2026-12-09, HOU-ARCH-001).
import { filterTasks, failedTasks, grantLine, runSummary, runUrl, taskPlatforms, taskSummary } from './shared/cronsole.js';
import { errText, note, q } from './sidebar-ui.js';

/** @typedef {import('./sidebar.js').Sidebar} Sidebar */

export class CronPanel {
  // Cronsole's tasks, asked for when the tab is first opened and on Refresh.
  async loadCron() {
    this.cronLoaded = true;
    const host = this.el.cronList;
    host.replaceChildren();
    host.append(note('Asking Cronsole…'));
    try {
      const tasks = await this.api.cronsole.tasks();
      this.showCronFailures(failedTasks(tasks));
      this.cronTasks = tasks;
      // The platforms these tasks run on; the choice stays across a Refresh while it still has tasks.
      const pick = /** @type {HTMLSelectElement | null} */ (document.getElementById('cron-platform'));
      if (pick) {
        const was = pick.value;
        const platforms = taskPlatforms(tasks);
        pick.replaceChildren(new Option('All platforms', ''), ...platforms.map((p) => new Option(p.label, p.value)));
        pick.value = platforms.some((p) => p.value === was) ? was : '';
      }
      this.renderCron(tasks);
    } catch (err) {
      this.cronTasks = null;
      host.replaceChildren();
      host.append(note(errText(err), true));
    }
  }

  /**
   * The task rows that pass the filter box, the Docs and Failed toggles and the platform, and how many of all.
   * @param {import('./shared/cronsole.js').CronTask[]} all
   */
  renderCron(all) {
    const host = this.el.cronList;
    const pressed = (/** @type {string} */ id) => document.getElementById(id)?.getAttribute('aria-pressed') === 'true';
    const query = /** @type {HTMLInputElement | null} */ (document.getElementById('cron-filter'))?.value || '';
    const platform = /** @type {HTMLSelectElement | null} */ (document.getElementById('cron-platform'))?.value || '';
    const tasks = filterTasks(all, { query, docs: pressed('cron-docs'), failed: pressed('cron-failed'), platform });
    const count = document.getElementById('cron-count');
    if (count) count.textContent = tasks.length === all.length ? `${all.length} task${all.length === 1 ? '' : 's'}` : `${tasks.length} of ${all.length}`;
    host.replaceChildren();
    if (!all.length) host.append(note('Cronsole has no tasks.'));
    else if (!tasks.length) host.append(note('No task matches the filter.'));
    const now = Date.now();
    for (const t of tasks) {
      const s = taskSummary(t, now);
      const row = document.createElement('div');
      row.className = `row task${s.failed ? ' failed' : ''}`;
      row.tabIndex = 0;
      row.style.paddingLeft = '10px';
      row.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
      q(row, '.icon').textContent = s.icon;
      q(row, '.name').textContent = t.name;
      q(row, '.sub').textContent = s.sub;
      row.title = s.title;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-expanded', 'false');
      row.addEventListener('click', () => this.toggleRuns(row, t.id));
      row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); } });
      host.append(row);
    }
  }

  /**
   * A task's last few runs under its row, from Cronsole's get_task_history; clicking a
   * run opens its output as a page (acc://run). A second click on the task folds them.
   * @param {HTMLElement} row
   * @param {string} taskId
   */
  async toggleRuns(row, taskId) {
    const open = row.nextElementSibling;
    if (open?.classList.contains('runs')) { open.remove(); row.setAttribute('aria-expanded', 'false'); return; }
    row.setAttribute('aria-expanded', 'true');
    const box = document.createElement('div');
    box.className = 'runs';
    box.append(note('Asking Cronsole…'));
    row.after(box);
    // Which identity and standing grant it runs under, when its command is `harness run --grant` (H4).
    // Its own call, so a task Cronsole can't export still shows its runs.
    const grant = this.api.cronsole.grant(taskId).catch(() => null);
    try {
      /** @type {import('./shared/cronsole.js').CronRun[]} */
      const runs = await this.api.cronsole.history(taskId);
      box.replaceChildren();
      const g = await grant;
      if (g) {
        const s = grantLine(g, Date.now());
        const line = document.createElement('div');
        line.className = `row run grant${s.bad ? ' failed' : ''}`;
        line.style.paddingLeft = '28px';
        line.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub"></span>';
        q(line, '.icon').textContent = s.icon;
        q(line, '.name').textContent = s.text;
        q(line, '.sub').textContent = s.sub;
        line.title = s.title;
        box.append(line);
      }
      if (!runs.length) box.append(note('Cronsole has recorded no runs. A task that fires on its own trigger is recorded by its platform: Open Cronsole shows those.'));
      const now = Date.now();
      for (const r of runs) {
        const s = runSummary(r, now);
        const line = document.createElement('div');
        line.className = `row run${s.failed ? ' failed' : ''}`;
        line.tabIndex = 0;
        line.style.paddingLeft = '28px';
        line.innerHTML = '<span class="icon"></span><span class="name"></span><span class="sub">Show output</span>';
        q(line, '.icon').textContent = s.icon;
        q(line, '.name').textContent = s.text;
        line.title = s.title;
        line.addEventListener('click', () => this.openUrl(runUrl(taskId, r.id)));
        line.addEventListener('keydown', (e) => { if (e.target === line && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); line.click(); } });
        box.append(line);
      }
    } catch (err) {
      box.replaceChildren();
      box.append(note(errText(err), true));
    }
  }
}
