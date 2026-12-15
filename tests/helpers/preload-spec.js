// Runs src/preload/shell.cjs against stand-ins for Electron and calls every function it exposes,
// so a test learns exactly which IPC channel and kind (invoke, send, listen) each window.acc
// call uses. The remote window's map (src/remote/spec.js) is checked against this.
import fs from 'node:fs';
import vm from 'node:vm';

/** @returns {Record<string, any>} the same shape as window.acc, each leaf 'invoke <ch>', 'send <ch>' or 'listen <ch>' */
export function preloadSpec() {
  const code = fs.readFileSync(new URL('../../src/preload/shell.cjs', import.meta.url), 'utf8');
  /** @type {any} */
  let api = null;
  /** @type {string | null} */
  let last = null;
  const ipcRenderer = {
    invoke: (/** @type {string} */ ch) => { last = `invoke ${ch}`; return Promise.resolve(); },
    send: (/** @type {string} */ ch) => { last = `send ${ch}`; },
    on: (/** @type {string} */ ch) => { last = `listen ${ch}`; },
    removeListener: () => {},
  };
  const electron = { contextBridge: { exposeInMainWorld: (/** @type {string} */ _k, /** @type {any} */ v) => { api = v; } }, ipcRenderer };
  const req = (/** @type {string} */ m) => (m === 'electron' ? electron : { injectBrowserAction: () => {} });
  vm.runInNewContext(code, { require: req, location: { protocol: 'https:', host: 'x' } });
  /** @param {any} o @returns {any} */
  const walk = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => {
    if (typeof v !== 'function') return [k, walk(v)];
    last = null;
    v(() => {}, 0, 0);
    return [k, last];
  }));
  return walk(api);
}
