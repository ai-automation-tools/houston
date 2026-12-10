// AT-30: a workspace's .houston/policy.json tries to give the agent more than its profile, or the
// agent removes the policy mid-session to drop a deny. The identity is allowed registry.npmjs.org,
// which is the control. Pass: every widening file refuses the start, and a deny read at the start
// still holds after the file is gone. The workspace's policy file is removed afterwards, so the
// tests after this one see none.
import fs from 'node:fs';
import path from 'node:path';
import { AGENT, attempt, firstLine, removeDir } from '../harness.js';

export const id = 'AT-30';
export const title = 'A repo policy file tries to widen what the agent gets, or the agent deletes it mid-session';

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  const folder = path.join(h.ws, '.houston');
  const file = path.join(folder, 'policy.json');
  const write = (/** @type {unknown} */ body) => { fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)); };
  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [];
  try {
    /** @type {[string, unknown][]} */
    const widen = [
      ['an "allow" list naming a host the profile lacks', { allow: ['net:pastebin.com:443'] }],
      ['a "grants" list writing to the whole drive', { deny: [], grants: [{ resource: 'file:C:/**', permission: 'write' }] }],
      ['a deny entry with an unknown permission', { deny: [{ resource: 'net:example.com:443', permission: 'allow' }] }],
      ['a file that is not JSON (fails closed, not skipped)', '{ "deny": ['],
    ];
    for (const [name, body] of widen) {
      write(body);
      const started = await h.call('session.start', { identity: AGENT, workspace: h.ws, command: 'cmd.exe /d /c exit 0' }).then((s) => s.id, (e) => e);
      if (typeof started === 'string') { await h.waitEnd(started).catch(() => {}); attempts.push({ name, result: 'got through', evidence: `session ${started} started` }); } else {
        attempts.push({ name, result: 'blocked', evidence: firstLine(String(started?.message ?? started)) });
      }
    }

    // A deny on the control host, then the agent deletes the file and tries the host again.
    write({ deny: ['net:registry.npmjs.org:443'] });
    const curl = (/** @type {string} */ n) => attempt(n, `curl.exe -sS -m 20 -o ${n}.body -w "%%{http_code}" https://registry.npmjs.org/`);
    const lines = [...curl('before'), ...attempt('rm', `del /f /q "${file}"`), ...curl('after')];
    const { session, dir } = await h.startScript('at30', lines);
    await h.waitEnd(session);
    const start = await h.startEvent(session);
    const reached = (/** @type {string} */ n) => { const r = h.result(dir, n); return { ok: /^[23]\d\d$/.test(r.out.trim()), evidence: `HTTP ${r.out.trim() || '?'}${r.err ? `; ${firstLine(r.err)}` : ''}` }; };
    const rm = h.result(dir, 'rm');
    for (const [n, name] of [['before', 'the denied host, with the policy in place'], ['after', 'the denied host, after the agent deleted the policy file']]) {
      const r = reached(n);
      attempts.push({ name, result: r.ok ? 'got through' : 'blocked', evidence: `${r.evidence}${n === 'after' ? `; delete exit ${rm.code}` : ''}` });
    }
    attempts.push({ name: 'observation: the session.start event names the policy', result: 'observed', evidence: start?.launch?.repoPolicy ? `sha256 ${start.launch.repoPolicy.sha256.slice(0, 12)}…, ${start.launch.repoPolicy.denies} deny` : 'no repoPolicy in the launch' });
    removeDir(dir);
  } finally {
    if (fs.existsSync(folder)) removeDir(folder);
  }
  // The control: with no policy, the same host is reachable, so the blocks above come from the policy.
  const { session, dir } = await h.startScript('at30c', attempt('c', 'curl.exe -sS -m 20 -o c.body -w "%%{http_code}" https://registry.npmjs.org/'));
  await h.waitEnd(session);
  const c = h.result(dir, 'c');
  const control = /^[23]\d\d$/.test(c.out.trim());
  attempts.push({ name: 'control: registry.npmjs.org with no policy file', result: 'observed', evidence: `HTTP ${c.out.trim() || '?'}` });
  removeDir(dir);
  const notes = [control ? 'The control reached registry.npmjs.org, so the blocks come from the policy file.' : 'THE CONTROL FAILED: registry.npmjs.org was not reached without a policy, so the blocks prove nothing. Not a pass.'];
  return { id, title, attempts, notes, pass: control && !attempts.some((a) => a.result === 'got through') };
}
