// The browser demo's Light | Dark switch. The app's is Settings › General › Theme,
// applied by nativeTheme; a browser page can't set that, so the demo turns the
// stylesheets' `prefers-color-scheme` blocks on or off instead: always on for light,
// never for dark, as written for system. A classic script loaded right after
// styles.css (demoHtml()), so it runs before the first paint and nothing flashes.
// The choice is the one thing the demo stores: `houston.theme` in localStorage,
// a display preference and nothing else. The demo's Settings pane calls
// `houstonDemoTheme.set()` (acc.js).
(() => {
  const KEY = 'houston.theme';
  /** @type {WeakMap<CSSMediaRule, string>} the media text each rule was written with */
  const written = new WeakMap();

  /** @param {unknown} v @returns {'system' | 'light' | 'dark'} */
  const theme = (v) => (v === 'light' || v === 'dark' ? v : 'system');

  /** @param {'system' | 'light' | 'dark'} t */
  function apply(t) {
    for (const sheet of Array.from(document.styleSheets)) {
      let rules;
      try { rules = Array.from(sheet.cssRules); } catch { continue; } // a cross-origin sheet
      for (const r of rules) {
        const rule = /** @type {CSSMediaRule} */ (r);
        if (!rule.media) continue;
        if (!written.has(rule)) written.set(rule, rule.media.mediaText);
        const text = /** @type {string} */ (written.get(rule));
        if (!/prefers-color-scheme:\s*light/.test(text)) continue;
        rule.media.mediaText = t === 'light' ? 'all' : t === 'dark' ? 'not all' : text;
      }
    }
  }

  /** @returns {'system' | 'light' | 'dark'} */
  function get() {
    try { return theme(localStorage.getItem(KEY)); } catch { return 'system'; }
  }

  /** @param {unknown} v */
  function set(v) {
    const t = theme(v);
    try {
      if (t === 'system') localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, t);
    } catch { /* storage off: the choice lasts until reload */ }
    apply(t);
  }

  apply(get());
  /** @type {any} */ (globalThis).houstonDemoTheme = { get, set, KEY };
})();
