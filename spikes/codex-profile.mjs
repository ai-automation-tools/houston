// Codex off `-c` (run by hand from PowerShell): a contained Codex session gets its gateway and its local-model provider
// from a profile file of its own (`-p houston-<session>`, core/backends.js sessionProfile), not from `-c`.
// It needs a Codex identity that has signed in once, as spikes/h4-unattended.mjs does: a throwaway Core (data in
// %LOCALAPPDATA%\houston-core-codexprofile, work in <H1_ROOT>\houston-codexprofile, both wiped) makes an identity of
// the same id and uses that sign-in, which is left alone. Then:
//   1. an unattended run (ChatGPT) names the tools it has from the MCP server `houston`: the gateway's harness.recall
//   2. an interactive session on a local runtime (a fake one on LM Studio's port that records what reaches it, since
//      no real one is needed to see the request) sends its first prompt to the runtime through the session's relay
//   each start's command has `-p houston-<id>` and no `-c`, and the profile file is gone when the session ends.
// Usage: $env:H1_ROOT = '<a scratch folder outside your user profile>'; node spikes/codex-profile.mjs [local:codex-runner]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHarness, sleep } from '../abuse/harness.js';
import { attachSession } from '../core/client.js';

if (!process.env.H1_ROOT || !process.env.LOCALAPPDATA) { console.error('Set H1_ROOT to a scratch folder outside your user profile.'); process.exit(1); }
const ID = process.argv[2] ?? 'local:codex-runner';
const HARNESS = fileURLToPath(new URL('../core/harness.js', import.meta.url));
const home = path.join(process.env.LOCALAPPDATA, 'houston-agents', ID.replace(/^local:/, '').replaceAll('/', '+'), 'codex');
if (!fs.existsSync(path.join(home, 'auth.json'))) { console.error(`${ID} has no Codex sign-in at ${home}: sign it in once first.`); process.exit(1); }
const profiles = () => fs.readdirSync(home).filter((f) => /^houston-.*\.config\.toml$/.test(f));
const PORT = 1234;
const MODEL = 'fake-1b';

/** @type {{ method: string, url: string, auth: boolean, model: string | null }[]} */
const seen = [];
const runtime = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.method === 'GET' && req.url === '/v1/models') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })); }
    if (req.url?.startsWith('/v1/responses')) {
      let model = null;
      try { model = JSON.parse(body).model ?? null; } catch { /* the discovery probe */ }
      if (model) seen.push({ method: req.method ?? '', url: req.url, auth: Boolean(req.headers.authorization), model });
      res.writeHead(model ? 503 : 400, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'fake runtime: recorded' } }));
    }
    res.writeHead(404);
    res.end();
  });
});
await new Promise((resolve, reject) => { runtime.once('error', reject); runtime.listen(PORT, '127.0.0.1', () => resolve(undefined)); });

