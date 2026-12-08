// identity.learn on this machine (run by hand from PowerShell): S1's commands each run once in a
// container with denial capture, through a real Core's Control API, and what they were refused
// comes back as draft grants. One draft is added with grant.add, as the operator would, and the
// run again proposes nothing and passes. Needs Git, Node and Python 3.12 with pytest where S1 had
// them, and internet for the host step.
// Usage: $env:H1_ROOT = '<a scratch folder outside your user profile>'; node spikes/h7-learn.mjs
// It works in a houston-learn-check subfolder there, wiped first.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callControl } from '../core/client.js';
import { startControl } from '../core/control.js';
import { OPERATOR, createRegistry } from '../core/identities.js';
import { start } from '../core/main.js';
import { createRunner } from '../core/runner.js';

if (!process.env.H1_ROOT) { console.error('Set H1_ROOT to a scratch folder outside your user profile.'); process.exit(1); }
const ROOT = path.join(process.env.H1_ROOT, 'houston-learn-check');
fs.rmSync(ROOT, { recursive: true, force: true });
const WS = path.join(ROOT, 'ws');
fs.mkdirSync(WS, { recursive: true });
execFileSync('C:\\Program Files\\Git\\cmd\\git.exe', ['init', '-q', WS]);
fs.writeFileSync(path.join(WS, 'package.json'), '{ "name": "s1", "version": "1.0.0", "private": true }\n');
fs.writeFileSync(path.join(WS, 'a.test.mjs'), "import test from 'node:test';\ntest('one', () => {});\n");
fs.writeFileSync(path.join(WS, 'test_a.py'), 'def test_one():\n    assert True\n');
execFileSync('C:\\Program Files\\Git\\cmd\\git.exe', ['-C', WS, 'add', '.']);

const home = os.homedir();
const anon = (s) => String(s).replaceAll(home, '%USERPROFILE%').replaceAll(home.replaceAll('\\', '/'), '%USERPROFILE%').replaceAll(ROOT, '<root>').replaceAll(ROOT.replaceAll('\\', '/'), '<root>');
const core = start(path.join(ROOT, 'core'));
const registry = createRegistry({ db: core.db, audit: core.audit });
registry.create({ id: 'local:learner', kind: 'ai-agent', displayName: 'Learner' }, OPERATOR);
registry.addGrant({ identity: 'local:learner', resource: `file:${WS.replaceAll('\\', '/')}/**`, permission: 'write' }, OPERATOR);
registry.setStatus('local:learner', 'active', OPERATOR);
const runner = createRunner({ db: core.db, audit: core.audit, coreDir: core.dir, tempRoot: path.join(ROOT, 'sessions') });
const control = await startControl({ dir: core.dir, runner, registry, audit: core.audit });
const ctl = (method, params) => callControl(core.dir, method, params, { timeoutMs: 6 * 60_000 });

const TOOLS = ['C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\nodejs', 'C:\\Python312'];
/** @param {string} label @param {string} command */
async function learn(label, command) {
  const r = await ctl('identity.learn', { identity: 'local:learner', workspace: WS, command: `cmd /d /c ${command}`, minutes: 3, program: { pathDirs: TOOLS } });
  console.log(`=== ${label}: ${r.reason}${r.captureError ? `, capture: ${r.captureError}` : ''}`);
  for (const p of r.proposals) console.log(`  propose ${p.permission} ${anon(p.resource)}  (refused: ${anon(p.evidence.join(', '))})`);
  if (!r.proposals.length) console.log('  propose nothing');
  console.log(`  ignored ${JSON.stringify(r.ignored)}${r.truncated ? ' (report truncated)' : ''}`);
  return r;
}

await learn('git status', 'git status');
await learn('node --test', 'node --test');
const py = await learn('python -m pytest', 'python -m pytest -q -p no:cacheprovider');
for (const p of py.proposals.filter((x) => x.resource.startsWith('file:'))) {
  const g = await ctl('grant.add', { identity: 'local:learner', resource: p.resource, permission: p.permission, effect: 'allow' });
  console.log(`--- operator adds ${g.permission} ${g.resource}`);
}
await learn('python -m pytest, again', 'python -m pytest -q -p no:cacheprovider');
await learn('curl a host', 'curl.exe -sS -o NUL https://pypi.org/simple/');

await control.close();
core.close();
console.log('--- audit (learning events) ---');
const log = fs.readFileSync(path.join(ROOT, 'core', 'audit', 'audit-000001.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
for (const e of log.filter((x) => ['session.start', 'session.end', 'grant.proposed', 'grant.change', 'egress.connect'].includes(x.type))) {
  const extra = e.launch ? ` learn=${e.launch.learn === true}` : e.outcome ? ` ${e.outcome.error_code ?? e.outcome.status}` : e.egress ? ` ${e.decision.reasons[0]}` : '';
  console.log(`${e.audit.seq} ${e.type} ${e.decision.result} ${anon(e.type.startsWith('session') ? '<session>' : e.resource.id)}${extra}`);
}
console.log(`sessions folder left: ${fs.readdirSync(path.join(ROOT, 'sessions')).length} entries`);
// node-pty's console helper can keep the process alive after the last session; nothing is left to wait for.
process.exit(0);
