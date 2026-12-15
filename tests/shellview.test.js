import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShellView } from '../src/main/shellview.js';

function setup() {
  /** @type {Record<string, Function>} */
  const on = {};
  const tabs = [];
  const menus = [];
  const bounds = [];
  let size = { width: 1500, height: 900 };
  class View {
    /** @param {{ webPreferences: any }} opts */
    constructor(opts) {
      this.opts = opts;
      this.webContents = { on: (ev, fn) => { on[ev] = fn; }, setWindowOpenHandler: (fn) => { on.open = fn; } };
    }
    /** @param {any} b */
    setBounds(b) { bounds.push(b); }
  }
  const added = [];
  const win = { contentView: { addChildView: (v) => added.push(v) }, getContentBounds: () => size, on: (ev, fn) => { on[`win:${ev}`] = fn; } };
  const view = createShellView({ View, win, root: 'C:/houston', openTab: (u) => tabs.push(u), showMenu: (t) => menus.push(t) });
  return { view, on, tabs, menus, bounds, added, resize: (w, h) => { size = { width: w, height: h }; on['win:resize'](); } };
}

test('the shell view is isolated, with no Node in the page', () => {
  const { view, added } = setup();
  const p = view.opts.webPreferences;
  assert.deepEqual([p.contextIsolation, p.nodeIntegration], [true, false]);
  assert.match(p.preload.replaceAll('\\', '/'), /src\/preload\/shell\.cjs$/);
  assert.deepEqual(added, [view]);
});

test('the shell never navigates away; a window it opens becomes a tab', () => {
  const s = setup();
  let prevented = false;
  s.on['will-navigate']({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.deepEqual(s.on.open({ url: 'https://example.com/' }), { action: 'deny' });
  assert.deepEqual(s.tabs, ['https://example.com/']);
});

test('the edit menu only for an editable field; the view follows the window size', () => {
  const s = setup();
  s.on['context-menu']({}, { isEditable: false, editFlags: {} });
  s.on['context-menu']({}, { isEditable: true, editFlags: { canCut: false, canCopy: true, canPaste: true, canSelectAll: true } });
  assert.equal(s.menus.length, 1);
  assert.deepEqual(s.menus[0].map((i) => i.role ?? i.type), ['cut', 'copy', 'paste', 'separator', 'selectAll']);
  assert.equal(s.menus[0][0].enabled, false);
  s.resize(800, 480);
  assert.deepEqual(s.bounds, [{ x: 0, y: 0, width: 1500, height: 900 }, { x: 0, y: 0, width: 800, height: 480 }]);
});
