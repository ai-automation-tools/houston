import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const css = fs.readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');

/** The `--name: #color` variables in the first `:root { … }` after `from`. @param {number} from */
function colorVars(from) {
  const start = css.indexOf(':root {', from);
  const body = css.slice(start, css.indexOf('}', start));
  return new Set([...body.matchAll(/(--[\w-]+):\s*#/g)].map((m) => m[1]));
}

test('the light theme gives every shell color variable a light value', () => {
  const light = css.indexOf('@media (prefers-color-scheme: light)');
  assert.ok(light > 0, 'styles.css has a light block');
  const dark = colorVars(0);
  assert.ok(dark.size >= 10);
  assert.deepEqual([...dark].filter((v) => !colorVars(light).has(v)), []);
  assert.match(css.slice(light), /color-scheme:\s*light/);
});

/** `--name: #rrggbb` values in the first `:root { … }` after `from`. @param {number} from */
function colorValues(from) {
  const start = css.indexOf(':root {', from);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1], m[2]]));
}

/** WCAG 2 contrast ratio of two #rrggbb colors. @param {string} a @param {string} b */
function contrast(a, b) {
  const lum = (/** @type {string} */ hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('secondary and hint text reach WCAG AA (4.5:1) on every shell background, in both themes', () => {
  for (const [theme, from] of [['dark', 0], ['light', css.indexOf('@media (prefers-color-scheme: light)')]]) {
    const v = colorValues(/** @type {number} */ (from));
    for (const fg of ['--text', '--text-2', '--text-3']) {
      for (const bg of ['--bg', '--panel', '--panel-2']) {
        const ratio = contrast(v[fg], v[bg]);
        assert.ok(ratio >= 4.5, `${theme}: ${fg} ${v[fg]} on ${bg} ${v[bg]} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
});

test('state colours, field edges and badges reach their WCAG ratios in both themes (HOU-UX-010)', () => {
  for (const [theme, from] of [['dark', 0], ['light', css.indexOf('@media (prefers-color-scheme: light)')]]) {
    const v = { ...colorValues(0), ...colorValues(/** @type {number} */ (from)) };
    for (const bg of ['--bg', '--panel', '--panel-2']) {
      for (const fg of ['--bad', '--ok', '--warn', '--accent']) {
        const ratio = contrast(v[fg], v[bg]);
        assert.ok(ratio >= 4.5, `${theme}: ${fg} ${v[fg]} as text on ${bg} is ${ratio.toFixed(2)}:1`);
      }
    }
    for (const bg of ['--bg', '--panel']) {
      const ratio = contrast(v['--field-border'], v[bg]);
      assert.ok(ratio >= 3, `${theme}: --field-border on ${bg} is ${ratio.toFixed(2)}:1`);
    }
    // Badges print --bg on their colour.
    for (const badge of ['--bad', '--warn']) assert.ok(contrast(v['--bg'], v[badge]) >= 4.5, `${theme}: badge text on ${badge}`);
  }
  assert.match(css, /\.tab-badge \{[^}]*color: var\(--bg\)/);
  assert.match(css, /@media \(forced-colors: active\)/);
});

/**
 * Runs the demo's src/demo/theme.js (a classic script) against a fake page: one
 * stylesheet with the light block and a print block, and a fake localStorage.
 * @param {Record<string, string>} stored
 */
function demoTheme(stored) {
  const light = { media: { mediaText: '(prefers-color-scheme: light)' } };
  const print = { media: { mediaText: 'print' } };
  const style = {}; // a style rule, no media
  const store = { ...stored };
  const localStorage = {
    getItem: (/** @type {string} */ k) => (k in store ? store[k] : null),
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => { store[k] = String(v); },
    removeItem: (/** @type {string} */ k) => { delete store[k]; },
  };
  const blocked = { get cssRules() { throw new Error('SecurityError'); } };
  /** @type {any} */
  const ctx = { document: { styleSheets: [blocked, { cssRules: [style, light, print] }] }, localStorage };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(new URL('../src/demo/theme.js', import.meta.url), 'utf8'), ctx);
  return { api: ctx.houstonDemoTheme, light, print, store };
}

test('the demo theme is saved as houston.theme and switches the light block on or off', () => {
  // Nothing saved: the page follows the browser.
  let t = demoTheme({});
  assert.equal(t.api.KEY, 'houston.theme');
  assert.equal(t.api.get(), 'system');
  assert.equal(t.light.media.mediaText, '(prefers-color-scheme: light)');

  // A saved choice is on before anything else runs, and other media blocks are left alone.
  t = demoTheme({ 'houston.theme': 'dark' });
  assert.equal(t.api.get(), 'dark');
  assert.equal(t.light.media.mediaText, 'not all');
  assert.equal(t.print.media.mediaText, 'print');

  t.api.set('light');
  assert.equal(t.store['houston.theme'], 'light');
  assert.equal(t.light.media.mediaText, 'all');
  t.api.set('system');
  assert.deepEqual(t.store, {});
  assert.equal(t.light.media.mediaText, '(prefers-color-scheme: light)');

  // A hand-edited or junk value reads as system and is never stored.
  for (const junk of ['Light', 'blue', '', '{"x":1}']) {
    t = demoTheme({ 'houston.theme': junk });
    assert.equal(t.api.get(), 'system', junk);
    assert.equal(t.light.media.mediaText, '(prefers-color-scheme: light)', junk);
  }
  t.api.set('<script>');
  assert.deepEqual(t.store, {});
});
