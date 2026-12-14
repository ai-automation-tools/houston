import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STOP_ALL_KEY, menuTemplate } from '../src/main/appmenu.js';

/** Every item in the template, submenus flattened. @param {any[]} items @returns {any[]} */
const flat = (items) => items.flatMap((i) => [i, ...(Array.isArray(i.submenu) ? flat(i.submenu) : [])]);

function build(over = {}) {
  const sent = [];
  const calls = [];
  const template = menuTemplate({
    shortcut: (a) => sent.push(a), closeToTray: true, setCloseToTray: (on) => calls.push(['tray', on]),
    stopAll: () => calls.push(['stopAll']), saveDiagnostics: () => calls.push(['diag']), shellDevTools: () => calls.push(['devtools']), ...over,
  });
  return { template, items: flat(template), sent, calls };
}

test('the menu: VS Code\'s order, no key taken twice, and Ctrl+L and Ctrl+R left to the terminal', () => {
  const { template, items } = build();
  assert.deepEqual(template.map((m) => m.label), ['File', 'Edit', 'View', 'Go', 'Terminal', 'Extensions', 'Help']);
  // The hidden Ctrl+Plus is a second key for Zoom In, not a second use of one key.
  const keys = items.filter((i) => i.accelerator && i.registerAccelerator !== false).map((i) => i.accelerator);
  assert.equal(new Set(keys).size, keys.length, `a key used twice: ${keys}`);
  for (const k of ['CmdOrCtrl+L', 'CmdOrCtrl+R', 'Ctrl+L', 'Ctrl+R']) assert.ok(!keys.includes(k), `${k} belongs to PowerShell`);
  // Edit's keys are shown but not taken, so Ctrl+C stays a terminal's interrupt.
  const copy = items.find((i) => i.label === 'Copy');
  assert.equal(copy.registerAccelerator, false);
  assert.equal(items.find((i) => i.id === 'stop-all').accelerator, STOP_ALL_KEY);
  assert.equal(items.find((i) => i.id === 'close-to-tray').checked, true);
  assert.deepEqual(template.find((m) => m.label === 'Extensions').submenu, [{ label: 'Loading…', enabled: false }]);
});

test('the menu\'s items hand the shell their action, or call what they name', () => {
  const { items, sent, calls } = build({ extensions: [{ label: 'Ad blocking' }] });
  items.find((i) => i.label === 'New Tab').click();
  items.find((i) => i.label === 'Last Tab').click();
  items.find((i) => i.id === 'close-to-tray').click({ checked: false });
  items.find((i) => i.id === 'stop-all').click();
  items.find((i) => i.label === 'Save Diagnostics Bundle').click();
  assert.deepEqual(sent, ['new-tab', 'tab-last']);
  assert.deepEqual(calls, [['tray', false], ['stopAll'], ['diag']]);
  assert.ok(items.some((i) => i.label === 'Ad blocking'));
});
