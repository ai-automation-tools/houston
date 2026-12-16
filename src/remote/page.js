// Turns the app's src/renderer/index.html into the remote window's page (ADR-007): remote/install.js
// (window.acc over HTTP) before app.js, and the remote stylesheet. Module scripts run in document
// order, so app.js finds window.acc. Like src/demo/page.js, each anchor must be there exactly once.

/**
 * @param {string} html the app's index.html
 * @returns {string}
 */
export function remoteHtml(html) {
  /** @type {[string, string][]} */
  const edits = [
    ['<title>Houston</title>', '<title>Houston · remote</title>\n  <meta name="viewport" content="width=device-width, initial-scale=1, interactive-widget=resizes-content">'],
    ['<script type="module" src="app.js"></script>',
      '<link rel="stylesheet" href="remote/remote.css">\n  <script type="module" src="remote/install.js"></script>\n  <script type="module" src="app.js"></script>'],
  ];
  let out = html;
  for (const [from, to] of edits) {
    if (out.split(from).length !== 2) throw new Error(`remoteHtml: expected "${from}" once in index.html`);
    out = out.replace(from, to);
  }
  return out;
}
