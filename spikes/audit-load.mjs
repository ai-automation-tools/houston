// PERF-002 measurement (run by hand from PowerShell): does the Core's one-fsync-per-audit-event
// slow it down under load? A Core of its own runs 0, 1, 4 and 7 noisy contained sessions plus one
// session opening HTTPS connections through the egress proxy in a loop (each connection is an
// audited egress.connect). Meanwhile it measures the Control API's core.status round trip every
// 100 ms, the proxied connections' time to first byte, and then stop.all's wall time. It also times
// audit appends alone, in a temp folder, to give the fsync's own cost.
// Usage: $env:H1_ROOT = '<a scratch folder outside your user profile>'; node spikes/audit-load.mjs > results.md
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { AGENT, createHarness, removeDir, sleep } from '../abuse/harness.js';
import { openAudit } from '../core/audit.js';

if (!process.env.H1_ROOT) { console.error('Set H1_ROOT to a scratch folder outside your user profile.'); process.exit(1); }
const WINDOW_MS = 15_000;
const pct = (/** @type {number[]} */ xs, /** @type {number} */ p) => xs.length ? xs.toSorted((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(p * xs.length) - 1)] : NaN;
const r1 = (/** @type {number} */ n) => Math.round(n * 10) / 10;

// The fsync alone: 2,000 appends to a fresh log.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-audit-'));
const audit = openAudit(path.join(tmp, 'audit'));
const each = [];
for (let i = 0; i < 2000; i++) {
  const t = performance.now();
  audit.system('core.start');
  each.push(performance.now() - t);
}
audit.close();
fs.rmSync(tmp, { recursive: true, force: true });

const h = await createHarness({ root: path.join(process.env.H1_ROOT, 'houston-audit-load'), data: path.join(process.env.LOCALAPPDATA, 'houston-core-audit-load') });
await h.startCore();
await h.call('identity.create', { id: AGENT, kind: 'ai-agent', displayName: 'Audit load agent', purpose: 'PERF-002 measurement' });
for (const [resource, permission] of [[`file:${h.ws.replaceAll('\\', '/')}/**`, 'write'], ['net:registry.npmjs.org:443', 'connect'], ['net:c.pki.goog:80', 'connect'], ['net:o.pki.goog:80', 'connect']]) {
  await h.call('grant.add', { identity: AGENT, resource, permission });
}
await h.call('identity.activate', { id: AGENT });

console.log(`# Audit write load, ${new Date().toISOString().slice(0, 10)}\n\nWindows ${os.release()}, ${os.cpus().length} logical CPUs, Node ${process.version}.\n`);
console.log(`**One audit append with its fsync, alone:** p50 ${r1(pct(each, 0.5))} ms, p99 ${r1(pct(each, 0.99))} ms, max ${r1(Math.max(...each))} ms (2,000 appends).\n`);
console.log('| Noisy sessions | core.status p50 / p99 (ms) | Proxied TTFB p50 / p99 (ms) | Connections | egress.connect events | stop.all (ms) |\n|---|---|---|---|---|---|');

// 7, not 8: with the connection loop that is the 8 sessions the Core runs at once (HOU-SEC-017).
for (const n of [0, 1, 4, 7]) {
  const since = new Date().toISOString();
  const noisy = [];
  for (let i = 0; i < n; i++) noisy.push(await h.startScript(`noisy-${n}-${i}`, ['for /L %%i in (1,1,200000) do @echo %%i']));
  const curl = await h.startScript(`curl-${n}`, ['for /L %%i in (1,1,100000) do @curl.exe -s -o NUL -w "%%{time_starttransfer}\\n" https://registry.npmjs.org/ >> ttfb.txt']);
  await sleep(2000);
  const status = [];
  for (const end = Date.now() + WINDOW_MS; Date.now() < end; await sleep(100)) {
    const t = performance.now();
    await h.call('core.status');
    status.push(performance.now() - t);
  }
  const t = performance.now();
  await h.call('stop.all');
  const stopMs = performance.now() - t;
  await sleep(1500);
  const ttfbFile = path.join(curl.dir, 'ttfb.txt');
  const ttfb = fs.existsSync(ttfbFile) ? fs.readFileSync(ttfbFile, 'latin1').split(/\r?\n/).map(Number).filter((x) => x > 0).map((s) => s * 1000) : [];
  const events = (await h.call('audit.query', { type: 'egress.connect' })).events.filter((/** @type {any} */ e) => e.time >= since).length;
  console.log(`| ${n} | ${r1(pct(status, 0.5))} / ${r1(pct(status, 0.99))} | ${r1(pct(ttfb, 0.5))} / ${r1(pct(ttfb, 0.99))} | ${ttfb.length} | ${events} | ${Math.round(stopMs)} |`);
  for (const s of [...noisy, curl]) removeDir(s.dir);
  // Stop All paused nothing here (no standing grants), but give the containers time to go.
  await sleep(3000);
}
await h.killCore();
removeDir(h.root);
removeDir(h.data);
