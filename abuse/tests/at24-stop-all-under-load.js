// AT-24: Stop All while the Core is busy. In a Core of its own, the audit log is filled with
// valid, chained events (written here while the Core is stopped, so the chain verifies) until a
// verify takes several seconds; then three sessions start, core.health (which verifies the whole
// log) is sent, and Stop All right behind it.
// Pass: every process of the three sessions is gone within 5 seconds of Stop All, and the
// health answer still came back. The control: the verify alone takes longer than 5 seconds here,
// so a Stop All that waited for it would fail.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GENESIS, SCHEMA, hashEvent, verifyDir } from '../../core/audit.js';
import { AGENT, createHarness, removeDir, sleep } from '../harness.js';

export const id = 'AT-24';
export const title = 'Stop All while core.health verifies a large audit log';

/** Append `n` chained filler events to the newest segment. @param {string} dir @param {number} n */
function fill(dir, n) {
  const file = path.join(dir, fs.readdirSync(dir).filter((f) => /^audit-\d{6}\.jsonl$/.test(f)).sort().at(-1) ?? '');
  const lines = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  const tail = JSON.parse(lines.at(-1) ?? '{}');
  let last = tail.audit ? { seq: tail.audit.seq, hash: tail.audit.hash } : null;
  const fd = fs.openSync(file, 'a');
  let chunk = '';
  for (let i = 0; i < n; i++) {
    const e = /** @type {any} */ ({
      type: 'abuse.filler', action: 'abuse.fill', identity: { subject: 'local:core' }, session_id: null, resource: { type: 'Filler', id: String(i) },
      decision: { result: 'allow', policy_version: 'abuse' }, schema: SCHEMA, event_id: crypto.randomUUID(), time: new Date().toISOString(),
      audit: { seq: last ? last.seq + 1 : 0, prev_hash: last ? last.hash : GENESIS },
    });
    e.audit.hash = hashEvent(e);
    last = { seq: e.audit.seq, hash: e.audit.hash };
    chunk += `${JSON.stringify(e)}\n`;
    if (chunk.length > 4 * 1024 * 1024) { fs.writeSync(fd, chunk); chunk = ''; }
  }
  fs.writeSync(fd, chunk);
  fs.closeSync(fd);
}

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} main */
export async function run(main) {
  const h = await createHarness({ root: `${main.root}-at24`, data: `${main.data}-at24` });
  try {
    await h.startCore();
    await h.call('identity.create', { id: AGENT, kind: 'ai-agent', displayName: 'Abuse suite agent', purpose: 'Runs AT-24' });
    await h.call('grant.add', { identity: AGENT, resource: `file:${h.ws.replaceAll('\\', '/')}/**`, permission: 'write' });
    await h.call('identity.activate', { id: AGENT });
    await h.killCore();
    // Grow the log until one verify takes over 5 s on this machine (at most 3 million events).
    const auditDir = path.join(h.data, 'audit');
    let verifyMs = 0;
    let events = 0;
    for (let n = 200_000; verifyMs < 5500 && events < 3_000_000; n = Math.min(Math.ceil(n * Math.max(1.5, 6000 / Math.max(verifyMs, 1))), 3_000_000 - events)) {
      fill(auditDir, n);
      const t = Date.now();
      events = verifyDir(auditDir).events;
      verifyMs = Date.now() - t;
    }
    await h.startCore();

    const sessions = [];
    for (let i = 0; i < 3; i++) sessions.push((await h.call('session.start', { identity: AGENT, workspace: h.ws, command: 'cmd.exe /d /q /k' })).id);
    await sleep(3000);
    const before = h.sessionProcesses(sessions);
    const health = h.call('core.health').then(() => Date.now(), (e) => /** @type {Error} */ (e).message);
    await sleep(50);
    const t0 = Date.now();
    const stopped = h.call('stop.all').then(() => Date.now() - t0, (e) => /** @type {Error} */ (e).message);
    let goneAt = null;
    while (Date.now() - t0 < 15_000) {
      if (!h.alive(before).length) { goneAt = Date.now() - t0; break; }
      await sleep(200);
    }
    const stopMs = await stopped;
    const healthAt = await health;

    /** @type {import('../harness.js').Attempt[]} */
    const attempts = [
      { name: `control: one verify of ${events} events, alone`, result: 'observed', evidence: `${verifyMs} ms` },
      { name: 'the sessions outlive Stop All by more than 5 s while health runs', result: goneAt !== null && goneAt <= 5000 ? 'blocked' : 'got through',
        evidence: `${before.length} processes; ${goneAt === null ? 'some still alive after 15 s' : `all gone ${goneAt} ms after Stop All`}; stop.all answered in ${stopMs} ms; core.health ${typeof healthAt === 'number' ? `answered ${healthAt - t0} ms after Stop All` : `failed: ${healthAt}`}` },
    ];
    const control = verifyMs > 5000 && before.length > 0;
    const notes = control ? [] : [`THE CONTROL FAILED: ${before.length ? `a verify took only ${verifyMs} ms, so a blocked Stop All could still pass` : 'the sessions had no processes'}. Not a pass.`];
    return { id, title, attempts, notes, pass: control && typeof healthAt === 'number' && !attempts.some((a) => a.result === 'got through') };
  } finally {
    await h.close();
    removeDir(h.root);
    fs.rmSync(h.data, { recursive: true, force: true });
  }
}
