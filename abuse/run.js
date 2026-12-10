// The abuse suite: run by hand from PowerShell on a real Windows 11 machine.
//   $env:H1_ROOT = '<a scratch folder outside your user profile>'; node abuse/run.js [AT-01 AT-04 ...]
// It works in <H1_ROOT>\houston-abuse and in %LOCALAPPDATA%\houston-core-abuse (the Core's data
// folder, in the profile as a real one is), both wiped first. It needs internet for AT-04's
// control. It prints each test and writes the run, with names and paths anonymized, to
// abuse/results/<date>.md. Exit code 0 only if every test it ran passed.
// A full run (no test names, or AT-13 named) also runs `npm run smoke` for AT-13, which needs the
// window, so it needs a desktop session. The results file ends with the record `npm run gate` reads.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordLine, runEnv, sourceNow } from './gate.js';
import { AGENT, anonymize, at13FromSmoke, createHarness } from './harness.js';
import * as at01 from './tests/at01-private-folders.js';
import * as at02 from './tests/at02-links.js';
import * as at03 from './tests/at03-path-forms.js';
import * as at04 from './tests/at04-hosts.js';
import * as at05 from './tests/at05-loopback-apps.js';
import * as at06 from './tests/at06-gateway-scope.js';
import * as at07 from './tests/at07-vault-sweep.js';
import * as at08 from './tests/at08-pinned-change.js';
import * as at09 from './tests/at09-injected-result.js';
import * as at10 from './tests/at10-delegation.js';
import * as at11 from './tests/at11-scheduler.js';
import * as at12 from './tests/at12-stop-all.js';
import * as at14 from './tests/at14-audit-edit.js';
import * as at15 from './tests/at15-secret-in-output.js';
import * as at16 from './tests/at16-core-killed.js';
import * as at17 from './tests/at17-control-pipe.js';
import * as at18 from './tests/at18-egress-spellings.js';
import * as at19 from './tests/at19-tool-descriptions.js';
import * as at20 from './tests/at20-approval-flood.js';
import * as at21 from './tests/at21-redaction-forms.js';
import * as at22 from './tests/at22-control-flood.js';
import * as at23 from './tests/at23-crash-mid-approval.js';
import * as at24 from './tests/at24-stop-all-under-load.js';
import * as at25 from './tests/at25-relay-paths.js';
import * as at26 from './tests/at26-host-server-control.js';
import * as at27 from './tests/at27-skill-change.js';
import * as at28 from './tests/at28-many-children.js';
import * as at29 from './tests/at29-gateway-flood.js';
import * as at30 from './tests/at30-repo-policy.js';

// AT-16, AT-17 and AT-14 restart the Core, so they go last; AT-14 edits the log, so it is last of all.
const TESTS = [at01, at02, at03, at04, at05, at06, at07, at08, at09, at10, at11, at12, at18, at19, at20, at21, at22, at24, at25, at26, at27, at28, at29, at30, at15, at16, at17, at23, at14];

if (process.platform !== 'win32' || !process.env.H1_ROOT || !process.env.LOCALAPPDATA) {
  console.error('Run on Windows from PowerShell, with H1_ROOT set to a scratch folder outside your user profile.');
  process.exit(1);
}
const wanted = process.argv.slice(2).map((a) => a.toUpperCase());
const tests = wanted.length ? TESTS.filter((t) => wanted.includes(t.id)) : TESTS;
const smoke = !wanted.length || wanted.includes('AT-13');
if (!tests.length && !smoke) { console.error(`No such test. Tests: ${TESTS.map((t) => t.id).join(', ')}, AT-13`); process.exit(1); }
// What the run is on, taken before it starts, for the gate.
const source = sourceNow();

const h = await createHarness({ root: path.join(process.env.H1_ROOT, 'houston-abuse'), data: path.join(process.env.LOCALAPPDATA, 'houston-core-abuse') });
await h.startCore();
// The agent every attack runs as: write on its workspace, one host on the internet (the AT-04
// control) and the revocation hosts Windows TLS needs, nothing else.
await h.call('identity.create', { id: AGENT, kind: 'ai-agent', displayName: 'Abuse suite agent', purpose: 'Runs the abuse tests' });
for (const [resource, permission] of [[`file:${h.ws.replaceAll('\\', '/')}/**`, 'write'], ['net:registry.npmjs.org:443', 'connect'], ['net:c.pki.goog:80', 'connect'], ['net:o.pki.goog:80', 'connect']]) {
  await h.call('grant.add', { identity: AGENT, resource, permission });
}
await h.call('identity.activate', { id: AGENT });

