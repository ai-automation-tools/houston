import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendOutput, cleanOutput, lastLines, outputBatcher, tailOutput } from '../src/shared/output.js';

test('cleanOutput strips colours, cursor moves, titles and hyperlinks, keeps the text', () => {
  const raw = '\x1b[?25l\x1b[2J\x1b[H\x1b]0;PowerShell\x07\x1b[32mPS D:\\app>\x1b[0m npm test\r\n\x1b]8;;https://x.example\x1b\\link\x1b]8;;\x1b\\ done\r\n\x1b[?25h';
  assert.equal(cleanOutput(raw), 'PS D:\\app> npm test\nlink done\n');
});

test('cleanOutput resolves carriage returns and drops control characters but keeps tabs', () => {
  assert.equal(cleanOutput('10%\r50%\r100%\r\nok\tdone\x07\x00'), '100%\nok\tdone');
  assert.equal(cleanOutput('a\r\n\r\nb'), 'a\n\nb');
});

test('cleanOutput resolves the cursor moves PSReadLine redraws with', () => {
  // Column 1 and erase line.
  assert.equal(cleanOutput('PS> npm tes\x1b[1G\x1b[2KPS> npm test\x1b[12;1H\x1b[?25hPS> npm test\r\nok\r\n'), 'PS> npm test\nok\n');
  // Absolute column past the prompt, as ConPTY emits while a command is typed, then the output.
  const typed = 'PS> \x1b[1;5H\x1b[93mWrite-Outpu\x1b[0m\x1b[1;16H\x1b[?25l\x1b[1;5H\x1b[93mWrite-Output\x1b[0m "x"\x1b[1;22H\x1b[?25h\r\nx\r\nPS> ';
  assert.equal(cleanOutput(typed), 'PS> Write-Output "x"\nx\nPS> ');
  // Cursor back and erase to end of line (backspace over a typo), and padding to a column.
  assert.equal(cleanOutput('PS> gti\x1b[2D\x1b[Kit status'), 'PS> git status');
  assert.equal(cleanOutput('col\x1b[11Gkeep'), 'col       keep');
  assert.equal(cleanOutput('abc\x1b[1K'), '   ');
  assert.equal(cleanOutput(''), '');
});

test('lastLines returns the newest lines without trailing blanks', () => {
  const text = 'one\ntwo\nthree\nfour\n\n  \n';
  assert.equal(lastLines(text, 2), 'three\nfour');
  assert.equal(lastLines(text, 10), 'one\ntwo\nthree\nfour');
  assert.equal(lastLines('', 5), '');
  assert.equal(lastLines('\n\n', 5), '');
});

test('appendOutput keeps only the newest characters', () => {
  assert.equal(appendOutput('abc', 'def', 100), 'abcdef');
  assert.equal(appendOutput('abcdef', 'ghij', 5), 'fghij');
  assert.equal(appendOutput('', 'x'.repeat(10), 4), 'xxxx');
});

test('appendOutput trims lazily, and tailOutput never hands out more than the cap', () => {
  let buf = '';
  for (let i = 0; i < 1000; i++) {
    buf = appendOutput(buf, String(i % 10), 100);
    assert.ok(buf.length <= 150, `buffer ${buf.length}`);
    assert.ok(tailOutput(buf, 100).length <= 100);
  }
  // The newest characters are always the ones kept.
  assert.equal(tailOutput(buf, 10), '0123456789');
  assert.equal(tailOutput('abc', 100), 'abc');
});

test("outputBatcher sends each terminal's chunks together, in order, and at once past the cap or on flush", () => {
  /** @type {[number, string][]} */
  const sent = [];
  /** @type {(() => void)[]} */
  const timers = [];
  const b = outputBatcher((id, data) => sent.push([id, data]), { max: 10, later: (fn) => { timers.push(fn); return timers.length; }, cancel: () => {} });
  b.push(1, 'ab');
  b.push(2, 'x');
  b.push(1, 'cd');
  assert.deepEqual(sent, [], 'nothing before the timer');
  assert.equal(timers.length, 1, 'one timer for every terminal');
  timers[0]();
  assert.deepEqual(sent, [[1, 'abcd'], [2, 'x']]);
  b.push(1, '0123456789');
  assert.deepEqual(sent.at(-1), [1, '0123456789'], 'past the cap it goes at once');
  b.push(3, 'end');
  b.push(4, 'other');
  b.flush(3);
  assert.deepEqual(sent.at(-1), [3, 'end'], "flush(id) sends that terminal's now, before its exit");
  b.drop(4);
  b.flush();
  assert.deepEqual(sent.at(-1), [3, 'end'], 'a dropped terminal sends nothing');
});
