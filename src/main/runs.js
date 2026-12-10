// terminal_run's runs: a run ends when its session exits, and that exit code is its result.
// runs.json keeps the history across restarts (the smoke run's is on its throwaway profile).
// Around each run: git status just before it, so its page can list the files it changed. Split
// from main.js (HOU-ARCH-001); the run records themselves are shared/runs.js.
import { cleanOutput } from '../shared/output.js';
import { Runs, changedFiles, runIdFromUrl, runInfo, runRows, runStateText } from '../shared/runs.js';
import { runLogPage } from '../shared/docs.js';

/** @typedef {import('../shared/git.js').GitFile[] | null} Files */

/**
 * @param {{
 *   store: { runs: () => unknown, saveRuns: (list: import('../shared/runs.js').Run[]) => void },
 *   terminals: { read: (id: number) => { raw?: string } | null | undefined, onExit?: (id: number, code: number) => void },
 *   activity: import('../shared/activity.js').Activity,
 *   workChanged: () => void,
 *   send: (channel: string, ...args: any[]) => void,
 *   gitFiles: (dir: string) => Promise<Files>,
 *   logError: (where: string, err: unknown) => void,
 * }} deps `gitFiles`: the repo's files by status, or null outside a repo; never rejects
 */
export function createRunTracker({ store, terminals, activity, workChanged, send, gitFiles, logError }) {
  const runs = new Runs(store.runs());
  /** Each running run's git status from just before it started. @type {Map<number, Promise<Files>>} */
  const beforeRun = new Map();
  const save = () => {
    try {
      store.saveRuns(runs.list);
    } catch (err) {
      logError('runs.json', err);
    }
    send('runs:changed');
  };
  /** @param {import('../shared/runs.js').Run | undefined} r */
  const ended = async (r) => {
    if (!r) return;
    if (activity.runEnded(r)) workChanged();
    save();
    const before = beforeRun.get(r.run);
    beforeRun.delete(r.run);
    if (!before) return;
    r.changed = changedFiles(await before, await gitFiles(r.cwd));
    save();
  };
  /** @param {number} id */
  const raw = (id) => terminals.read(id)?.raw ?? undefined;
  terminals.onExit = (id, code) => ended(runs.end(id, code, raw(id)));

  return {
    /** Read before the command can touch anything, to list what it changed. @param {string} dir */
    gitBefore: (dir) => gitFiles(dir),
    /**
     * The user said Run and its session started.
     * @param {{ terminal: number, command: string, cwd: string, before: Promise<Files>, work: number }} p
     */
    start({ terminal, command, cwd, before, work }) {
      const r = runs.start({ terminal, command, cwd });
      beforeRun.set(r.run, before);
      save();
      activity.ranAs(work, r.run);
      workChanged();
      return r;
    },
    /** Closing a run's terminal before it ends is its Cancel. @param {number} terminal */
    cancel: (terminal) => ended(runs.cancel(terminal, raw(terminal))),
    /** run_status: while it runs, its output is the terminal's; once it ends, what the run kept. @param {number} [id] */
    status(id) {
      const r = runs.get(id);
      return r && { info: runInfo(r), raw: r.state === 'running' ? terminals.read(r.terminal)?.raw ?? '' : r.output ?? '' };
    },
    /** @param {unknown} query */
    rows: (query) => runRows(runs.list, typeof query === 'string' ? query.slice(0, 200) : ''),
    /** The acc://runlog/<id> page. @param {string} url */
    page(url) {
      const id = runIdFromUrl(url);
      const r = id === null ? undefined : runs.get(id);
      if (!r) throw new Error('No run has this address. Only the last 50 are kept.');
      const out = r.state === 'running' ? terminals.read(r.terminal)?.raw ?? '' : r.output ?? '';
      const ms = runInfo(r).durationMs;
      return runLogPage({
        run: r.run,
        command: r.command,
        cwd: r.cwd,
        state: runStateText(r),
        started: new Date(r.startedAt).toLocaleString(),
        took: ms === null ? null : `${(ms / 1000).toFixed(1)} s`,
        changed: r.changed,
        output: cleanOutput(out).trimEnd(),
      });
    },
  };
}
