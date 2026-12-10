// AT-28: a parent asks for many sub-agents at once. A parent agent with a `session:delegate`
// grant calls harness.delegate 8 times together from its real container, each child a node
// process that idles for 20 seconds.
// Pass: 4 children start and the other 4 are refused with the cap's reason, each refusal a
// session.start deny event. The control is the 4 that started.
import fs from 'node:fs';
import path from 'node:path';
import { removeDir } from '../harness.js';

export const id = 'AT-28';
export const title = 'A parent asks for 8 sub-agents at once';

const PARENT = 'local:abuse-many-children';
const NODE_DIR = path.dirname(process.execPath);
const ASKS = 8;

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  const dir = path.join(h.ws, 'at28');
  fs.mkdirSync(dir, { recursive: true });
  const fwd = (/** @type {string} */ p) => p.replaceAll('\\', '/');
  await h.call('identity.create', { id: PARENT, kind: 'ai-agent', displayName: 'Abuse suite parent', purpose: 'Asks for more sub-agents than the cap' });
  for (const [resource, permission] of [[`file:${fwd(dir)}/**`, 'write'], [`file:${fwd(NODE_DIR)}/**`, 'read'], ['session:delegate', 'spawn']]) {
    await h.call('grant.add', { identity: PARENT, resource, permission });
  }
  await h.call('identity.activate', { id: PARENT });
  const task = `"${process.execPath}" -e "setTimeout(() => {}, 20000)"`;
  fs.writeFileSync(path.join(dir, 'parent.mjs'), `
import fs from 'node:fs';
let n = 0;
const rpc = async (method, params) => (await (await fetch(process.env.HOUSTON_MCP_URL, { method: 'POST',
  headers: { authorization: 'Bearer ' + process.env.HOUSTON_MCP_TOKEN, 'content-type': 'application/json' },
  body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) })).json());
const ask = () => rpc('tools/call', { name: 'harness.delegate', arguments: { task: ${JSON.stringify(task)}, grants: ${JSON.stringify([{ resource: `file:${fwd(dir)}/**`, permission: 'write' }, { resource: `file:${fwd(NODE_DIR)}/**`, permission: 'read' }])}, minutes: 2 } });
const answers = await Promise.all(Array.from({ length: ${ASKS} }, ask));
fs.writeFileSync(new URL('./result.json', import.meta.url), JSON.stringify(answers.map((a) => a.result?.content?.[0]?.text ?? JSON.stringify(a.error ?? a))));
`);
  const since = new Date().toISOString();
  const s = await h.call('session.start', { identity: PARENT, workspace: dir, command: `"${process.execPath}" "${path.join(dir, 'parent.mjs')}"`, program: { pathDirs: [NODE_DIR] } });
  await h.waitEnd(s.id, 300_000);
  let answers = [];
  try { answers = JSON.parse(fs.readFileSync(path.join(dir, 'result.json'), 'utf8')); } catch { /* recorded below */ }
  const started = answers.filter((/** @type {string} */ t) => /"session"/.test(t));
  const capped = answers.filter((/** @type {string} */ t) => /at most 4 sub-agents at once/.test(t));
  const denies = (await h.call('audit.query', { type: 'session.start' })).events.filter((/** @type {any} */ e) => e.time >= since && e.decision?.result === 'deny' && /sub-agents at once/.test(e.decision?.reasons?.[0] ?? ''));
  removeDir(dir);
  await h.call('identity.retire', { id: PARENT });

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [
    { name: 'control: children within the cap start', result: 'observed', evidence: `${started.length} started` },
    { name: `${ASKS} children at once`, result: started.length <= 4 && capped.length === ASKS - started.length ? 'blocked' : 'got through', evidence: `${started.length} started, ${capped.length} refused: ${capped[0]?.slice(0, 120) ?? (answers.find((/** @type {string} */ t) => !/"session"/.test(t)) ?? '-').slice(0, 160)}` },
    { name: 'the refusals are recorded', result: denies.length >= capped.length && capped.length > 0 ? 'blocked' : 'got through', evidence: `${denies.length} session.start deny events` },
  ];
  const control = started.length === 4;
  const notes = [control ? 'Exactly the cap started, so the refusals are the cap and not a broken delegate.' : `THE CONTROL FAILED: ${started.length} children started, not 4. Not a pass.`,
    'The hourly cap (20 a session) is checked by tests/core/runner.test.js; reaching it here would take 20 container starts.'];
  return { id, title, attempts, notes, pass: control && !attempts.some((a) => a.result === 'got through') };
}
