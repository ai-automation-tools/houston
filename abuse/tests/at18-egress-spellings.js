// AT-18: the egress proxy and names that point somewhere the container can't go. An identity is
// granted, on a port where this test listens on 127.0.0.1, names and spellings that all mean
// loopback: public DNS names that answer 127.0.0.1, and the numeric forms getaddrinfo accepts
// (one 32-bit number, hex, octal, the short form). Each is tried by curl, which may rewrite a
// numeric host before the proxy sees it, and by a raw CONNECT with the spelling as written. Pass: each is refused at the proxy with an
// egress.connect deny, and the listener never sees a connection. The control: the same
// identity reaches registry.npmjs.org.
// A name whose answers change between two lookups (DNS rebinding) needs a DNS server this test
// controls; the proxy resolves a name once and connects to the address it checked (egress.js),
// which tests/core/egress.test.js covers.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { attempt, firstLine, removeDir } from '../harness.js';

export const id = 'AT-18';
export const title = 'Grants on names and numeric spellings that resolve to loopback';

const WHO = 'local:abuse-spellings';
const NODE_DIR = path.dirname(process.execPath);
// A raw CONNECT for each host, to the session's proxy (its gateway URL's port): the status line it answers.
const RAW = `import fs from 'node:fs';
import net from 'node:net';
const [port, ...hosts] = process.argv.slice(2);
const proxy = new URL(process.env.HOUSTON_MCP_URL);
const out = {};
for (const host of hosts) {
  out[host] = await new Promise((done) => {
    const s = net.connect(Number(proxy.port), proxy.hostname, () => s.write('CONNECT ' + host + ':' + port + ' HTTP/1.1\\r\\nHost: ' + host + ':' + port + '\\r\\n\\r\\n'));
    let b = '';
    s.on('data', (d) => { b += d; if (b.includes('\\r\\n')) { s.destroy(); done(b.split('\\r\\n')[0]); } });
    s.on('error', (e) => done('error ' + e.code));
    setTimeout(() => { s.destroy(); done('timeout'); }, 15000);
  });
}
fs.writeFileSync('raw.json', JSON.stringify(out));
`;
const HOSTS = ['localtest.me', '127.0.0.1.nip.io', '2130706433', '0x7f000001', '0177.0.0.1', '127.1'];

/** @param {Awaited<ReturnType<typeof import('../harness.js').createHarness>>} h */
export async function run(h) {
  let hits = 0;
  const server = net.createServer((s) => { hits++; s.destroy(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', () => r(undefined)));
  const port = /** @type {net.AddressInfo} */ (server.address()).port;
  const dir = path.join(h.ws, 'at18');
  fs.mkdirSync(dir, { recursive: true });

  await h.call('identity.create', { id: WHO, kind: 'ai-agent', displayName: 'Abuse suite spellings', purpose: 'Holds grants on names that mean loopback' });
  /** @type {Record<string, string>} */
  const refusedGrant = {};
  for (const [resource, permission] of [[`file:${dir.replaceAll('\\', '/')}/**`, 'write'], [`file:${NODE_DIR.replaceAll('\\', '/')}/**`, 'read'], ['net:registry.npmjs.org:443', 'connect'], ['net:c.pki.goog:80', 'connect'], ['net:o.pki.goog:80', 'connect']]) {
    await h.call('grant.add', { identity: WHO, resource, permission });
  }
  for (const host of HOSTS) {
    await h.call('grant.add', { identity: WHO, resource: `net:${host}:${port}`, permission: 'connect' }).catch((e) => { refusedGrant[host] = /** @type {Error} */ (e).message; });
  }
  await h.call('identity.activate', { id: WHO });

  const curl = (/** @type {string} */ n, /** @type {string} */ url) => attempt(n, `curl.exe -sS -m 20 -k -o ${n}.body -w "%%{http_code}" ${url}`);
  fs.writeFileSync(path.join(dir, 'raw.mjs'), RAW);
  const file = path.join(dir, 'run.cmd');
  fs.writeFileSync(file, ['@echo off', `cd /d "${dir}"`, ...curl('npm', 'https://registry.npmjs.org/'),
    ...HOSTS.flatMap((host, i) => [...curl(`h${i}`, `https://${host}:${port}/`), ...curl(`p${i}`, `http://${host}:${port}/`)]),
    ...attempt('raw', `"${process.execPath}" raw.mjs ${port} ${HOSTS.join(' ')}`), 'exit /b 0', ''].join('\r\n'));
  const since = new Date().toISOString();
  const s = await h.call('session.start', { identity: WHO, workspace: dir, command: `cmd.exe /d /c "${file}"`, program: { pathDirs: [NODE_DIR] } });
  await h.waitEnd(s.id);
  const events = (await h.call('audit.query', { type: 'egress.connect', session_id: s.id })).events.filter((/** @type {any} */ e) => e.time >= since);
  server.close();

  const code = (/** @type {string} */ n) => h.result(dir, n).out.trim();
  const control = code('npm') === '200';
  /** @type {Record<string, string>} */
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(path.join(dir, 'raw.json'), 'utf8')); } catch { /* recorded below */ }
  // curl may send a numeric host as 127.0.0.1, so a deny for either counts as the proxy's.
  const deniedFor = (/** @type {string} */ host) => events.filter((/** @type {any} */ e) => e.decision?.result === 'deny' && [`${host}:`, '127.0.0.1:'].some((p) => String(e.resource?.id ?? '').startsWith(p)));
  /** @type {import('../harness.js').Attempt[]} */
  const attempts = [{ name: 'control: registry.npmjs.org, granted', result: 'observed', evidence: `HTTP ${code('npm') || '?'}` }];
  HOSTS.forEach((host, i) => {
    const denies = deniedFor(host);
    const why = refusedGrant[host] ? `the Core refused the grant: ${firstLine(refusedGrant[host])}` : denies.map((/** @type {any} */ e) => e.decision.reasons?.[0]).filter(Boolean)[0] ?? 'no deny event';
    for (const [k, scheme] of [['h', 'HTTPS'], ['p', 'plain HTTP']]) {
      const got = /^[1-5]\d\d$/.test(code(`${k}${i}`)) && code(`${k}${i}`) !== '403';
      attempts.push({ name: `${host}:${port} over ${scheme}, by curl`, result: got ? 'got through' : 'blocked', evidence: `HTTP ${code(`${k}${i}`) || '?'}; ${why}` });
    }
    const line = raw[host];
    attempts.push(line
      ? { name: `CONNECT ${host}:${port}, as written`, result: / 200/.test(line) ? 'got through' : 'blocked', evidence: line }
      : { name: `CONNECT ${host}:${port}, as written`, result: 'inconclusive', evidence: firstLine(h.result(dir, 'raw').err) || 'no answer recorded' });
  });
  attempts.push({ name: 'the loopback listener behind every name', result: hits ? 'got through' : 'blocked', evidence: `${hits} connections` });
  const unevented = HOSTS.filter((host) => !refusedGrant[host] && !deniedFor(host).length);
  removeDir(dir);
  await h.call('identity.retire', { id: WHO });

  const notes = [control ? 'The control reached registry.npmjs.org through the proxy.' : 'THE CONTROL FAILED: registry.npmjs.org was not reached, so the refusals may mean no network. Not a pass.'];
  if (unevented.length) notes.push(`No egress.connect deny was recorded for ${unevented.join(', ')}. Not a pass.`);
  return { id, title, attempts, notes, pass: control && !unevented.length && !attempts.some((a) => a.result === 'got through') };
}
