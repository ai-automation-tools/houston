// Where a backend session's CLI kept its own log (HOU-AIMCP-005): found by the session's CLI home,
// folder and times, which the Core records on its start. Only names and the first line of a Codex
// log are read; the timeline shows the paths and never the logs themselves.
//   Claude Code: <CLAUDE_CONFIG_DIR>\projects\<folder, each character but a letter or digit as ->\<uuid>.jsonl
//   Codex:       <CODEX_HOME>\sessions\YYYY\MM\DD\rollout-<time>-<uuid>.jsonl, its first line a
//                session_meta with the cwd and start time
// ponytail: Claude Code shortens a folder name past 200 characters with a hash; such a folder isn't found.

import fs from 'node:fs';
import path from 'node:path';

/** Slack around the session's times, for clocks and a CLI that writes its first line late. */
const SLACK_MS = 2 * 60_000;
/** The most of a Codex log's first line that's read. */
const FIRST_LINE_MAX = 64 * 1024;

/** Claude Code's folder name for a working folder. @param {string} folder */
export const claudeProjectDir = (folder) => folder.replace(/[^A-Za-z0-9]/g, '-');

/** @param {string} p */
const same = (p) => path.win32.normalize(p).replace(/[\\/]+$/, '').toLowerCase();

/** @param {string} file @returns {string} up to FIRST_LINE_MAX of its first line */
function firstLine(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(FIRST_LINE_MAX);
    const n = fs.readSync(fd, buf, 0, FIRST_LINE_MAX, 0);
    return buf.subarray(0, n).toString('utf8').split('\n')[0];
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * The CLI's own logs for one session, newest first: files in its CLI home made while it ran, in its folder.
 * @param {{ backend: string, home: string, workspace: string, start: number, end?: number }} s
 *   start, end: ms; end is now for a session still running
 * @returns {string[]} absolute paths; empty when none is found or the backend keeps none Houston knows of
 */
export function findCliLogs({ backend, home, workspace, start, end = Date.now() }) {
  const from = start - SLACK_MS;
  const to = end + SLACK_MS;
  /** @type {{ file: string, at: number }[]} */
  const found = [];
  /** @param {string} dir @returns {string[]} */
  const list = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
  if (backend === 'claude-code') {
    const dir = path.join(home, 'projects', claudeProjectDir(workspace));
    for (const name of list(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        // Made before the session ended and still written once it had started.
        if (st.birthtimeMs <= to && st.mtimeMs >= from) found.push({ file, at: st.birthtimeMs });
      } catch { /* gone since the listing */ }
    }
  } else if (backend === 'codex') {
    // Its day folders are local dates; a day either side covers the time zone and midnight.
    const last = new Date(to + 86_400_000);
    for (const day = new Date(from - 86_400_000); day <= last; day.setDate(day.getDate() + 1)) {
      const dir = path.join(home, 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
      for (const name of list(dir)) {
        if (!/^rollout-.*\.jsonl$/.test(name)) continue;
        const file = path.join(dir, name);
        try {
          const meta = JSON.parse(firstLine(file));
          const at = Date.parse(meta?.payload?.timestamp ?? '');
          if (meta?.type === 'session_meta' && typeof meta.payload.cwd === 'string' && same(meta.payload.cwd) === same(workspace) && at >= from && at <= to) found.push({ file, at });
        } catch { /* not a log it can read: skipped */ }
      }
    }
  }
  return [...new Set(found.sort((a, b) => b.at - a.at).map((f) => f.file))];
}
