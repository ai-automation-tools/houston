// How long the window takes to start (audit 2026-12-09, HOU-PERF-001): milliseconds since the
// process started, the first time each point is reached. A smoke run saves them as
// notes.startup, and app.log gets one `startup` line once all of them are in.
import { performance } from 'node:perf_hooks';
import { appendLog } from './applog.js';

/** In the order a launch reaches them. */
export const POINTS = ['modules', 'whenReady', 'loadURL', 'domReady', 'appInfo', 'hubScan', 'termData'];

/** @type {Record<string, number>} */
export const marks = {};

/** @param {string} name */
export function mark(name) {
  if (name in marks) return;
  marks[name] = Math.round(performance.now());
  if (POINTS.every((p) => p in marks)) appendLog('app.log', `${new Date().toISOString()} startup ${JSON.stringify(marks)}\n`);
}
