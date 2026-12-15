import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { dataFolders, pairWithCore, secureAppFolder } from '../src/main/bootstrap.js';
import { smokeMenu, smokeMenus, smokePicks } from '../src/main/smokemenus.js';

const APPDATA = path.resolve('C:/Users/dev/AppData/Roaming');

test('the data folder: HOUSTON_USER_DATA, then its old name, then the first name; a smoke run keeps its downloads', () => {
  assert.deepEqual(dataFolders({}, APPDATA), { userData: path.join(APPDATA, 'ai-command-center'), downloads: null });
  assert.equal(dataFolders({ ACC_USER_DATA: 'D:/old', HOUSTON_USER_DATA: 'D:/new' }, APPDATA).userData, 'D:/new');
  assert.equal(dataFolders({ ACC_USER_DATA: 'D:/old' }, APPDATA).userData, 'D:/old');
  assert.deepEqual(dataFolders({ HOUSTON_USER_DATA: 'D:/smoke', ACC_SMOKE_DIR: 'D:/out' }, APPDATA), { userData: 'D:/smoke', downloads: path.join('D:/smoke', 'downloads') });
});

test('the app folder: logged when restricted, renamed env names logged, a failure logged and not fatal', () => {
  const lines = [];
  const errors = [];
  const now = () => new Date(0);
  secureAppFolder({ userData: 'D:/u', log: (l) => lines.push(l), logError: (w) => errors.push(w), secure: () => true, warnings: ['ACC_X is now HOUSTON_X'], now });
  assert.deepEqual(lines, ['1970-01-01T00:00:00.000Z acl restricted the app folder to the operator and SYSTEM\n', '1970-01-01T00:00:00.000Z env ACC_X is now HOUSTON_X\n']);
  secureAppFolder({ userData: 'D:/u', log: () => {}, logError: (w) => errors.push(w), secure: () => { throw new Error('icacls'); }, warnings: [] });
  assert.deepEqual(errors, ['acl']);
});

test('pairing: the key from core-window.key; one that cannot be read is logged once and calls go without it (HOU-SEC-004)', async () => {
  /** @type {() => Promise<string | undefined>} */
  let get = async () => 'unset';
  const errors = [];
  let file = '';
  pairWithCore({
    core: { useWindowKey: (fn) => { get = fn; } }, userData: 'D:/u', storage: {}, logError: (w) => errors.push(w),
    loader: ({ file: f }) => { file = f; return async () => { throw new Error('DPAPI'); }; },
  });
  assert.equal(file, path.join('D:/u', 'core-window.key'));
  assert.equal(await get(), undefined);
  assert.equal(await get(), undefined);
  assert.deepEqual(errors, ['window-key']);
});

test('a smoke run records a menu and clicks the next pick instead of drawing it', () => {
  smokeMenus.length = 0;
  smokePicks.push('Re');
  const clicked = [];
  let closed = 0;
  smokeMenu([{ label: 'Open', click: () => clicked.push('open') }, { type: 'separator' }, { label: 'Rename', click: () => clicked.push('rename') }, { role: 'copy', enabled: false }], () => { closed++; });
  assert.deepEqual(smokeMenus, [['Open', '-', 'Rename', 'copy (off)']]);
  assert.deepEqual([clicked, closed, smokePicks.length], [['rename'], 1, 0]);
});
