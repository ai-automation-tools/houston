import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TERM_DEFAULTS, layoutPatch, layoutPrefs, prefChange, termOptions, terminalStart } from '../src/shared/prefs.js';

const ctx = { shells: ['pwsh', 'cmd'] };

test('layoutPrefs falls back to the defaults for missing or hand-broken values', () => {
  assert.deepEqual(layoutPrefs({}), { theme: 'system', startTab: 'restore', startTerminal: true, defaultShell: '', tabLabels: 'both', menuBar: 'alt', terminalFolder: '', dotsFirst: false, browserBookmarks: true, homeSections: ['attention', 'links', 'recent', 'workspaces', 'agents', 'runs', 'feed', 'news'], ...TERM_DEFAULTS });
  assert.deepEqual(layoutPrefs({ theme: 'dark', startTab: 'start', startTerminal: false, defaultShell: 'cmd', tabLabels: 'both', menuBar: 'alt', terminalFolder: '', dotsFirst: true, homeSections: ['runs', 'junk', 'attention'] }), { theme: 'dark', startTab: 'start', startTerminal: false, defaultShell: 'cmd', tabLabels: 'both', menuBar: 'alt', terminalFolder: '', dotsFirst: true, browserBookmarks: true, homeSections: ['attention', 'runs'], ...TERM_DEFAULTS });
  assert.deepEqual(layoutPrefs({ theme: 'neon', startTab: 'x', startTerminal: 'no', defaultShell: 3, tabLabels: 'big', menuBar: 'hidden', dotsFirst: 'yes' }), { theme: 'system', startTab: 'restore', startTerminal: true, defaultShell: '', tabLabels: 'both', menuBar: 'alt', terminalFolder: '', dotsFirst: false, browserBookmarks: true, homeSections: ['attention', 'links', 'recent', 'workspaces', 'agents', 'runs', 'feed', 'news'], ...TERM_DEFAULTS });
});

