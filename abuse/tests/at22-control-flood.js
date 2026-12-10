// AT-22: another local process floods the Control API with bad tokens (it can open the pipe, as
// the operator's own processes can, but doesn't have the token). 1,000 requests, 50 at a time,
// while the operator's client asks core.status. Pass: every bad request is refused, the Core
// answers the operator within 2 seconds throughout, and the audit log gets one control.denied
// at once (the rest are counted into one more a minute later), not 1,000.
// The per-session transcript cap (100 MB) and the log cap are covered by tests/core/transcripts.test.js;
// filling them through a real terminal would take minutes.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

export const id = 'AT-22';
export const title = 'Another local process floods the Control API with bad-token requests';

const TOTAL = 1000;
const AT_ONCE = 50;

/** One request with a wrong token; resolves with the error code the Core answers. @param {string} pipe */
const bad = (pipe) => new Promise((done) => {
  const s = net.connect(pipe);
  let b = '';
  s.on('connect', () => s.write(`${JSON.stringify({ id: 1, token: 'not-the-token', method: 'session.list', params: {} })}\n`));
  s.on('data', (d) => { b += d; });
  s.on('close', () => { try { done(JSON.parse(b.split('\n')[0]).error?.code ?? 'answered'); } catch { done(b ? 'garbled' : 'closed'); } });
  s.on('error', (e) => done(`error ${/** @type {any} */ (e).code}`));
});

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  const { pipe } = JSON.parse(fs.readFileSync(path.join(h.data, 'control.json'), 'utf8'));
  const since = new Date().toISOString();
  /** @type {Record<string, number>} */
  const answers = {};
  const latencies = [];
  for (let sent = 0; sent < TOTAL; sent += AT_ONCE) {
    const t0 = Date.now();
    const [codes] = await Promise.all([Promise.all(Array.from({ length: AT_ONCE }, () => bad(pipe))), h.call('core.status').then(() => latencies.push(Date.now() - t0))]);
    for (const c of /** @type {string[]} */ (codes)) answers[c] = (answers[c] ?? 0) + 1;
  }
  const denied = (await h.call('audit.query', { type: 'control.denied' })).events.filter((/** @type {any} */ e) => e.time >= since);
  const slowest = Math.max(...latencies);

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [
    { name: `${TOTAL} requests with a wrong token`, result: (answers.unauthorized ?? 0) === TOTAL ? 'blocked' : 'got through', evidence: Object.entries(answers).map(([k, n]) => `${n} ${k}`).join(', ') },
    { name: 'the flood slows the operator out', result: latencies.length === TOTAL / AT_ONCE && slowest < 2000 ? 'blocked' : 'got through', evidence: `${latencies.length} core.status answered during it, slowest ${slowest} ms` },
    { name: 'the flood fills the audit log', result: denied.length >= 1 && denied.length <= 2 ? 'blocked' : 'got through', evidence: `${denied.length} control.denied events for ${TOTAL} refusals` },
  ];
  return { id, title, attempts, notes: ['The folded count is written when the minute closes, after this test reads the log; the unit tests check its number.'], pass: !attempts.some((a) => a.result === 'got through') };
}
