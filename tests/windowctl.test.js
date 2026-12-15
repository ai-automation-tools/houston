import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWindowControls } from '../src/main/windowctl.js';

function fakeWin({ minimized = false, visible = true, focused = false } = {}) {
  const calls = [];
  /** @type {Record<string, () => void>} */
  const onceFns = {};
  const w = {
    calls, onceFns,
    isMinimized: () => minimized, restore: () => calls.push('restore'), show: () => calls.push('show'), hide: () => calls.push('hide'), focus: () => calls.push('focus'),
    isDestroyed: () => false, isVisible: () => visible, isFocused: () => focused,
    flashFrame: (on) => calls.push(`flash:${on}`), once: (ev, fn) => { onceFns[ev] = fn; },
    setAutoHideMenuBar: (on) => calls.push(`autohide:${on}`), setMenuBarVisibility: (on) => calls.push(`visible:${on}`),
  };
  return w;
}

/** @param {{ w?: any, supported?: boolean, closeToTray?: boolean }} [o] */
function setup({ w = fakeWin(), supported = true, closeToTray = true } = {}) {
  const layout = { closeToTray };
  const notes = [];
  const menuItem = { checked: closeToTray };
  const trayMenus = [];
  let stops = 0;
  let quits = 0;
  const ctl = createWindowControls({
    win: () => w, store: { layout: () => layout, saveLayout: (p) => Object.assign(layout, p) },
    stopAll: () => { stops++; }, quit: () => { quits++; },
    buildMenu: (t) => t, appMenuItem: (id) => (id === 'close-to-tray' ? menuItem : null),
    notification: (o) => { if (!supported) return null; const n = { ...o, handlers: {}, shown: false, on: (ev, fn) => { n.handlers[ev] = fn; }, show: () => { n.shown = true; } }; notes.push(n); return n; },
    tray: async () => ({ setToolTip: () => {}, setContextMenu: (m) => trayMenus.push(m), on: () => {}, destroy: () => {} }),
  });
  return { ctl, w, layout, notes, menuItem, trayMenus, stops: () => stops, quits: () => quits };
}

test('the nudge: nothing when the window is in front; else flash, a short notification that only shows the window (HOU-UX-002)', () => {
  const front = setup({ w: fakeWin({ focused: true }) });
  front.ctl.nudge('x');
  assert.deepEqual([front.w.calls, front.notes], [[], []]);
  const s = setup({ w: fakeWin({ visible: false, minimized: true }) });
  s.ctl.nudge('a'.repeat(500));
  assert.deepEqual(s.w.calls, ['flash:true']);
  assert.equal(s.notes[0].body.length, 200);
  assert.ok(s.notes[0].body.endsWith('…') && s.notes[0].shown);
  s.notes[0].handlers.click();
  assert.deepEqual(s.w.calls.slice(1), ['restore', 'show', 'focus']);
  s.w.onceFns.focus();
  assert.equal(s.w.calls.at(-1), 'flash:false');
  // Where Windows can't show a notification, the flash still happens.
  const none = setup({ w: fakeWin({ visible: false }), supported: false });
  none.ctl.nudge('x');
  assert.deepEqual(none.w.calls, ['flash:true']);
});

test('close to tray: only with a tray, the setting on, and not quitting; the menus follow the setting', async () => {
  const s = setup();
  assert.equal(s.ctl.hidesOnClose(), false, 'no tray yet: closing would leave nothing to reopen');
  await s.ctl.createTray();
  assert.equal(s.ctl.hidesOnClose(), true);
  const tray = s.trayMenus[0];
  assert.deepEqual(tray.map((i) => i.label ?? i.type), ['Show Houston', 'Stop all agent sessions', 'Close to tray', 'separator', 'Quit Houston']);
  tray[2].click({ checked: false });
  assert.deepEqual([s.layout.closeToTray, s.menuItem.checked, s.trayMenus.at(-1)[2].checked], [false, false, false]);
  assert.equal(s.ctl.hidesOnClose(), false);
  s.ctl.setCloseToTray(true);
  s.ctl.beginQuit();
  assert.equal(s.ctl.hidesOnClose(), false, 'a real quit goes through');
  tray[1].click();
  tray[4].click();
  assert.deepEqual([s.stops(), s.quits()], [1, 1]);
});

test('the menu bar: always shown, shown on Alt, or never', () => {
  const s = setup();
  for (const mode of ['always', 'alt', 'never']) s.ctl.applyMenuBar(/** @type {any} */ (mode));
  assert.deepEqual(s.w.calls, ['autohide:false', 'visible:true', 'autohide:true', 'visible:false', 'autohide:false', 'visible:false']);
});