test('prefChange sends each window choice to layout.json, checked', () => {
  assert.deepEqual(prefChange('closeToTray', false, ctx), { file: 'layout', key: 'closeToTray', value: false });
  assert.deepEqual(prefChange('theme', 'light', ctx), { file: 'layout', key: 'theme', value: 'light' });
  assert.deepEqual(prefChange('defaultShell', 'cmd', ctx), { file: 'layout', key: 'defaultShell', value: 'cmd' });
  assert.deepEqual(prefChange('tabLabels', 'names', ctx), { file: 'layout', key: 'tabLabels', value: 'names' });
  assert.throws(() => prefChange('tabLabels', 'huge', ctx), /icons, names, both/);
  for (const mode of ['alt', 'always', 'never']) assert.deepEqual(prefChange('menuBar', mode, ctx), { file: 'layout', key: 'menuBar', value: mode });
  assert.throws(() => prefChange('menuBar', 'hidden', ctx), /alt, always, never/);
  assert.deepEqual(layoutPrefs({ menuBar: 'never' }).menuBar, 'never');
  assert.deepEqual(prefChange('dotsFirst', true, ctx), { file: 'layout', key: 'dotsFirst', value: true });
  assert.throws(() => prefChange('dotsFirst', 'yes', ctx), /on or off/);
  assert.deepEqual(prefChange('browserBookmarks', false, ctx), { file: 'layout', key: 'browserBookmarks', value: false });
  assert.throws(() => prefChange('browserBookmarks', 'off', ctx), /on or off/);
  assert.equal(layoutPrefs({ browserBookmarks: false }).browserBookmarks, false, 'only an explicit off turns them off');
  assert.deepEqual(prefChange('homeSections', ['news', 'attention'], ctx), { file: 'layout', key: 'homeSections', value: ['attention', 'news'] });
  assert.deepEqual(prefChange('homeSections', [], ctx), { file: 'layout', key: 'homeSections', value: [] });
  for (const bad of ['runs', ['runs', 'runs'], ['highlights'], null]) assert.throws(() => prefChange('homeSections', bad, ctx), /Home's sections/);
  assert.deepEqual(layoutPrefs({ homeSections: [] }).homeSections, []);
  // The start page's old cards aren't Home's sections: every section shows until Settings saves a list.
  assert.deepEqual(layoutPrefs({ startCards: ['runs'] }).homeSections.length, 8);
  assert.throws(() => prefChange('adBlock', 'yes', ctx), /on or off/);
  assert.throws(() => prefChange('theme', 'neon', ctx), /system, light, dark/);
  assert.throws(() => prefChange('startTab', 'blank', ctx), /restore, start/);
  assert.throws(() => prefChange('defaultShell', 'C:\\Windows\\evil.exe', ctx), /Not a shell/);
});

test('prefChange checks sources the way settings.json is read, and empty means the default', () => {
  // Project Hub is built in (ADR-005): there is no address to set.
  assert.throws(() => prefChange('hubUrl', 'http://localhost:4300/', ctx), /can't be changed/);

  assert.deepEqual(prefChange('quickLinks', [{ label: ' Docs ', url: 'https://example.com/docs/' }], ctx).value, [{ label: 'Docs', url: 'https://example.com/docs' }]);
  assert.throws(() => prefChange('quickLinks', [{ label: 'x', url: 'javascript:alert(1)' }], ctx), /Row 1's address/);
  assert.throws(() => prefChange('quickLinks', [{ label: '', url: 'https://example.com' }], ctx), /Row 1 needs a name/);
  assert.throws(() => prefChange('quickLinks', Array(13).fill({ label: 'a', url: 'https://example.com' }), ctx), /At most 12/);
  assert.throws(() => prefChange('quickLinks', 'https://example.com', ctx), /must be a list/);

  assert.deepEqual(prefChange('newsSources', [{ label: 'Digest', url: 'D:\\notes\\digest.md' }], ctx).value, [{ label: 'Digest', url: 'D:\\notes\\digest.md' }]);
  assert.throws(() => prefChange('newsSources', [{ label: 'x', url: 'D:\\notes\\..\\secret.md' }], ctx), /Row 1's address/);

  assert.equal(prefChange('feedIndex', 'D:\\feeds\\index.json', ctx).value, 'D:\\feeds\\index.json');
  assert.equal(prefChange('feedIndex', '', ctx).value, undefined);
  assert.throws(() => prefChange('feedIndex', 'index.json', ctx), /absolute path/);
});

test('prefChange refuses anything that is not a preference', () => {
  for (const key of ['grants', 'hardDenies', 'stopAll', 'mcpUrl', 'chatKey', '__proto__', 'layout']) {
    assert.throws(() => prefChange(key, true, ctx), /can't be changed from Settings/, key);
  }
});

test('terminalFolder: the sidebar first folder by default, home, or an absolute folder path', () => {
  assert.deepEqual(prefChange('terminalFolder', 'D:\\AI\\Projects', ctx), { file: 'layout', key: 'terminalFolder', value: 'D:\\AI\\Projects' });
  assert.deepEqual(prefChange('terminalFolder', 'D:/AI/Projects', ctx), { file: 'layout', key: 'terminalFolder', value: 'D:/AI/Projects' });
  assert.deepEqual(prefChange('terminalFolder', 'home', ctx), { file: 'layout', key: 'terminalFolder', value: 'home' });
  assert.deepEqual(prefChange('terminalFolder', '', ctx), { file: 'layout', key: 'terminalFolder', value: undefined });
  for (const bad of ['\\\\server\\share', '//server/share', 'relative\\dir', 'D:\\a\\..\\b', 'D:\\a\nb', 3, null]) {
    assert.throws(() => prefChange('terminalFolder', bad, ctx), /absolute folder path/, String(bad));
  }
  assert.equal(layoutPrefs({}).terminalFolder, '');
  assert.equal(layoutPrefs({ terminalFolder: 'home' }).terminalFolder, 'home');
  assert.equal(layoutPrefs({ terminalFolder: '\\\\server\\share' }).terminalFolder, '');

  const roots = [{ dir: 'D:/AI/Projects' }, { dir: 'D:/AI/Documents' }];
  const home = 'C:\\Users\\dev';
  assert.equal(terminalStart('', roots, home), 'D:/AI/Projects');
  assert.equal(terminalStart('', [], home), home);
  assert.equal(terminalStart('home', roots, home), home);
  assert.equal(terminalStart('D:/AI/Documents', roots, home), 'D:/AI/Documents');
});

test('Settings › Terminal: each choice checked, hand-broken values back to the defaults, and the xterm options it sets', () => {
  assert.deepEqual(prefChange('termRightClick', 'paste', ctx), { file: 'layout', key: 'termRightClick', value: 'paste' });
  assert.deepEqual(prefChange('termRightClick', 'paste-now', ctx), { file: 'layout', key: 'termRightClick', value: 'paste-now' });
  assert.throws(() => prefChange('termRightClick', 'run', ctx), /menu, paste, paste-now/);
  assert.equal(layoutPrefs({ termRightClick: 'paste-now' }).termRightClick, 'paste-now');
  for (const key of ['termCopyOnSelect', 'termConfirmPaste', 'termCursorBlink']) {
    assert.deepEqual(prefChange(key, false, ctx), { file: 'layout', key, value: false });
    assert.throws(() => prefChange(key, 'off', ctx), /on or off/);
  }
  assert.deepEqual(prefChange('termCursor', 'bar', ctx), { file: 'layout', key: 'termCursor', value: 'bar' });
  assert.throws(() => prefChange('termCursor', 'beam', ctx), /block, bar, underline/);
  // The pane's lists send text; only the sizes offered are taken.
  assert.deepEqual(prefChange('termFontSize', '16', ctx), { file: 'layout', key: 'termFontSize', value: 16 });
  assert.deepEqual(prefChange('termScrollback', 10000, ctx), { file: 'layout', key: 'termScrollback', value: 10000 });
  for (const bad of ['17', 0, 200, '1e3', null]) assert.throws(() => prefChange('termFontSize', bad, ctx), /One of/);
  assert.throws(() => prefChange('termScrollback', '999999999', ctx), /One of/);

  const broken = layoutPrefs({ termRightClick: 'x', termCopyOnSelect: 'yes', termConfirmPaste: 0, termFontSize: 99, termCursor: 'beam', termCursorBlink: 'no', termScrollback: -1 });
  assert.deepEqual({ ...broken, termConfirmPaste: true, termCursorBlink: true }, layoutPrefs({}), 'only an explicit false turns the two on-by-default switches off');
  assert.equal(layoutPrefs({ termConfirmPaste: false }).termConfirmPaste, false);
  assert.deepEqual(termOptions(layoutPrefs({ termFontSize: 16, termCursor: 'underline', termCursorBlink: false, termScrollback: 50000 })), { fontSize: 16, cursorStyle: 'underline', cursorBlink: false, scrollback: 50000, screenReaderMode: false });
});

test('layout:save keeps only pane sizes, open panes and the Bookmarks source (HOU-SEC-009)', () => {
  assert.deepEqual(layoutPatch({ sidebarWidth: 300.4, chatOpen: true, bookmarkSource: 'x', adBlock: false, theme: 'dark', closeToTray: false }), { sidebarWidth: 300, chatOpen: true, bookmarkSource: 'x' });
  assert.deepEqual(layoutPatch({ terminalHeight: 'big', chatWidth: Infinity, terminalOpen: 1, sidebarWidth: -5 }), { sidebarWidth: 0 });
  for (const v of [null, 'x', 3]) assert.deepEqual(layoutPatch(v), {});
});

test('the terminal follows Windows: no blink with fewer animations, screen-reader mode when one runs or when asked (HOU-UX-015)', () => {
  const p = layoutPrefs({});
  assert.equal(p.termScreenReader, 'auto');
  assert.equal(termOptions(p).cursorBlink, true);
  assert.equal(termOptions(p, { reducedMotion: true }).cursorBlink, false);
  assert.equal(termOptions(p).screenReaderMode, false);
  assert.equal(termOptions(p, { screenReader: true }).screenReaderMode, true);
  assert.equal(termOptions(layoutPrefs({ termScreenReader: 'off' }), { screenReader: true }).screenReaderMode, false);
  assert.equal(termOptions(layoutPrefs({ termScreenReader: 'on' })).screenReaderMode, true);
  assert.equal(layoutPrefs({ termScreenReader: 'loud' }).termScreenReader, 'auto');
  assert.deepEqual(prefChange('termScreenReader', 'on', { shells: [] }), { file: 'layout', key: 'termScreenReader', value: 'on' });
  assert.throws(() => prefChange('termScreenReader', true, { shells: [] }), /one of auto, on, off/);
});
