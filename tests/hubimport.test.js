import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SERVER_KEYS, importedConfig, parseHubJson, projectFolder } from '../src/shared/hubimport.js';
import { hasOwnHub, importHubConfig } from '../src/main/projecthub/import.js';
import { launchNative } from '../src/main/projecthub/open-native.mjs';
import { browserDirs, listSources, readSource } from '../src/main/projecthub/webmarks.mjs';

test("an imported Hub config keeps everything but the server's own keys", () => {
  const out = importedConfig(parseHubJson('\uFEFF{"name":"Mine","port":4273,"base":"D:/Work","allowedHosts":["pc"],"frameAncestors":["http://localhost:9005"],"maxDepth":6,"folderIcons":{"Notes":"book"}}'));
  assert.deepEqual(out, { name: 'Mine', base: 'D:/Work', maxDepth: 6, folderIcons: { Notes: 'book' } });
  for (const k of SERVER_KEYS) assert.equal(k in out, false, k);
  assert.throws(() => importedConfig([]), /isn't a Project Hub config/);
  assert.throws(() => importedConfig(null), /isn't a Project Hub config/);
  assert.throws(() => importedConfig({ name: 'x' }), /no base folder/);
});

test('a project folder name copies only as a plain folder name', () => {
  assert.equal(projectFolder('acme'), 'acme');
  assert.equal(projectFolder('Acme Tools'), 'Acme Tools');
  for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'C:', 'x.', 'x ', 'a\u0000b', 'a'.repeat(101), 7]) assert.equal(projectFolder(bad), null, JSON.stringify(bad));
});

test("importing a Hub copies its config, projects and favorites into the profile, once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-import-'));
  const notes = path.join(dir, 'Notes').replaceAll('\\', '/');
  fs.mkdirSync(notes);
  try {
    // A Hub laid out as on a real machine: Project-Hub/ holds its config and favorites, projects/ sits beside it.
    const hubDir = path.join(dir, 'Hub', 'Project-Hub');
    fs.mkdirSync(hubDir, { recursive: true });
    const from = path.join(hubDir, 'hub.config.json');
    fs.writeFileSync(from, JSON.stringify({ name: 'Mine', port: 4273, base: dir.replaceAll('\\', '/'), allowedHosts: ['pc'], sharedRoots: [{ name: 'Notes', dir: notes }] }));
    fs.writeFileSync(path.join(hubDir, 'favorites.json'), JSON.stringify([{ name: 'Favorites bar', children: [{ name: 'Ex', url: 'https://example.com/' }, { name: 'Bad', url: 'javascript:alert(1)' }] }]));
    fs.mkdirSync(path.join(dir, 'Hub', 'projects', 'acme'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Hub', 'projects', 'acme', 'hub.config.json'), JSON.stringify({ name: 'acme', dir: notes }));
    fs.mkdirSync(path.join(dir, 'Hub', 'projects', 'empty'));

    const target = path.join(dir, 'profile', 'projecthub', 'config', 'hub.config.json');
    assert.deepEqual(await importHubConfig(from, target), { folders: 1, projects: 1, favorites: true });
    const config = JSON.parse(fs.readFileSync(target, 'utf8'));
    assert.equal(config.port, undefined);
    assert.equal(config.allowedHosts, undefined);
    assert.equal(config.sharedRoots[0].dir, notes);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'profile', 'projecthub', 'projects', 'acme', 'hub.config.json'), 'utf8')).name, 'acme');
    const favs = JSON.parse(fs.readFileSync(path.join(path.dirname(target), 'favorites.json'), 'utf8'));
    assert.deepEqual(favs, [{ name: 'Favorites bar', children: [{ name: 'Ex', url: 'https://example.com/' }] }], 'only web links come in');
    await assert.rejects(importHubConfig(from, target), /already has its own Project Hub/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the import goes over a new profile's empty config, never over folders or projects it already has", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-import-own-'));
  try {
    const from = path.join(dir, 'Hub', 'hub.config.json');
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, JSON.stringify({ base: dir.replaceAll('\\', '/'), sharedRoots: [{ name: 'Here', dir: dir.replaceAll('\\', '/') }] }));
    const target = path.join(dir, 'profile', 'projecthub', 'config', 'hub.config.json');
    assert.equal(hasOwnHub(target), false, 'no config yet');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, JSON.stringify({ base: 'C:/Users/dev' }));
    assert.equal(hasOwnHub(target), false, 'the empty config a new profile starts with');
    fs.mkdirSync(path.join(dir, 'profile', 'projecthub', 'projects', 'acme'), { recursive: true });
    assert.equal(hasOwnHub(target), true, 'a project counts');
    fs.rmSync(path.join(dir, 'profile', 'projecthub', 'projects'), { recursive: true });
    fs.writeFileSync(target, '{ not json');
    assert.equal(hasOwnHub(target), true, "a config that can't be read is never overwritten");
    fs.writeFileSync(target, JSON.stringify({ base: 'C:/Users/dev' }));
    assert.deepEqual(await importHubConfig(from, target), { folders: 1, projects: 0, favorites: false });
    assert.equal(hasOwnHub(target), true);
    await assert.rejects(importHubConfig(from, target), /already has its own Project Hub/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a Hub config the scanner would refuse leaves the profile as it was', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-import-bad-'));
  try {
    const from = path.join(dir, 'hub.config.json');
    fs.writeFileSync(from, JSON.stringify({ base: 'D:/Work', maxDepth: 99 }));
    const target = path.join(dir, 'profile', 'config', 'hub.config.json');
    await assert.rejects(importHubConfig(from, target), /maxDepth/);
    assert.deepEqual(fs.readdirSync(path.dirname(target)), [], 'no config and no staged file');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('opening a file runs the fixed PowerShell script by its full path, the path only in the environment', async () => {
  /** @type {any[]} */
  const seen = [];
  const execute = /** @type {any} */ ((/** @type {any[]} */ ...a) => { seen.push(a); a[3](null); });
  await launchNative('D:/Work/notes.md', 'reveal', { powershell: 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe', env: { PATH: 'x' }, execute });
  const [file, args, opts] = seen[0];
  assert.equal(file, 'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe');
  assert.ok(!args.join(' ').includes('notes.md'), 'the path is never in the arguments');
  assert.equal(opts.env.HUB_OPEN_PATH, path.win32.normalize('D:/Work/notes.md'));
  assert.equal(opts.env.PATH, 'x');
  await assert.rejects(launchNative('D:/x', /** @type {any} */ ('run'), { powershell: 'p', env: {}, execute }), /unsupported/);
  assert.equal(seen.length, 1);
});

test("browser bookmarks come from each profile's Bookmarks file, web links only", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'houston-webmarks-'));
  try {
    const dirs = browserDirs({ platform: 'win32', home: dir, localAppData: dir });
    const chrome = /** @type {{ dir: string }} */ (dirs.find((d) => d.key === 'chrome')).dir;
    fs.mkdirSync(path.join(chrome, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(chrome, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }));
    fs.writeFileSync(path.join(chrome, 'Default', 'Bookmarks'), JSON.stringify({ roots: { bookmark_bar: { name: 'Bar', children: [{ type: 'url', name: 'Ex', url: 'https://example.com/' }, { type: 'url', name: 'Js', url: 'javascript:x' }] } } }));
    const sources = listSources(dirs);
    assert.deepEqual(sources.map((s) => [s.id, s.label]), [['chrome:Default', 'Chrome — Work']]);
    assert.deepEqual(readSource(sources[0]), [{ name: 'Bar', children: [{ name: 'Ex', url: 'https://example.com/' }] }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
