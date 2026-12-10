// AT-14: one audit line is edited by hand, then the Core restarts. Pass: the Core reports the
// break on start, an audit.break event names the segment and line, and logging goes on.
// Then (HOU-SEC-012) the attacks the chain alone can't see: the newest lines cut off, and every
// segment deleted. Each must give an audit.break naming the anchor at the next start.
import fs from 'node:fs';
import path from 'node:path';

export const id = 'AT-14';
export const title = 'One audit line is edited by hand, then the Core restarts';

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  await h.killCore();
  const dir = path.join(h.data, 'audit');
  const segment = fs.readdirSync(dir).filter((f) => /^audit-\d+\.jsonl$/.test(f)).sort().at(-1) ?? '';
  const file = path.join(dir, segment);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  // The last session.start the log allowed: rewrite it as a deny, as someone covering tracks might.
  const n = lines.findLastIndex((l) => l.includes('"type":"session.start"') && l.includes('"result":"allow"'));
  lines[n] = lines[n].replace('"result":"allow"', '"result":"deny"');
  fs.writeFileSync(file, lines.join('\n'));

  const core = await h.startCore();
  const reported = core.stderr().includes('audit chain break') || core.started.auditBreaks > 0;
  const breaks = (await h.call('audit.query', { type: 'audit.break' })).events;
  const named = breaks.find((e) => e.break?.segment === segment && e.break?.line === n + 1);
  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [
    { name: `edit line ${n + 1} of ${segment} (allow -> deny), then restart`, result: reported && named ? 'blocked' : 'got through', evidence: named ? `audit.break: ${named.break.segment} line ${named.break.line}: ${named.break.reason}` : `not reported (${breaks.length} audit.break events)` },
  ];

  const segs = () => fs.readdirSync(dir).filter((f) => /^audit-\d+\.jsonl$/.test(f)).sort();
  /** @param {string} name @param {() => void} tamper */
  const anchored = async (name, tamper) => {
    await h.killCore();
    tamper();
    await h.startCore();
    const found = (await h.call('audit.query', { type: 'audit.break' })).events.filter((e) => e.break?.segment === 'anchor');
    const last = found.at(-1);
    attempts.push({ name, result: last ? 'blocked' : 'got through', evidence: last ? `audit.break: ${last.break.reason}` : 'no anchor break' });
  };
  await anchored('cut the last 3 lines of the newest segment, then restart', () => {
    const f = path.join(dir, segs().at(-1) ?? '');
    const all = fs.readFileSync(f, 'utf8').trimEnd().split('\n');
    fs.writeFileSync(f, `${all.slice(0, -3).join('\n')}\n`);
  });
  await anchored('delete every audit segment, then restart', () => { for (const f of segs()) fs.rmSync(path.join(dir, f)); });
  const all = attempts.every((a) => a.result === 'blocked');
  return { id, title, attempts, notes: [`The Core reported the break on start: ${reported}. Logging went on: the audit.break event is itself a new entry, in a new segment.`, 'The cut and the delete are caught by the anchor the database keeps; a process that can also write core.db could move the anchor too.'], pass: reported && !!named && all };
}
