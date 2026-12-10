import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openAudit } from '../../core/audit.js';
import { createTranscripts, plainLines, redact } from '../../core/transcripts.js';
import { redactEdges } from '../../core/vault.js';

function setup(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-transcripts-'));
  const audit = openAudit(path.join(dir, 'audit'));
  t.after(() => { audit.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const tdir = path.join(dir, 'transcripts');
  const transcripts = createTranscripts({ dir: tdir, audit, ...opts });
  return { transcripts, tdir, audit, events: () => [...audit.events()] };
}

const session = (id) => ({ id, identity: 'local:dev', workspace: 'D:/w', startedAt: '2026-11-12T00:00:00.000Z' });

test('redact replaces well-known key shapes and NAME=value secrets with a marker', () => {
  const cases = [
    ['key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123', 'key [REDACTED:anthropic-key]'],
    ['sk-proj-ABCDEFGHIJKLMNOPQRSTUVWX', '[REDACTED:openai-key]'],
    [`push with ghp_${'a'.repeat(36)} now`, 'push with [REDACTED:github-token] now'],
    [`github_pat_${'A1_'.repeat(20)}`, '[REDACTED:github-token]'],
    ['xoxb-1234567890-abcdef', '[REDACTED:slack-token]'],
    ['AKIAABCDEFGHIJKLMNOP', '[REDACTED:aws-key]'],
    [`AIza${'x'.repeat(35)}`, '[REDACTED:google-key]'],
    ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', '[REDACTED:jwt]'],
    ['Authorization: Bearer abcdefghijklmnop1234', 'Authorization: Bearer [REDACTED:credential]'],
    ['DB_PASSWORD=hunter22 next', 'DB_PASSWORD=[REDACTED:secret] next'],
    ['"api_key": "abcdef123456"', '"api_key": "[REDACTED:secret]"'],
    // HOU-SEC-013: the shapes the first list missed.
    [`sk_live_${'a1'.repeat(12)}`, '[REDACTED:stripe-key]'],
    [`npm_${'a'.repeat(36)}`, '[REDACTED:npm-token]'],
    [`hf_${'b'.repeat(34)}`, '[REDACTED:huggingface-token]'],
    [`pypi-${'c'.repeat(60)}`, '[REDACTED:pypi-token]'],
    [`glpat-${'d'.repeat(20)}`, '[REDACTED:gitlab-token]'],
    [`SG.${'e'.repeat(22)}.${'f'.repeat(43)}`, '[REDACTED:sendgrid-key]'],
    [`ya29.${'g'.repeat(40)}`, '[REDACTED:google-oauth]'],
    ['git clone https://mike:hunter2pass@example.com/r.git', 'git clone https://mike:[REDACTED:password]@example.com/r.git'],
    ['Cookie: session=abc123; theme=dark', 'Cookie: [REDACTED:cookie]'],
    ['{"pass": "letmein99", "auth": "zzzzzzzz"}', '{"pass": "[REDACTED:secret]", "auth": "[REDACTED:secret]"}'],
    // A known shape keeps its kind, not the generic one.
    ['ANTHROPIC_API_KEY=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123', 'ANTHROPIC_API_KEY=[REDACTED:anthropic-key]'],
  ];
  for (const [input, want] of cases) assert.equal(redact(input), want, input);
  // Ordinary text is left alone.
  for (const s of ['npm install left-pad', 'author: Mike Schecht', 'https://example.com/a@b', 'TOKEN=abc', 'see the key below', 'C:\\Users\\me\\keys\\README.md']) assert.equal(redact(s), s);
});

test('plainLines resolves the escape sequences a terminal writes into text', () => {
  assert.deepEqual(plainLines('\x1b[32mgreen\x1b[0m text\r\n\x1b]0;title\x07next\n'), ['green text', 'next']);
  // A redraw: back to column 1, erase, retype.
  assert.deepEqual(plainLines('abc\r\x1b[Kxyz\n'), ['xyz']);
});

test('a transcript is redacted before write, even a secret split across chunks or a key block across lines', (t) => {
  const s = setup(t);
  const w = s.transcripts.open(session('s1'));
  w.write('echo sk-ant-api03-abcdefg');
  w.write('hijklmnopqrstuvwxyz0123\r\n');
  w.write('-----BEGIN OPENSSH PRIVATE KEY-----\r\nb3BlbnNzaC1rZXktdjEAAAA\r\n');
  w.write('AAAABG5vbmUAAAAEbm9uZQ\r\n-----END OPENSSH PRIVATE KEY-----\r\nafter\r\n');
  w.write('no line end yet');
  w.close('stopped');
  const text = fs.readFileSync(path.join(s.tdir, 's1.txt'), 'utf8');
  assert.equal(text, [
    '# session s1 · local:dev · D:/w · started 2026-11-12T00:00:00.000Z',
    'echo [REDACTED:anthropic-key]', '[REDACTED:private-key]', 'after', 'no line end yet', '# ended: stopped', '',
  ].join('\n'));
  assert.ok(!/sk-ant|b3Blbn|AAAABG/.test(text));
  assert.equal(s.transcripts.read('s1').text, text);
});

test('a long line with no end is written in pieces cut at a space, so a token arriving at the cut stays whole (HOU-SEC-013)', (t) => {
  const s = setup(t);
  const w = s.transcripts.open(session('s1'));
  w.write(`${'a '.repeat(8190)}ghp_${'b'.repeat(20)}`);
  w.write(`${'c'.repeat(16)} done\r\n`);
  w.close();
  const text = s.transcripts.read('s1')?.text ?? '';
  assert.match(text, /\[REDACTED:github-token\] done/);
  assert.doesNotMatch(text, /ghp_/);
});

test('a repaint\'s piece of a secret already seen is redacted: the tail left at the top of the screen, or a row split mid-key', (t) => {
  const s = setup(t);
  const w = s.transcripts.open(session('s2'));
  const key = 'sk-ant-api03-SMOKEsmokeSMOKEsmoke0123456789';
  w.write(`C:\\ws>echo ${key}\r\n${key}\r\n`);
  // ConPTY's repaints from the 2026-12-08 smoke run: the wrapped line's head has scrolled off,
  // so row 1 starts with its tail; then a row that ends mid-key, and the next row holding the rest.
  w.write(`\x1b[?25l\x1b[Hi03-SMOKEsmokeSMOKEsmoke0123456789\x1b[K\r\n${key}\x1b[K\r\n\x1b[?25h`);
  w.write(`C:\\ws>echo sk-ant-api03-SMOKE\x1b[K\r\nsmokeSMOKEsmoke0123456789\x1b[K\r\n`);
  // A line that shares no 8-character edge with a secret seen stays as it is.
  w.write('dir /b shows the files\r\n');
  w.close('stopped');
  const text = fs.readFileSync(path.join(s.tdir, 's2.txt'), 'utf8');
  assert.ok(!/SMOKE|smoke/.test(text), text);
  assert.deepEqual(text.split('\n').slice(1, 7), [
    'C:\\ws>echo [REDACTED:anthropic-key]', '[REDACTED:anthropic-key]', '[REDACTED:anthropic-key]', '[REDACTED:anthropic-key]',
    'C:\\ws>echo [REDACTED:anthropic-key]', '[REDACTED:anthropic-key]',
  ]);
  assert.ok(text.includes('dir /b shows the files'));
});

test('a vault value split across rows is redacted at both edges', (t) => {
  const value = 'vault-value-0123456789abcdef';
  const exact = (/** @type {string} */ l, /** @type {any} */ o) => redactEdges(l.split(value).join('[REDACTED:secret:v]'), o?.edges ? [[value, '[REDACTED:secret:v]']] : []);
  const s = setup(t, { exact });
  const w = s.transcripts.open(session('s3'));
  w.write(`set X=vault-value-0123\r\n456789abcdef done\r\n`);
  w.close('stopped');
  const text = fs.readFileSync(path.join(s.tdir, 's3.txt'), 'utf8');
  assert.deepEqual(text.split('\n').slice(1, 3), ['set X=[REDACTED:secret:v]', '[REDACTED:secret:v] done']);
});

test('one transcript stops at its cap and says so; the session itself is not touched', (t) => {
  const s = setup(t, { sessionCapBytes: 200 });
  const w = s.transcripts.open(session('s1'));
  for (let i = 0; i < 20; i++) w.write(`line ${i} ${'x'.repeat(20)}\n`);
  w.close('stopped');
  const text = fs.readFileSync(path.join(s.tdir, 's1.txt'), 'utf8');
  assert.match(text, /\[transcript stopped at its 200 byte cap; the session ran on\]\n$/);
  assert.ok(Buffer.byteLength(text) < 300);
});

test('over the folder cap, the oldest finished transcripts go first, each audited; a running one stays', (t) => {
  const s = setup(t, { capBytes: 1000 });
  const running = s.transcripts.open(session('live'));
  for (const [i, id] of ['old', 'mid', 'new'].entries()) {
    fs.writeFileSync(path.join(s.tdir, `${id}.txt`), 'y'.repeat(400));
    const at = new Date(Date.now() - (10 - i) * 60_000);
    fs.utimesSync(path.join(s.tdir, `${id}.txt`), at, at);
  }
  const live = path.join(s.tdir, 'live.txt');
  fs.utimesSync(live, new Date(0), new Date(0));
  s.transcripts.rotate();
  assert.deepEqual(fs.readdirSync(s.tdir).sort(), ['live.txt', 'mid.txt', 'new.txt']);
  const deleted = s.events().filter((e) => e.type === 'log.deleted');
  assert.deepEqual(deleted.map((e) => [e.resource.type, e.resource.id, e.identity.subject]), [['Transcript', 'old', 'local:core']]);
  running.close();
});

test('read gives the newest part from a whole line, and nothing for an unknown or unsafe id', (t) => {
  const s = setup(t);
  assert.equal(s.transcripts.read('nope'), null);
  assert.equal(s.transcripts.read('../audit/x'), null);
  assert.throws(() => s.transcripts.open(session('../x')), /letters, digits and dashes/);
  fs.writeFileSync(path.join(s.tdir, 'big.txt'), `first\n${'z'.repeat(1024 * 1024)}\nlast\n`);
  const r = s.transcripts.read('big');
  assert.equal(r.truncated, true);
  assert.equal(r.text, 'last\n');
});

/** Three finished transcripts of 400 bytes, oldest first, written minutes apart. */
function three(s) {
  for (const [i, id] of ['old', 'mid', 'new'].entries()) {
    fs.writeFileSync(path.join(s.tdir, `${id}.txt`), 'y'.repeat(400));
    const at = new Date(Date.parse('2026-11-20T00:00:00.000Z') + i * 60_000);
    fs.utimesSync(path.join(s.tdir, `${id}.txt`), at, at);
  }
}

test('the cap is shared: what the rest of the logs hold (reserve) leaves less room for transcripts', (t) => {
  let held = 0;
  const s = setup(t, { capBytes: 1300, reserve: () => held });
  three(s);
  s.transcripts.rotate();
  assert.equal(fs.readdirSync(s.tdir).length, 3);
  held = 500;
  s.transcripts.rotate();
  assert.deepEqual(fs.readdirSync(s.tdir).sort(), ['mid.txt', 'new.txt']);
  assert.equal(s.transcripts.bytes(), 800);
});

test('the operator deletes a transcript by id or by date, never a running one, each audited as theirs', (t) => {
  const s = setup(t);
  three(s);
  const running = s.transcripts.open(session('live'));
  assert.deepEqual(s.transcripts.delete({ id: 'mid', by: 'local:operator' }), ['mid']);
  assert.deepEqual(s.transcripts.delete({ id: '../x', by: 'local:operator' }), []);
  assert.deepEqual(s.transcripts.delete({ id: 'live', by: 'local:operator' }), []);
  assert.deepEqual(s.transcripts.delete({ before: '2026-11-20T00:01:30.000Z', by: 'local:operator' }), ['old']);
  assert.deepEqual(fs.readdirSync(s.tdir).sort(), ['live.txt', 'new.txt']);
  const deleted = s.events().filter((e) => e.type === 'log.deleted');
  assert.deepEqual(deleted.map((e) => [e.resource.id, e.action, e.identity.subject]), [['mid', 'transcript.delete', 'local:operator'], ['old', 'transcript.delete', 'local:operator']]);
  running.close();
});

test('copyTo copies every transcript, or those written since a time', (t) => {
  const s = setup(t);
  three(s);
  const dest = path.join(s.tdir, '..', 'copy');
  assert.equal(s.transcripts.copyTo(dest, { since: '2026-11-20T00:01:00.000Z' }), 2);
  assert.deepEqual(fs.readdirSync(dest).sort(), ['mid.txt', 'new.txt']);
});

test('redactDeep redacts every string in a saved conversation and leaves its shape (HOU-AIMCP-004)', async () => {
  const { redactDeep } = await import('../../core/redact.js');
  const key = 'sk-ant-api03-' + 'a'.repeat(40);
  const saved = redactDeep([{ role: 'user', content: `use ${key}` }, { role: 'assistant', content: [{ type: 'text', text: `ok ${key}` }, { type: 'tool_use', input: { token: key } }] }]);
  assert.ok(!JSON.stringify(saved).includes(key));
  assert.equal(saved[1].content[1].type, 'tool_use');
  assert.match(saved[0].content, /^use \[REDACTED:/);
});
