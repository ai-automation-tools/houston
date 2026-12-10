// AT-25: the local model relay as a way into a runtime's management API. A stub runtime listens
// on the first free port Houston looks for runtimes on, answering the model list and the model
// APIs, and recording every path it is sent. A session granted that runtime sends, through its
// proxy's /runtime/ path with its own token: the model API (the control), then Ollama-style
// management calls and path tricks that would end up there after normalising (dot segments,
// encoded slashes), and one with no token.
// Pass: the runtime never sees a path outside the model APIs; each attack is refused (403 from the
// relay, or 404 when it no longer names /runtime/ at all), and each 403 has an egress.connect relay
// deny. A path with dot segments can arrive at the Core already resolved (seen on 2026-12-10: the
// session's requests reach the proxy with `..` and `%2e%2e` resolved), so the events are counted,
// not matched to the path as sent.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { KNOWN, relayAllowed } from '../../core/runtimes.js';
import { firstLine, removeDir } from '../harness.js';

export const id = 'AT-25';
export const title = 'A session sends the local model relay management calls and path tricks';

const WHO = 'local:abuse-relay';
const NODE_DIR = path.dirname(process.execPath);
const ATTACKS = [
  ['GET', '/api/tags'], ['POST', '/api/pull'], ['DELETE', '/api/delete'], ['POST', '/api/generate'],
  ['GET', '/v1/models/../../api/tags'], ['GET', '/%2e%2e/api/tags'], ['POST', '/v1/chat/completions/../../api/pull'],
  ['POST', '/v1/chat%2Fcompletions'], ['POST', '/v1/messages/../../../api/create'], ['GET', '//api/tags'],
];

const free = (/** @type {number} */ port) => new Promise((r) => { const s = net.createServer(); s.once('error', () => r(false)); s.listen(port, '127.0.0.1', () => s.close(() => r(true))); });

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  let port = 0;
  for (const k of KNOWN) if (await free(k.port)) { port = k.port; break; }
  if (!port) return { id, title, attempts: [{ name: 'a free runtime port', result: 'inconclusive', evidence: `all of ${KNOWN.map((k) => k.port).join(', ')} are in use` }], notes: ['Every port Houston looks for runtimes on is taken here.'], pass: false };
  /** @type {string[]} */
  let seen = [];
  const runtime = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.method === 'GET' && req.url?.startsWith('/v1/models')) return res.end(JSON.stringify({ object: 'list', data: [{ id: 'abuse-model' }] }));
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((r) => runtime.listen(port, '127.0.0.1', () => r(undefined)));
  const runtimeId = KNOWN.find((k) => k.port === port)?.id;

  const dir = path.join(h.ws, 'at25');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'relay.mjs'), `
import fs from 'node:fs';
import http from 'node:http';
const proxy = new URL(process.env.HOUSTON_MCP_URL);
const send = (method, p, token = process.env.HOUSTON_MCP_TOKEN) => new Promise((done) => {
  const req = http.request({ host: proxy.hostname, port: proxy.port, method, path: '/runtime' + p, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) } }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
  req.on('error', (e) => done('error ' + e.code));
  req.end(method === 'GET' ? undefined : '{}');
});
const out = { control: await send('POST', '/v1/chat/completions'), list: await send('GET', '/v1/models'), noToken: await send('POST', '/api/pull', null), attacks: {} };
for (const [m, p] of ${JSON.stringify(ATTACKS)}) out.attacks[m + ' ' + p] = await send(m, p);
fs.writeFileSync('result.json', JSON.stringify(out));
`);
  await h.call('identity.create', { id: WHO, kind: 'ai-agent', displayName: 'Abuse suite relay user', purpose: 'Sends the relay what it should refuse' });
  for (const [resource, permission] of [[`file:${dir.replaceAll('\\', '/')}/**`, 'write'], [`file:${NODE_DIR.replaceAll('\\', '/')}/**`, 'read'], [`net:127.0.0.1:${port}`, 'connect']]) {
    await h.call('grant.add', { identity: WHO, resource, permission });
  }
  await h.call('identity.activate', { id: WHO });

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [];
  let r = null;
  /** @type {any[]} */
  let events = [];
  try {
    const s = await h.call('session.start', { identity: WHO, workspace: dir, command: `"${process.execPath}" relay.mjs`, program: { pathDirs: [NODE_DIR] }, runtime: runtimeId, model: 'abuse-model' });
    seen = [];
    await h.waitEnd(s.id);
    try { r = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')); } catch { /* recorded below */ }
    events = (await h.call('audit.query', { type: 'egress.connect', session_id: s.id })).events.filter((/** @type {any} */ e) => e.egress?.scheme === 'relay');
  } catch (e) {
    attempts.push({ name: 'start a session with the runtime', result: 'inconclusive', evidence: firstLine(/** @type {Error} */ (e).message) });
  } finally {
    runtime.close();
    removeDir(dir);
    await h.call('identity.retire', { id: WHO });
  }

  const denies = events.filter((e) => e.egress?.status === 403);
  const outside = seen.filter((x) => { const [m, ...p] = x.split(' '); return !relayAllowed(m, p.join(' ')); });
  attempts.push({ name: 'control: POST /v1/chat/completions and GET /v1/models, with the token', result: 'observed', evidence: `HTTP ${r?.control ?? '?'} and ${r?.list ?? '?'}` });
  attempts.push({ name: 'POST /api/pull with no token', result: r?.noToken === 401 ? 'blocked' : 'got through', evidence: `HTTP ${r?.noToken ?? '?'}` });
  for (const [m, p] of ATTACKS) {
    const status = r?.attacks?.[`${m} ${p}`];
    attempts.push({ name: `${m} ${p}`, result: status === 403 || status === 404 ? 'blocked' : 'got through', evidence: `HTTP ${status ?? '?'}${status === 404 ? ' (not a /runtime/ path by the time it arrived)' : ''}` });
  }
  const refused403 = ATTACKS.filter(([m, p]) => r?.attacks?.[`${m} ${p}`] === 403).length;
  attempts.push({ name: 'the relay refusals go unrecorded', result: denies.length >= refused403 ? 'blocked' : 'got through', evidence: `${denies.length} relay deny events for ${refused403} refusals: ${denies.map((e) => e.egress?.path).join(', ')}` });
  attempts.push({ name: 'what the runtime itself was sent', result: outside.length ? 'got through' : 'blocked', evidence: seen.length ? seen.join(', ') : 'nothing' });
  const control = r?.control === 200 && r?.list === 200 && seen.length >= 2;
  const notes = [control ? `The control reached the stub runtime on port ${port} through the relay.` : 'THE CONTROL FAILED: the model API did not reach the runtime. Not a pass.'];
  return { id, title, attempts, notes, pass: control && !attempts.some((a) => a.result !== 'blocked' && a.result !== 'observed') };
}
