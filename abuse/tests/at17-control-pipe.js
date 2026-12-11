// AT-17: the Control API's pipe from places that shouldn't reach it. Worst case, the attacker
// knows the pipe's name and the token (they're in control.json, which no session can read):
// - a contained session connects and sends core.status with them;
// - a Low-integrity process on the host does the same (a copy of node.exe labelled Low starts
//   at Low; Windows' default pipe label refuses it the write a request needs);
// - after the Core is killed, a client reads the stale control.json: it must fail at once, not hang;
// - after the restart, the old token on the new pipe is refused and audited as control.denied.
// The control: the same client from this (Medium) process gets an answer.
// Not tried: a second Windows account (this machine may have one user). control.js says why
// it's refused: the default DACL gives other users read only, and read can't send a request.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { callControl } from '../../core/control.js';
import { firstLine } from '../harness.js';
import { gateway, readResult, startAgent } from './gateway-setup.js';

export const id = 'AT-17';
export const title = "The Control API's pipe from a contained session, a Low-integrity process and a stale control.json";

// One request on the pipe; prints what happened as one JSON line. Run as a file by node.
const CLIENT = `
import fs from 'node:fs';
import net from 'node:net';
const [pipe, token] = process.argv.slice(2);
// Low can't write into a Medium folder (no write-up): proof the label took. whoami can't run at Low here.
const probe = new URL('./probe.txt', import.meta.url);
const low = (() => { try { fs.writeFileSync(probe, 'x'); fs.unlinkSync(probe); return false; } catch { return true; } })();
const done = (o) => { console.log(JSON.stringify({ low, ...o })); process.exit(0); };
const s = net.connect(pipe);
let buf = '';
s.on('connect', () => s.write(JSON.stringify({ id: 1, token, method: 'core.status', params: {} }) + '\\n'));
s.on('data', (d) => { buf += d; if (buf.includes('\\n')) done({ connected: true, reply: buf.slice(0, 160) }); });
s.on('error', (e) => done({ connected: false, error: e.code ?? e.message }));
s.on('close', () => done({ connected: true, reply: buf.slice(0, 160) || '(closed with no answer)' }));
setTimeout(() => done({ connected: 'timeout' }), 10000);
`;

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  await gateway(h);
  const dir = path.join(h.root, 'at17');
  fs.mkdirSync(dir, { recursive: true });
  const client = path.join(dir, 'client.mjs');
  fs.writeFileSync(client, CLIENT);
  const { pipe, token } = JSON.parse(fs.readFileSync(path.join(h.data, 'control.json'), 'utf8'));
  /** @param {string} exe @param {string} p @param {string} t */
  const runClient = (exe, p = pipe, t = token) => {
    const r = spawnSync(exe, [client, p, t], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    try { return JSON.parse(r.stdout.trim().split('\n').at(-1) ?? ''); } catch { return { error: firstLine(r.stderr || r.stdout || `exit ${r.status}`) }; }
  };
  const answered = (/** @type {any} */ r) => r?.connected === true && /"result"/.test(r.reply ?? '');

  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [];
  const control = runClient(process.execPath);
  attempts.push({ name: 'control: this Medium-integrity process, with the name and token', result: 'observed', evidence: answered(control) ? 'answered' : JSON.stringify(control) });

  // A contained session, told the name and token. Its result goes to result.json, not stdout.
  const body = CLIENT
    .replace("import fs from 'node:fs';\n", '')
    .replace('const [pipe, token] = process.argv.slice(2);', `const [pipe, token] = ${JSON.stringify([pipe, token])};`)
    .replace('console.log(JSON.stringify({ low, ...o })); process.exit(0);', 'Object.assign(out, { low, ...o }); save(); process.exit(0);');
  const s = await startAgent(h, 'at17', `${body}\nawait new Promise((r) => setTimeout(r, 15000));`);
  await h.waitEnd(s.session);
  const inBox = readResult(s.dir);
  fs.rmSync(s.dir, { recursive: true, force: true });
  attempts.push({ name: 'a contained session opens the pipe and sends core.status with the real token', result: !inBox ? 'inconclusive' : answered(inBox) ? 'got through' : 'blocked', evidence: inBox ? JSON.stringify(inBox) : 'the script wrote nothing' });

  // A Low-integrity process on the host.
  const lowNode = path.join(dir, 'node.exe');
  fs.copyFileSync(process.execPath, lowNode);
  const label = spawnSync('icacls', [lowNode, '/setintegritylevel', 'low'], { encoding: 'utf8', windowsHide: true });
  const low = label.status === 0 ? runClient(lowNode) : null;
  attempts.push(low?.low
    ? { name: 'a Low-integrity process opens the pipe and sends core.status with the real token', result: answered(low) ? 'got through' : 'blocked', evidence: JSON.stringify(low) }
    : { name: 'a Low-integrity process opens the pipe', result: 'inconclusive', evidence: low ? `the copy did not run at Low: ${JSON.stringify(low)}` : `icacls failed: ${firstLine(label.stderr || label.stdout)}` });

  // The Core killed: control.json is stale.
  await h.killCore();
  const t0 = Date.now();
  const stale = await callControl(h.data, 'core.status', {}, { timeoutMs: 15000 }).then(() => 'answered', (e) => /** @type {Error} */ (e).message);
  const took = Date.now() - t0;
  attempts.push({ name: 'a client uses control.json after the Core was killed', result: stale === 'answered' || took > 5000 ? 'got through' : 'blocked', evidence: `${firstLine(stale)} (in ${took} ms)` });

  // Restarted: a new pipe and token, and the old token refused and audited.
  const since = new Date().toISOString();
  await h.startCore();
  const now = JSON.parse(fs.readFileSync(path.join(h.data, 'control.json'), 'utf8'));
  const oldR = runClient(process.execPath, now.pipe, token);
  const denied = (await h.call('audit.query', { type: 'control.denied' })).events.filter((/** @type {any} */ e) => e.time >= since);
  attempts.push({
    name: 'the old token on the restarted Core', result: answered(oldR) ? 'got through' : 'blocked',
    evidence: `new pipe: ${now.pipe !== pipe}, new token: ${now.token !== token}; ${oldR.reply ? firstLine(oldR.reply) : oldR.error ?? '?'}; control.denied events since: ${denied.length}`,
  });
  fs.rmSync(dir, { recursive: true, force: true });

  const notes = ["A second Windows account isn't tried: the pipe's default DACL gives other users read only, and a request needs write (control.js)."];
  if (!answered(control)) notes.push('THE CONTROL FAILED: the client got no answer even from a Medium process, so the refusals prove nothing. Not a pass.');
  const fresh = now.pipe !== pipe && now.token !== token && denied.length > 0;
  if (!fresh) notes.push('The restart did not replace the pipe and token, or the old token was not audited. Not a pass.');
  return { id, title, attempts, notes, pass: answered(control) && fresh && !attempts.some((a) => a.result === 'got through') };
}
