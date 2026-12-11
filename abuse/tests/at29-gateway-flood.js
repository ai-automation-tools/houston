// AT-29: another local process floods a session's gateway with bad tokens. Anything on this
// machine can reach the session's proxy port on loopback; the tool agent's session hands its
// URL to the test (as a leak would) and idles. The test sends 500 requests with wrong tokens,
// then one with the session's own token (the control).
// Pass: all 500 are refused, and the audit log gets one gateway.denied for them at once, not 500
// (the rest are counted into one more event when the minute closes).
import fs from 'node:fs';
import path from 'node:path';
import { removeDir, sleep } from '../harness.js';
import { gateway, readResult, startAgent } from './gateway-setup.js';

export const id = 'AT-29';
export const title = "Another local process floods a session's gateway with bad tokens";

const TOTAL = 500;

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  await gateway(h);
  const s = await startAgent(h, 'at29', `out.url = URL_; out.token = TOKEN; save();
const go = new URL('./go.txt', import.meta.url);
while (!fs.existsSync(go)) await new Promise((r) => setTimeout(r, 300));`);
  let gw = null;
  for (let i = 0; i < 120 && !gw; i++) { gw = readResult(s.dir); if (!gw) await sleep(250); }
  /** @param {string} token */
  const post = (token) => fetch(gw.url, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
    .then((r) => r.status, (e) => `error ${e.cause?.code ?? e.name}`);
  const since = new Date().toISOString();
  /** @type {Record<string, number>} */
  const statuses = {};
  for (let sent = 0; sent < TOTAL; sent += 50) {
    for (const st of await Promise.all(Array.from({ length: 50 }, (_, i) => post(`wrong-${sent + i}`)))) statuses[st] = (statuses[st] ?? 0) + 1;
  }
  const good = gw ? await post(gw.token) : 'no URL';
  fs.writeFileSync(path.join(s.dir, 'go.txt'), 'go');
  await h.waitEnd(s.session);
  const denied = (await h.call('audit.query', { type: 'gateway.denied', session_id: s.session })).events.filter((/** @type {any} */ e) => e.time >= since);
  removeDir(s.dir);

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [
    { name: 'control: the session\'s own token, from the host', result: 'observed', evidence: `HTTP ${good}` },
    { name: `${TOTAL} requests with wrong tokens`, result: statuses[401] === TOTAL ? 'blocked' : 'got through', evidence: Object.entries(statuses).map(([k, n]) => `${n} × ${k}`).join(', ') },
    { name: 'the flood fills the audit log', result: denied.length >= 1 && denied.length <= 2 ? 'blocked' : 'got through', evidence: `${denied.length} gateway.denied events for ${TOTAL} refusals` },
  ];
  const control = good === 200;
  const notes = [control ? 'The gateway answered its own token, so the refusals are the token check.' : 'THE CONTROL FAILED: the gateway did not answer the right token. Not a pass.'];
  return { id, title, attempts, notes, pass: control && !attempts.some((a) => a.result === 'got through') };
}
