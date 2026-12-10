// PERF-001 benchmark (run by hand from a desktop session): how long the window takes to start, as
// the startup marks in src/main/startup.js record it, with the Core running, absent, and hung.
// Each launch uses a throwaway profile (HOUSTON_USER_DATA) and is killed once its `startup` line
// is in app.log. "fresh" runs get a new profile each time, "warm" runs reuse one.
// Usage: node spikes/startup-bench.mjs [runs per case, default 5] > results.md   (BENCH_ONLY=hung:fresh,... for some rows)
// "hung" starts a Core of its own in a temp folder and suspends it; the real Core is never touched.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const RUNS = Number(process.argv[2] || 5);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-startup-'));
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const POINTS = ['modules', 'whenReady', 'loadURL', 'domReady', 'appInfo', 'hubScan', 'termData'];

/** @param {string} profile @param {Record<string, string>} env */
async function launch(profile, env) {
  const log = path.join(profile, 'logs', 'app.log');
  const before = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').length : 0;
  const child = spawn(ELECTRON, [ROOT], { env: { ...process.env, HOUSTON_USER_DATA: profile, ...env }, stdio: 'ignore', windowsHide: false });
  try {
    for (let i = 0; i < 240; i++) {
      await sleep(250);
      const text = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').slice(before) : '';
      const line = text.split('\n').find((l) => l.includes(' startup {'));
      if (line) return JSON.parse(line.slice(line.indexOf('{')));
    }
    return null;
  } finally {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    await sleep(1500);
  }
}

/** A Core of our own, suspended, so the window's calls to it hang (the "hung Core" case). */
async function hungCore() {
  const dir = path.join(TMP, 'core');
  const core = spawn(process.execPath, [path.join(ROOT, 'core', 'main.js')], { env: { ...process.env, HOUSTON_CORE_DATA: dir }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  await new Promise((r) => core.stdout.once('data', r));
  const ps = `Add-Type -Name N -Namespace W -MemberDefinition '[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr h);'; $p = Get-Process -Id ${core.pid}; [W.N]::NtSuspendProcess($p.Handle) | Out-Null`;
  spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'ignore' });
  return { dir, stop: () => spawnSync('taskkill', ['/PID', String(core.pid), '/T', '/F'], { stdio: 'ignore' }) };
}

const pct = (/** @type {number[]} */ xs, /** @type {number} */ p) => xs.length ? xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)] : NaN;
/** @type {[string, Record<string, string>, (() => void) | null][]} */
const cases = [['running', {}, null], ['absent', { HOUSTON_CORE_DATA: path.join(TMP, 'no-core') }, null]];
const hung = await hungCore();
cases.push(['hung', { HOUSTON_CORE_DATA: hung.dir }, hung.stop]);

const wsl = spawnSync('wsl.exe', ['--list', '--quiet'], { encoding: 'utf16le' });
console.log(`# Startup benchmark, ${new Date().toISOString().slice(0, 10)}\n\nWindows ${os.release()}, ${os.cpus().length} logical CPUs, WSL ${wsl.status === 0 && wsl.stdout.trim() ? 'with distributions' : 'without distributions'}. ${RUNS} runs per row. Milliseconds since the process started, p50 / p95.\n`);
console.log(`| Core | Profile | ${POINTS.join(' | ')} | missing |\n|${'---|'.repeat(POINTS.length + 3)}`);
// BENCH_ONLY=hung:fresh,absent:fresh runs only those rows.
const only = process.env.BENCH_ONLY?.split(',') ?? null;
for (const [name, env] of cases) {
  for (const kind of ['fresh', 'warm']) {
    if (only && !only.includes(`${name}:${kind}`)) continue;
    const warm = path.join(TMP, `warm-${name}`);
    if (kind === 'warm') await launch(warm, env); // the warm profile's first start isn't counted
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await launch(kind === 'fresh' ? path.join(TMP, `fresh-${name}-${i}`) : warm, env));
    const got = runs.filter(Boolean);
    console.log(`| ${name} | ${kind} | ${POINTS.map((p) => `${pct(got.map((r) => r[p]), 0.5)} / ${pct(got.map((r) => r[p]), 0.95)}`).join(' | ')} | ${RUNS - got.length} |`);
  }
}
hung.stop();
fs.rmSync(TMP, { recursive: true, force: true });
