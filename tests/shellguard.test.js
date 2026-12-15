import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { fromShell, guardedIpc, shellFile, shellRoutes } from '../src/main/shellguard.js';

const ROOT = path.resolve('C:/houston');
const routes = shellRoutes(ROOT);
const yes = () => true;

test('acc://shell serves its own folders and nothing else on disk', () => {
  assert.equal(shellFile('acc://shell/', routes, yes), path.join(ROOT, 'src', 'renderer', 'index.html'));
  assert.equal(shellFile('acc://shell/app.js', routes, yes), path.join(ROOT, 'src', 'renderer', 'app.js'));
  assert.equal(shellFile('acc://shell/shared/url.js', routes, yes), path.join(ROOT, 'src', 'shared', 'url.js'));
  assert.equal(shellFile('acc://shell/vendor/xterm/lib/xterm.js', routes, yes), path.join(ROOT, 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.js'));
  for (const bad of [
    'acc://shell/..%2f..%2f.env',
    'acc://shell/..%5c..%5c.env',
    'acc://shell/C:%5cWindows%5cwin.ini',
    'acc://shell/vendor/xterm/..%2f..%2f..%2f.env',
    'acc://shell/shared/..%5c..%5cmain%5cmain.js',
    'acc://shell/%E0%A4%A',
    'acc://other/index.html',
    'https://shell/index.html',
  ]) {
    const file = shellFile(bad, routes, yes);
    // Never outside a served folder. On Windows a backslash is a separator, so these are refused outright;
    // elsewhere it's part of a file name, which stays inside the folder.
    assert.ok(file === null || routes.some(([, dir]) => file.startsWith(dir + path.sep)), bad);
    if (process.platform === 'win32') assert.equal(file, null, bad);
  }
  // The URL parser folds encoded dot segments away before the check, so this stays in the renderer folder.
  assert.equal(shellFile('acc://shell/%2e%2e/%2e%2e/package.json', routes, yes), path.join(ROOT, 'src', 'renderer', 'package.json'));
  assert.equal(shellFile('acc://shell/missing.js', routes, () => false), null);
});

test('IPC answers the shell main frame only: not a tab, not a subframe, not another address', () => {
  const mainFrame = { url: 'acc://shell/index.html' };
  const view = { webContents: { mainFrame } };
  assert.equal(fromShell({ sender: view.webContents, senderFrame: mainFrame }, view), true);
  assert.equal(fromShell({ sender: {}, senderFrame: mainFrame }, view), false, 'a browser tab');
  assert.equal(fromShell({ sender: view.webContents, senderFrame: { url: 'acc://shell/x.html' } }, view), false, 'a subframe');
  const navigated = { url: 'https://evil.example/' };
  assert.equal(fromShell({ sender: { mainFrame: navigated }, senderFrame: navigated }, { webContents: { mainFrame: navigated } }), false, 'the shell view, navigated away');
  assert.equal(fromShell({ sender: view.webContents, senderFrame: null }, view), false);
  assert.equal(fromShell({ sender: view.webContents, senderFrame: mainFrame }, null), false, 'before the window exists');
});

test('a guarded invoke from anyone else is refused, a send dropped', () => {
  /** @type {Record<string, Function>} */
  const handlers = {};
  const ipc = { handle: (ch, fn) => { handlers[`h:${ch}`] = fn; }, on: (ch, fn) => { handlers[`o:${ch}`] = fn; } };
  const { handle, on } = guardedIpc(ipc, (e) => e === 'shell');
  const got = [];
  handle('x', (a) => a * 2);
  on('y', (a) => got.push(a));
  assert.equal(handlers['h:x']('shell', 21), 42);
  assert.throws(() => handlers['h:x']('tab', 21), /refused/);
  handlers['o:y']('tab', 1);
  handlers['o:y']('shell', 2);
  assert.deepEqual(got, [2]);
});
