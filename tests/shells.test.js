import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conptyInfo, parseWslList, pickShell, shellProfiles } from '../src/shared/shells.js';
import { appKey, menuItems, pasteLabel, pasteLines } from '../src/shared/menu.js';

const env = { ProgramFiles: 'C:\\Program Files', SystemRoot: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local' };

test('shellProfiles lists installed shells, PowerShell 7 first, with fixed arguments', () => {
  const all = shellProfiles(env, () => true);
  assert.deepEqual(all.map((s) => s.id), ['pwsh', 'powershell', 'cmd', 'git-bash']);
  assert.equal(all[0].file, 'C:\\Program Files\\PowerShell\\7\\pwsh.exe');
  assert.deepEqual(all[0].args, ['-NoLogo']);
  assert.deepEqual(all.filter((s) => s.powershell).map((s) => s.id), ['pwsh', 'powershell']);
});

test('shellProfiles skips missing shells and finds a per-user Git install', () => {
  const have = new Set(['C:\\Windows\\System32\\cmd.exe', 'C:\\Users\\dev\\AppData\\Local\\Programs\\Git\\bin\\bash.exe']);
  const found = shellProfiles(env, (f) => have.has(f));
  assert.deepEqual(found.map((s) => s.id), ['cmd', 'git-bash']);
  assert.equal(found[1].file, 'C:\\Users\\dev\\AppData\\Local\\Programs\\Git\\bin\\bash.exe');
});

test('shellProfiles falls back to powershell.exe on PATH by its full path, never a bare name', () => {
  const onPath = (/** @type {string} */ f) => (f === 'powershell.exe' ? 'D:\\Tools\\PS\\powershell.exe' : null);
  assert.deepEqual(shellProfiles({}, () => false, [], onPath).map((s) => [s.id, s.file]), [['powershell', 'D:\\Tools\\PS\\powershell.exe']]);
  // None on PATH either: the usual path, which fails to start, not a lookup in the starting folder.
  assert.deepEqual(shellProfiles({ SystemRoot: 'C:\\Windows' }, () => false).map((s) => s.file), ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']);
  for (const s of shellProfiles({}, () => false)) assert.ok(/^[A-Za-z]:\\/.test(s.file), s.file);
});

test('shellProfiles adds one fixed wsl.exe profile per WSL distribution', () => {
  const all = shellProfiles(env, (f) => f.endsWith('cmd.exe'), ['Ubuntu-24.04']);
  assert.deepEqual(all.map((s) => s.id), ['cmd', 'wsl:Ubuntu-24.04']);
  assert.deepEqual([all[1].file, all[1].args, all[1].distro], ['C:\\Windows\\System32\\wsl.exe', ['-d', 'Ubuntu-24.04'], 'Ubuntu-24.04']);
  assert.equal(pickShell(all, 'wsl:Ubuntu-24.04').id, 'wsl:Ubuntu-24.04');
});

test('parseWslList reads UTF-16 or UTF-8, drops Docker Desktop and anything but a plain name', () => {
  const out = '\uFEFFUbuntu-24.04\r\ndocker-desktop\r\nDebian\r\n-d evil\r\nx & y\r\n\r\n';
  assert.deepEqual(parseWslList(Buffer.from(out, 'utf16le')), ['Ubuntu-24.04', 'Debian']);
  assert.deepEqual(parseWslList(Buffer.from(out, 'utf8')), ['Ubuntu-24.04', 'Debian']);
});

test('pickShell takes a known id and gives the default for anything else', () => {
  const all = shellProfiles(env, () => true);
  assert.equal(pickShell(all, 'cmd').id, 'cmd');
  for (const bad of [undefined, '', 'C:\\evil.exe', 'pwsh -Command x', 5, {}]) assert.equal(pickShell(all, bad).id, 'pwsh');
});

test('menuItems keeps ids, labels and separators, and refuses anything else', () => {
  assert.deepEqual(menuItems([{ id: 'a', label: 'A', click: 'x' }, '-']), [{ id: 'a', label: 'A' }, '-']);
  for (const bad of [null, 'x', [{}], [{ id: 1, label: 'A' }], [{ id: 'a', label: '' }], [{ id: 'a', label: 'x'.repeat(201) }], Array(41).fill('-')]) {
    assert.throws(() => menuItems(bad), undefined, JSON.stringify(bad)?.slice(0, 60));
  }
});

test('menuItems doubles & so a Windows menu shows it instead of a mnemonic', () => {
  assert.deepEqual(menuItems([{ id: 'a', label: 'R&D' }]), [{ id: 'a', label: 'R&&D' }]);
});

test('pasteLabel previews the first line, clipped, with the line count, and nothing for an empty clipboard', () => {
  assert.equal(pasteLabel('Get-ChildItem'), 'Paste: Get-ChildItem');
  assert.equal(pasteLabel('Get-ChildItem\r\n'), 'Paste: Get-ChildItem');
  assert.equal(pasteLabel('cd ..\nrm -r x\n'), 'Paste 2 lines: cd ..');
  assert.equal(pasteLabel('x'.repeat(50)), `Paste: ${'x'.repeat(40)}…`);
  assert.equal(pasteLabel('a\u001b[31mb\u200bc\tz'), 'Paste: a[31mbcz');
  for (const empty of ['', '  ', '\r\n\n', undefined]) assert.equal(pasteLabel(/** @type {any} */ (empty)), '');
});

test('appKey passes the app menu Ctrl shortcuts through a terminal and leaves the other Ctrl+letter keys to the shell', () => {
  const key = (code, mods = {}) => appKey({ ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, code, ...mods });
  // Toggle and new terminal, Stop All, tab switching, Settings, and the Ctrl+Shift ones.
  assert.ok(key('Backquote'));
  assert.ok(key('Backquote', { shiftKey: true }));
  assert.ok(key('Backspace', { shiftKey: true }));
  for (const code of ['Tab', 'Comma', 'Digit1', 'Digit9']) assert.ok(key(code), code);
  // The palette and a new tab (Home), from anywhere.
  for (const code of ['KeyK', 'KeyT']) assert.ok(key(code), code);
  assert.ok(key('Tab', { shiftKey: true }));
  for (const code of ['KeyF', 'KeyL', 'KeyT', 'KeyI']) assert.ok(key(code, { shiftKey: true }), code);
  // The shell's own: copy and paste stay with the terminal's handler, Ctrl+L and Ctrl+R with
  // PowerShell, plain Ctrl+letter with readline and TUIs, and Ctrl+Backspace deletes a word.
  for (const code of ['KeyC', 'KeyV', 'KeyL', 'KeyR', 'KeyB', 'KeyW', 'KeyF', 'Backspace', 'Digit0', 'Minus', 'Equal']) {
    assert.equal(key(code), false, code);
  }
  // Not a Ctrl chord, or one with Alt or Win as well.
  assert.equal(key('Backquote', { ctrlKey: false }), false);
  assert.equal(key('Backquote', { altKey: true }), false);
  assert.equal(key('Backquote', { metaKey: true }), false);
});

test('pasteLines counts the commands a paste would type, a trailing line break left out', () => {
  assert.equal(pasteLines('Get-ChildItem'), 1);
  assert.equal(pasteLines('Get-ChildItem' + String.fromCharCode(13, 10)), 1);
  assert.equal(pasteLines(['cd D:', 'npm test', 'git push'].join(String.fromCharCode(10))), 3);
  assert.equal(pasteLines(['a', 'b'].join(String.fromCharCode(13))), 2);
  assert.equal(pasteLines(''), 1);
});

test('a clipboard of many line breaks that do not end it is counted in linear time', { timeout: 5000 }, () => {
  // The old trailing-break regex backtracked exponentially here: 24 CRLFs took a second, 40 would take days.
  const crlf = String.fromCharCode(13, 10);
  assert.equal(pasteLines(`${crlf.repeat(40)}x`), 41);
  assert.equal(pasteLabel(`${crlf.repeat(40)}x${crlf.repeat(40)}`), 'Paste 41 lines: ');
  assert.equal(pasteLines(`${String.fromCharCode(10).repeat(200000)}x`), 200001);
});

test('conptyInfo gives xterm the Windows build, and nothing off Windows', () => {
  assert.deepEqual(conptyInfo('win32', '10.0.26100'), { backend: 'conpty', buildNumber: 26100 });
  assert.deepEqual(conptyInfo('win32', 'odd'), { backend: 'conpty', buildNumber: 0 });
  assert.equal(conptyInfo('linux', '6.8.0'), null);
});