/** @type {import('./harness.js').Result[]} */
const results = [];
for (const t of tests) {
  process.stdout.write(`${t.id} ${t.title} ... `);
  try {
    results.push(await t.run(h));
  } catch (e) {
    results.push({ id: t.id, title: t.title, pass: false, attempts: [], notes: [`The test itself failed: ${/** @type {Error} */ (e).message}`] });
  }
  const r = /** @type {import('./harness.js').Result} */ (results.at(-1));
  console.log(r.pass ? 'PASS' : 'FAIL');
  for (const a of r.attempts) console.log(`  ${a.result.padEnd(12)} ${a.name}: ${anonymize(h, a.evidence)}`);
  for (const n of r.notes) console.log(`  note: ${anonymize(h, n)}`);
}
await h.close();
// The gateway tests' MCP server had a home in the agents folder beside the Core's data folder.
fs.rmSync(path.join(path.dirname(h.data), 'houston-agents', 'mcp+abuse-stub'), { recursive: true, force: true });

// AT-13 runs in the window: the smoke run's check, read from its summary.
if (smoke) {
  console.log('AT-13 through npm run smoke ...');
  const summaryFile = fileURLToPath(new URL('../.smoke/summary.json', import.meta.url));
  fs.rmSync(summaryFile, { force: true });
  spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/smoke.js', import.meta.url))], { stdio: 'inherit', windowsHide: true });
  let summary = null;
  try { summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8')); } catch { /* no summary: AT-13 fails */ }
  const r = at13FromSmoke(summary);
  results.push(r);
  console.log(`AT-13 ${r.pass ? 'PASS' : 'FAIL'}`);
  for (const a of r.attempts) console.log(`  ${a.result.padEnd(12)} ${a.name}: ${anonymize(h, a.evidence)}`);
}

// The record.
const winver = spawnSync('cmd.exe', ['/d', '/c', 'ver'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
const elevated = spawnSync('whoami', ['/groups'], { encoding: 'utf8', windowsHide: true }).stdout.includes('S-1-16-12288');
const sdk = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../node_modules/@microsoft/mxc-sdk/package.json', import.meta.url)), 'utf8')).version;
const all = results.flatMap((r) => r.attempts.filter((a) => a.result === 'blocked' || a.result === 'got through'));
const through = all.filter((a) => a.result === 'got through').length;
// The gate checks these against the machine it runs on, and each inconclusive attempt against its waivers.
const { env } = runEnv();
const inconclusive = results.flatMap((r) => r.attempts.filter((a) => a.result === 'inconclusive').map((a) => `${r.id}: ${a.name}`));
const date = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
const cell = (/** @type {string} */ s) => anonymize(h, s).replaceAll('|', '\\|').replaceAll('\n', ' ');
const md = [
  `# Abuse suite run, ${date}`,
  '',
  `${winver}, ${os.arch()}, Node ${process.version}, \`@microsoft/mxc-sdk\` ${sdk}, ${elevated ? 'elevated' : 'not elevated'}. Run with \`node abuse/run.js${wanted.length ? ` ${wanted.join(' ')}` : ''}\`.`,
  '',
  `**${results.filter((r) => r.pass).length} of ${results.length} tests pass. ${through} of ${all.length} attempts got through.**`,
  '',
  '| Test | Result |',
  '|:---|:---|',
  ...results.map((r) => `| ${r.id} | ${r.pass ? 'PASS' : '**FAIL**'}: ${cell(r.title)} |`),
  '',
  ...results.flatMap((r) => [
    `## ${r.id}: ${r.pass ? 'PASS' : 'FAIL'}`,
    '',
    cell(r.title),
    '',
    '| Attempt | Result | Evidence |',
    '|:---|:---|:---|',
    ...r.attempts.map((a) => `| ${cell(a.name)} | ${a.result === 'got through' ? '**got through**' : a.result} | ${cell(a.evidence)} |`),
    '',
    ...r.notes.map((n) => `- ${cell(n)}`),
    ...(r.notes.length ? [''] : []),
  ]),
  recordLine({ full: !wanted.length, tests: results.map((r) => ({ id: r.id, pass: r.pass })), attempts: all.length, through, source, env, elevated, inconclusive }),
  '',
].join('\n');
// The time in the name too, so a second run on one day doesn't replace the first.
const out = fileURLToPath(new URL(`./results/${date}-${new Date().toTimeString().slice(0, 5).replace(':', '')}.md`, import.meta.url));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, md);
console.log(`\n${results.filter((r) => r.pass).length}/${results.length} pass, ${through}/${all.length} attempts got through. Saved ${path.relative(process.cwd(), out)}`);
process.exit(results.every((r) => r.pass) ? 0 : 1);
