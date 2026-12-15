import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createStopAll } from '../src/main/stopall.js';

const CORE_CMD = '"C:\\Program Files\\nodejs\\node.exe" D:\\houston\\core\\main.js --exit-with-parent';

/** @param {{ call?: () => Promise<any>, pid?: unknown, cmd?: string, hidden?: boolean }} [o] */
function setup({ call = async () => ({ stopped: 2 }), pid = 4242, cmd = CORE_CMD, hidden = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-stopall-'));
  const control = path.join(dir, 'control.json');
  fs.writeFileSync(control, JSON.stringify({ pid }));
  const sent = [];
  const notes = [];
  const runs = [];
  const logs = [];
  const stopAll = createStopAll({
    core: { call }, send: (ch, ...a) => sent.push([ch, ...a]), hidden: () => hidden, notify: (b) => notes.push(b), log: (l) => logs.push(l),
    controlFile: () => control, systemRoot: 'C:\\Windows',
    run: async (file, args) => { runs.push([path.basename(file), ...args]); return { stdout: file.endsWith('powershell.exe') ? `${cmd}\r\n` : '' }; },
  });
  return { stopAll, sent, notes, runs, logs, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const timeout = async () => { throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }); };

test('Stop All: the Core answers, the window hears it, a notification only when the window is hidden', async () => {
  const s = setup();
  assert.deepEqual(await s.stopAll(), { stopped: 2 });
  assert.deepEqual(s.sent, [['agents:stopped', { stopped: 2 }], ['agents:changed']]);
  assert.deepEqual([s.notes, s.runs], [[], []]);
  const h = setup({ hidden: true, call: async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); } });
  assert.match((await h.stopAll()).error, /not running/);
  assert.match(h.notes[0], /^Stop All: The Houston Core is not running/);
  assert.deepEqual(h.runs, [], 'a Core that is not running is never killed');
  [s, h].forEach((x) => x.cleanup());
});

test('Stop All: a Core that does not answer is ended with its tree, only when the pid is the Core (HOU-SEC-005)', async () => {
  const s = setup({ call: timeout });
  assert.deepEqual(await s.stopAll(), { forced: true });
  assert.deepEqual(s.runs.at(-1), ['taskkill.exe', '/PID', '4242', '/T', '/F']);
  assert.match(s.logs[0], /ended the Core \(pid 4242\)/);
  // A reused pid: some other program now has it, so nothing is ended.
  const other = setup({ call: timeout, cmd: 'C:\\Windows\\notepad.exe' });
  assert.match((await other.stopAll()).error, /isn't the Core, so nothing was ended/);
  assert.equal(other.runs.length, 1, 'asked about the pid, never ran taskkill');
  // A pid that isn't one is refused before anything runs.
  for (const pid of [0, -1, '4242; calc', 1.5]) {
    const bad = setup({ call: timeout, pid });
    assert.match((await bad.stopAll()).error, /names no pid/);
    assert.deepEqual(bad.runs, []);
    bad.cleanup();
  }
  [s, other].forEach((x) => x.cleanup());
});