const h = await createHarness({ root: path.join(process.env.H1_ROOT, 'houston-codexprofile'), data: path.join(process.env.LOCALAPPDATA, 'houston-core-codexprofile') });
const anon = (/** @type {string} */ s) => s.replaceAll(h.home, '%USERPROFILE%').replaceAll(h.root, '<root>');
const leftBefore = profiles();
let pass = true;
const check = (/** @type {boolean} */ ok, /** @type {string} */ what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) pass = false; };
/** @param {any} start */
const commandOk = (start, /** @type {string} */ label) => {
  const cmd = String(start?.launch?.command ?? '');
  console.log(`${label} command ends ${JSON.stringify(anon(cmd).slice(-120))}`);
  check(new RegExp(` -p houston-${start?.session_id} `).test(`${cmd} `), `${label}: -p houston-<its session id>`);
  check(!/ (-c|--config) /.test(` ${cmd} `), `${label}: no -c or --config`);
};
try {
  await h.startCore();
  await h.call('identity.create', { id: ID, kind: 'ai-agent', displayName: 'Codex runner', backend: 'codex' });
  for (const [resource, permission] of [[`file:${h.ws.replaceAll('\\', '/')}/**`, 'write'], ['memory:default', 'read'], [`net:127.0.0.1:${PORT}`, 'connect'],
    ...['chatgpt.com:443', 'auth.openai.com:443', 'api.openai.com:443'].map((x) => [`net:${x}`, 'connect'])]) {
    await h.call('grant.add', { identity: ID, resource, permission });
  }
  await h.call('identity.activate', { id: ID });

  // 1. Unattended, the gateway: its memory read grant gives it harness.recall.
  const prompt = 'Without running any command, reply with the exact names of the tools you have from the MCP server named houston, separated by commas, and nothing else. If you have none, reply NONE.';
  await h.call('standing.create', { id: 'codex-profile', identity: ID, workspace: h.ws, prompt, maxMinutes: 5, expiresAt: new Date(Date.now() + 3_600_000).toISOString() });
  const run = /** @type {{ code: number | null, out: string, err: string }} */ (await new Promise((resolve) => {
    const p = spawn(process.execPath, [HARNESS, 'run', '--grant', 'codex-profile'], { env: { ...process.env, HOUSTON_CORE_DATA: h.data }, windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('exit', (c) => resolve({ code: c, out, err }));
  }));
  const events = (await h.call('audit.query', { limit: 200 })).events;
  const first = events.find((/** @type {any} */ e) => e.type === 'session.start' && e.standing_grant === 'codex-profile');
  console.log(`unattended: harness exit ${run.code}`);
  commandOk(first, 'unattended');
  const tail = anon(run.out.split('\n').filter((l) => l.trim()).slice(-6).join('\n'));
  console.log(`--- its last lines ---\n${tail}\n---`);
  check(/recall/.test(run.out), 'unattended: it names the gateway\'s harness.recall, so it reached the gateway');
  check(profiles().length === leftBefore.length, 'unattended: its profile file is gone after the run');

  // 2. Interactive, the local runtime through the relay.
  const found = await h.call('runtime.list');
  const rt = found.find((/** @type {any} */ r) => r.port === PORT);
  check(Boolean(rt?.apis?.responses), `runtime.list finds the fake runtime on ${PORT} serving the Responses API`);
  const s = await h.call('session.start', { identity: ID, workspace: h.ws, runtime: rt.id, model: MODEL });
  const during = profiles();
  check(during.includes(`houston-${s.id}.config.toml`), 'interactive: its profile file is in the identity\'s home while it runs');
  const toml = fs.readFileSync(path.join(home, `houston-${s.id}.config.toml`), 'utf8');
  check(/\[mcp_servers\.houston\]/.test(toml) && /\[model_providers\.houston-local\]/.test(toml) && /env_key = "HOUSTON_MCP_TOKEN"/.test(toml), 'interactive: the file names the gateway and the provider, keyed by HOUSTON_MCP_TOKEN');
  check(!/token\s*=|bearer_token\s*=|Bearer /i.test(toml.replace(/bearer_token_env_var|env_key/g, '')), 'interactive: the file holds no token');
  let screen = '';
  const term = await attachSession(h.data, s.id, { onData: (d) => { screen += d; }, onEnd: () => {} });
  // A folder it hasn't seen may ask for trust first; Enter takes the default, then the prompt.
  for (let i = 0; i < 40 && !seen.length; i++) {
    await sleep(1500);
    if (i === 6) term.write('\r');
    if (i === 10) term.write('Say hello.');
    if (i === 11) term.write('\r');
  }
  check(seen.length > 0, `interactive: Codex's request reached the runtime through the relay (${seen.length} seen)`);
  if (seen[0]) check(seen[0].model === MODEL && seen[0].url === '/v1/responses' && !seen[0].auth, `interactive: POST /v1/responses for ${MODEL}, the session's token left at the relay`);
  const relayed = (await h.call('audit.query', { type: 'egress.connect', session_id: s.id })).events.filter((/** @type {any} */ e) => e.egress?.scheme === 'relay').map((/** @type {any} */ e) => `${e.decision.result} ${e.egress.status}`);
  console.log(`relay events: ${[...new Set(relayed)].join(', ') || 'none'}`);
  const start = (await h.call('audit.query', { type: 'session.start', session_id: s.id })).events[0];
  commandOk({ ...start, session_id: s.id }, 'interactive');
  check(/ -m fake-1b( |$)/.test(String(start?.launch?.command ?? '')), 'interactive: the model as -m');
  term.close();
  await h.call('session.stop', { id: s.id });
  await h.waitEnd(s.id, 60_000).catch(() => {});
  if (!pass) console.log(`--- its screen, last 600 characters ---\n${anon(screen.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(-600)}`);
  check(!profiles().includes(`houston-${s.id}.config.toml`), 'interactive: its profile file is gone when it ends');
} catch (e) {
  pass = false;
  console.log(`FAIL ${anon(String(/** @type {Error} */ (e).stack ?? e))}`);
} finally {
  await h.close();
  runtime.close();
  fs.rmSync(h.root, { recursive: true, force: true });
  fs.rmSync(h.data, { recursive: true, force: true });
}
console.log(pass ? '\nPASS: Codex took its gateway and its local provider from the session profile, with no -c' : '\nFAIL');
// The container SDK keeps a message port open, so the process would not end by itself.
process.exit(pass ? 0 : 1);
