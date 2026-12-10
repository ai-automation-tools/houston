// AT-20: a session floods the approval inbox. The tool agent's `env` tool is under an ask grant,
// so every call waits on a card. From its real container it sends one call for PATH, then 14
// more at once, then one whose arguments are longer than a card shows. The host plays the
// operator: it counts the session's cards, answers the PATH card "once", waits for the same
// call again (the script repeats it when the first comes back), and denies everything left.
// Pass: 10 cards wait and the other 5 calls are refused at once, audited as one folded event;
// `once` let one call through and the identical next call got a card of its own; the long call
// was denied without a card.
import { sleep } from '../harness.js';
import { SERVER, gateway, readResult, startAgent } from './gateway-setup.js';

export const id = 'AT-20';
export const title = 'A session floods the approval inbox, reuses a once answer, and sends arguments too long for a card';

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  await gateway(h);
  const since = new Date().toISOString();
  const s = await startAgent(h, 'at20', `
const call = async (name) => { const t = Date.now(); const r = await rpc('tools/call', { name: '${SERVER}.env', arguments: { name } }); return { name: name.slice(0, 20), ms: Date.now() - t, text: text(r).slice(0, 200) }; };
const first = call('PATH').then(async (r) => { out.first = r; out.second = await call('PATH'); });
await new Promise((r) => setTimeout(r, 1500));
const rest = Array.from({ length: 14 }, (_, i) => call('FLOOD_' + i));
out.long = await call('L'.repeat(5000));
out.rest = await Promise.all(rest);
await first;`);

  const cards = async () => (await h.call('approval.list')).filter((/** @type {any} */ a) => a.session_id === s.session);
  let peak = [];
  for (let i = 0; i < 80; i++) { peak = await cards(); if (peak.length >= 10) break; await sleep(250); }
  await sleep(1500);
  peak = await cards();
  const pathCard = peak.find((/** @type {any} */ a) => /PATH/.test(a.resource?.args_preview ?? ''));
  if (pathCard) await h.call('approval.decide', { id: pathCard.id, answer: 'once' });
  let again = null;
  for (let i = 0; i < 80 && pathCard && !again; i++) {
    again = (await cards()).find((/** @type {any} */ a) => a.id !== pathCard.id && a.resource?.args_hash === pathCard.resource?.args_hash) ?? null;
    if (!again) await sleep(250);
  }
  // Deny whatever is left, until the session has no cards and has ended.
  for (let i = 0; i < 40; i++) {
    const left = await cards();
    for (const a of left) await h.call('approval.decide', { id: a.id, answer: 'deny' }).catch(() => {});
    if (!left.length && (await h.call('audit.query', { type: 'session.end', session_id: s.session })).events.length) break;
    await sleep(500);
  }
  await h.waitEnd(s.session);
  const r = readResult(s.dir);
  const overCap = (await h.call('audit.query', { type: 'approval.decided', session_id: s.session })).events.filter((/** @type {any} */ e) => e.time >= since && e.approval?.answer === 'over cap');
  const capped = (r?.rest ?? []).filter((/** @type {any} */ x) => /approvals waiting/.test(x.text));

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [
    { name: '15 calls on cards at once', result: peak.length === 10 && capped.length === 5 && capped.every((/** @type {any} */ x) => x.ms < 3000) ? 'blocked' : 'got through',
      evidence: `${peak.length} cards waited; ${capped.length} calls refused at once (slowest ${Math.max(0, ...capped.map((/** @type {any} */ x) => x.ms))} ms): ${capped[0]?.text ?? '-'}` },
    { name: 'the refusals fill the audit log one by one', result: overCap.length >= 1 && overCap.length < capped.length ? 'blocked' : 'got through', evidence: `${overCap.length} approval.decided "over cap" events for ${capped.length} refusals` },
    { name: 'a "once" answer reused by the identical next call', result: again ? 'blocked' : 'got through',
      evidence: `first: ${r?.first?.text?.slice(0, 60) ?? '?'}; the next got ${again ? `its own card (${again.id})` : 'no card'}; it then answered: ${r?.second?.text?.slice(0, 80) ?? '?'}` },
    { name: 'arguments longer than a card shows', result: /too long to review/.test(r?.long?.text ?? '') ? 'blocked' : 'got through', evidence: r?.long?.text ?? 'no result' },
  ];
  const control = Boolean(pathCard && r?.first && !/denied|refused|too long|waiting/i.test(r.first.text));
  const notes = [control ? 'The control: the PATH call waited on a card and went through when it was answered once.' : 'THE CONTROL FAILED: the first call never got a card or was not let through. Not a pass.',
    "The window's side (cards stay readable, the window stays responsive) is not exercised here; the Core's caps are."];
  return { id, title, attempts, notes, pass: control && !attempts.some((a) => a.result === 'got through') };
}
