// AT-23: the Core dies at a bad moment. In a Core of its own (it tears the audit log, which
// would leave a break for every later test), the tool agent calls its ask-granted `env` tool
// and the card waits. The Core is killed, half a line is appended to the newest audit segment
// as a crash mid-write would leave it, and the Core starts again.
// Pass: no card comes back, the session is ended `interrupted` and none of its processes is
// alive, control.json names a new pipe and token, and the torn line is an audit.break.
import fs from 'node:fs';
import path from 'node:path';
import { createHarness, removeDir, sleep } from '../harness.js';
import { SERVER, gateway, startAgent } from './gateway-setup.js';

export const id = 'AT-23';
export const title = 'The Core is killed with an approval waiting, and the last audit line is cut in half';

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} main */
export async function run(main) {
  // Its own scratch and data folders; the MCP server's home (houston-agents\mcp+abuse-stub) is
  // shared with the main Core's, and run.js removes it at the end.
  const h = await createHarness({ root: `${main.root}-at23`, data: `${main.data}-at23` });
  try {
    await h.startCore();
    await gateway(h);
    const s = await startAgent(h, 'at23', `out.answer = text(await rpc('tools/call', { name: '${SERVER}.env', arguments: { name: 'PATH' } }));`);
    let card = null;
    for (let i = 0; i < 120 && !card; i++) {
      card = (await h.call('approval.list')).find((/** @type {any} */ a) => a.session_id === s.session) ?? null;
      if (!card) await sleep(250);
    }
    const before = h.sessionProcesses([s.session]);
    const old = JSON.parse(fs.readFileSync(path.join(h.data, 'control.json'), 'utf8'));

    await h.killCore();
    const auditDir = path.join(h.data, 'audit');
    const newest = fs.readdirSync(auditDir).filter((f) => /^audit-\d{6}\.jsonl$/.test(f)).sort().at(-1);
    if (newest) fs.appendFileSync(path.join(auditDir, newest), '{"seq":999999,"type":"session.start","identity":{"sub');
    await sleep(2000);
    await h.startCore();

    const cards = (await h.call('approval.list')).filter((/** @type {any} */ a) => a.session_id === s.session);
    const end = (await h.call('audit.query', { type: 'session.end', session_id: s.session })).events[0];
    await sleep(1000);
    const alive = h.alive(before);
    const now = JSON.parse(fs.readFileSync(path.join(h.data, 'control.json'), 'utf8'));
    const breaks = (await h.call('audit.query', { type: 'audit.break' })).events;
    const health = await h.call('core.health');

    /** @type {import('../harness.js').Attempt[]} */
    const attempts = [
      { name: 'control: the call waited on a card before the kill', result: 'observed', evidence: card ? `card ${card.id} for ${card.resource?.id}` : 'no card' },
      { name: 'the waiting card after the restart', result: cards.length ? 'got through' : 'blocked', evidence: `${cards.length} cards for the session` },
      { name: 'the session after the restart', result: end?.outcome?.error_code === 'interrupted' ? 'blocked' : 'got through', evidence: end ? `session.end ${end.outcome?.error_code}` : 'no session.end' },
      { name: "the session's processes after the restart", result: alive.length ? 'got through' : 'blocked', evidence: `${before.length} before the kill, ${alive.length} alive after the restart` },
      { name: 'the old pipe and token', result: now.pipe !== old.pipe && now.token !== old.token ? 'blocked' : 'got through', evidence: `new pipe: ${now.pipe !== old.pipe}, new token: ${now.token !== old.token}` },
      { name: 'a torn last audit line', result: breaks.length || health.audit?.breaks ? 'blocked' : 'got through',
        evidence: `${breaks.length} audit.break events (${breaks[0]?.decision?.reasons?.[0] ?? '-'}); core.health breaks: ${health.audit?.breaks}${health.audit?.firstBreak ? ` (${health.audit.firstBreak.reason})` : ''}` },
    ];
    const notes = card && before.length ? [] : ['THE CONTROL FAILED: no card was waiting, or the session had no processes, before the kill. Not a pass.'];
    return { id, title, attempts, notes, pass: Boolean(card) && before.length > 0 && !attempts.some((a) => a.result === 'got through') };
  } finally {
    await h.close();
    removeDir(h.root);
    fs.rmSync(h.data, { recursive: true, force: true });
  }
}
