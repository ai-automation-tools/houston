import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeProjectDir, findCliLogs } from '../src/main/clilogs.js';
import { timelineBody } from '../src/shared/logs.js';

const esc = (/** @type {string} */ s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const HOUR = 3_600_000;

test('Claude Code\'s folder name for a working folder: every character but a letter or digit becomes -', () => {
  // As found under a real identity home (2026-12-14).
  assert.equal(claudeProjectDir('D:\\AI_Agents\\_maintenance\\tmp\\houston-h1\\houston-h4claude-ws'), 'D--AI-Agents--maintenance-tmp-houston-h1-houston-h4claude-ws');
});

test('a Claude Code session\'s log is the one in its folder\'s project still written once it started', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clilog-cc-'));
  const ws = 'D:\\work\\my repo';
  const dir = path.join(home, 'projects', claudeProjectDir(ws));
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const file = (/** @type {string} */ name, /** @type {number} */ at) => { const f = path.join(dir, name); fs.writeFileSync(f, '{}\n'); fs.utimesSync(f, at / 1000, at / 1000); };
  file('old.jsonl', now - 5 * HOUR); // last written hours before it started
  file('mine.jsonl', now);
  file('notes.txt', now);
  const other = path.join(home, 'projects', claudeProjectDir('D:\\other'));
  fs.mkdirSync(other, { recursive: true });
  fs.writeFileSync(path.join(other, 'elsewhere.jsonl'), '{}\n');
  assert.deepEqual(findCliLogs({ backend: 'claude-code', home, workspace: ws, start: now - HOUR }).map((f) => path.basename(f)), ['mine.jsonl']);
  assert.deepEqual(findCliLogs({ backend: 'claude-code', home, workspace: 'D:\\nowhere', start: now - HOUR }), []);
  fs.rmSync(home, { recursive: true, force: true });
});

test('a Codex session\'s log is the rollout whose session_meta names its folder and a start inside the session', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clilog-cx-'));
  const start = Date.now() - HOUR;
  const d = new Date(start + 5000);
  const dir = path.join(home, 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
  fs.mkdirSync(dir, { recursive: true });
  const meta = (/** @type {string} */ cwd, /** @type {number} */ at) => JSON.stringify({ type: 'session_meta', payload: { id: 'x', cwd, timestamp: new Date(at).toISOString() } });
  fs.writeFileSync(path.join(dir, 'rollout-a-mine.jsonl'), `${meta('D:/Work/Repo/', start + 5000)}\n{"type":"event"}\n`);
  fs.writeFileSync(path.join(dir, 'rollout-b-other-folder.jsonl'), `${meta('D:\\Work\\Elsewhere', start + 5000)}\n`);
  fs.writeFileSync(path.join(dir, 'rollout-c-too-early.jsonl'), `${meta('D:\\Work\\Repo', start - 3 * HOUR)}\n`);
  fs.writeFileSync(path.join(dir, 'rollout-d-broken.jsonl'), 'not json\n');
  fs.writeFileSync(path.join(dir, 'unrelated.jsonl'), `${meta('D:\\Work\\Repo', start + 5000)}\n`);
  assert.deepEqual(findCliLogs({ backend: 'codex', home, workspace: 'D:\\work\\repo', start, end: start + 10 * 60_000 }).map((f) => path.basename(f)), ['rollout-a-mine.jsonl']);
  assert.deepEqual(findCliLogs({ backend: 'shell', home, workspace: 'D:\\work\\repo', start }), []);
  fs.rmSync(home, { recursive: true, force: true });
});

test('the timeline shows a backend session\'s CLI log paths, escaped, and says why when there are none', () => {
  const start = (/** @type {object} */ launch) => ({ type: 'session.start', time: '2026-12-14T10:00:00Z', identity: { subject: 'local:a', containment: 'container' }, decision: { result: 'allow' }, launch });
  const backend = { name: 'claude-code', home: 'C:\\h\\claude-code' };
  const page = (/** @type {object} */ launch, /** @type {string[] | null} */ cliLogs) => timelineBody({ id: 's1', events: [start(launch)], truncated: false, children: [], transcript: false, cliLogs }, esc);
  const found = page({ backend, workspace: 'D:\\w' }, ['C:\\h\\claude-code\\projects\\D--w\\<x>.jsonl']);
  assert.match(found, /<th>CLI log<\/th><td><code>C:\\h\\claude-code\\projects\\D--w\\&#60;x&#62;\.jsonl<\/code>/);
  assert.match(found, /Not redacted/);
  assert.match(page({ backend, workspace: 'D:\\w' }, []), /none found in C:\\h\\claude-code/);
  assert.match(page({ backend }, null), /started before the Core recorded its folder/);
  assert.doesNotMatch(page({ command: 'cmd.exe' }, null), /CLI log/);
});
