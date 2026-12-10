// Chrome extension support for the browse session: electron-chrome-extensions for the
// chrome.* APIs, electron-chrome-web-store so the Web Store's "Add to Chrome" button
// installs into this app. See docs/decisions/adr-001-electron-shell.md for the licence
// choice and what's known not to work.

import { app, dialog, nativeImage } from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendLog } from './applog.js';
import { manifestIconPath } from '../shared/extensionicon.js';
import { SUPPORTED_EXTENSIONS, addedPermissions, extensionPermissions, permissionText, unsupportedExtensions } from '../shared/extensionlist.js';
import { store } from './store.js';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';
import { installChromeWebStore, uninstallExtension, updateExtensions } from 'electron-chrome-web-store';

/**
 * @param {{
 *   browseSession: import('electron').Session,
 *   shellSession: import('electron').Session,
 *   window: import('electron').BaseWindow,
 *   tabs: import('./tabs.js').Tabs,
 * }} opts
 */
export async function setupExtensions({ browseSession, shellSession, window, tabs }) {
  const extensions = new ElectronChromeExtensions({
    // The library is MIT since 4.10 and ignores this; Houston is GPL-3.0-or-later by choice (ADR-001).
    license: 'GPL-3.0',
    session: browseSession,
    async createTab(details) {
      const tab = tabs.create(details.url || 'about:blank', { activate: details.active !== false });
      return [tab.view.webContents, /** @type {any} */ (window)];
    },
    selectTab(wc) {
      tabs.activate(wc.id);
    },
    removeTab(wc) {
      tabs.close(wc.id);
    },
    async createWindow(details) {
      // One window by design: extension "windows" open as tabs.
      const urls = Array.isArray(details.url) ? details.url : [details.url || 'about:blank'];
      for (const u of urls) tabs.create(u);
      return /** @type {any} */ (window);
    },
  });
  tabs.attachExtensions(extensions);

  // After the library's preloads (which the constructor registers), so `chrome` is filled in.
  const aliasBrowser = fileURLToPath(new URL('../preload/extension-browser.cjs', import.meta.url));
  browseSession.registerPreloadScript({ id: 'acc-browser-alias-sw', type: 'service-worker', filePath: aliasBrowser });
  browseSession.registerPreloadScript({ id: 'acc-browser-alias-frame', type: 'frame', filePath: aliasBrowser });

  // Errors from extension workers and pages (popups, options) go to logs/extensions.log.
  // A popup that spins or a worker that stalls shows nothing anywhere else.
  const log = (/** @type {string} */ where, /** @type {unknown} */ msg) =>
    appendLog('extensions.log', `${new Date().toISOString()} ${where} ${String(msg).slice(0, 500).replace(/\r?\n/g, ' ')}\n`);
  browseSession.serviceWorkers.on('console-message', (_e, d) => {
    if (d.level === 3) log(d.sourceUrl, d.message);
  });
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => {
      if (e.level === 'error' && wc.getURL().startsWith('chrome-extension://')) log(wc.getURL(), e.message);
    });
  });

  // The shell's <browser-action-list> loads extension icons over crx://, from the library.
  // An MV3 extension that sets its icon from image data (Rakuten and AdBlock do) leaves it
  // with no image ("not yet supported"), and the button showed a grey letter with its badge
  // hanging off it; serve that extension's manifest icon instead.
  shellSession.protocol.handle('crx', async (req) => {
    const res = await extensions.api.browserAction.handleCRXRequest(req);
    if (res.ok) return res;
    const url = new URL(req.url);
    const [, id, size] = url.pathname.split('/');
    const ext = url.hostname === 'extension-icon' ? (browseSession.extensions ?? browseSession).getExtension(id) : null;
    const rel = ext && manifestIconPath(ext.manifest, Number(size) || 32);
    const file = ext && rel ? path.join(ext.path, rel) : '';
    if (!ext || !file.startsWith(ext.path + path.sep)) return res;
    const img = nativeImage.createFromPath(file);
    return img.isEmpty() ? res : new Response(img.toPNG(), { headers: { 'content-type': 'image/png' } });
  });

  // Loads everything previously installed from the Web Store, and makes the store's
  // install button work inside a tab. The allowlist refuses an install of anything not
  // supported (D-02); it doesn't stop the load at start, so an unsupported one already on
  // disk is unloaded here and stays on disk until it is removed.
  // An install shows what the extension may do and defaults to Cancel (HOU-SEC-008).
  const ask = async (/** @type {string} */ message, /** @type {string[]} */ perms, /** @type {string} */ yes) =>
    (await dialog.showMessageBox(/** @type {any} */ (window), { type: 'warning', message, detail: `It will be able to:\n${permissionText(perms)}\n\nIt runs in every browse tab, including one an agent is attached to.`, buttons: ['Cancel', yes], defaultId: 0, cancelId: 0, noLink: true })).response === 1;
  const beforeInstall = async (/** @type {{ id: string, localizedName: string, manifest: any }} */ d) => {
    const perms = extensionPermissions(d.manifest);
    if (!(await ask(`Add ${d.localizedName}?`, perms, 'Add extension'))) { log('install', `${d.id} ${d.localizedName} cancelled`); return { action: /** @type {const} */ ('deny') }; }
    store.saveExtensionPermissions(d.id, perms);
    return { action: /** @type {const} */ ('allow') };
  };
  // An update loads the new version in place. One that asks for more than was allowed is unloaded
  // and held until it's confirmed; one seen for the first time (installed before this check, or by
  // the smoke run) is recorded as it is.
  // ponytail: held after it loads, so for a moment its new version runs; a pre-load hook needs the library's updater to call one.
  browseSession.extensions.on('extension-loaded', (_e, ext) => {
    const now = extensionPermissions(ext.manifest);
    const was = store.extensionPermissions()[ext.id];
    if (!was) { store.saveExtensionPermissions(ext.id, now); return; }
    const more = addedPermissions(was, now);
    if (!more.length) return;
    // Out of the load event's own dispatch before unloading it.
    setImmediate(() => browseSession.extensions.removeExtension(ext.id));
    log('update', `${ext.id} ${ext.name} ${ext.version} held: it asks for ${more.join(', ')}`);
    ask(`${ext.name} was updated and now asks for more`, more, 'Allow and turn it on').then(async (ok) => {
      if (!ok) return;
      store.saveExtensionPermissions(ext.id, now);
      await browseSession.extensions.loadExtension(ext.path);
    }).catch((err) => log('update', `${ext.id}: ${err instanceof Error ? err.message : err}`));
  });
  await installChromeWebStore({ session: browseSession, allowlist: [...SUPPORTED_EXTENSIONS.keys()], beforeInstall });
  for (const ext of unsupportedExtensions(browseSession.extensions.getAllExtensions())) {
    browseSession.extensions.removeExtension(ext.id);
    log('unsupported', `${ext.id} ${ext.name} not loaded: it isn't on the supported list (src/shared/extensionlist.js)`);
  }
  updateExtensions(browseSession).catch((err) => console.error('[extensions] update check failed:', err));

  return extensions;
}

const WEB_STORE = 'https://chromewebstore.google.com';

/**
 * The app menu's Extensions submenu: a way to the Web Store, then each installed
 * extension with its options page, store page and Remove. The toolbar's own right-click
 * menu can't remove one (electron-chrome-extensions shows Remove only in development).
 * @param {import('electron').Session} browseSession
 * @param {import('./tabs.js').Tabs} tabs
 * @param {import('electron').BaseWindow} window
 * @returns {import('electron').MenuItemConstructorOptions[]}
 */
export function extensionsMenu(browseSession, tabs, window) {
  const installed = browseSession.extensions.getAllExtensions().sort((a, b) => a.name.localeCompare(b.name));
  return [
    { label: 'Get extensions…', click: () => tabs.create(WEB_STORE) },
    { label: `Supported: ${[...SUPPORTED_EXTENSIONS.values()].join(', ')}`, enabled: false },
    { type: 'separator' },
    ...(installed.length ? installed.map((ext) => {
      const options = ext.manifest.options_ui?.page || ext.manifest.options_page;
      return {
        label: `${ext.name} ${ext.version}`,
        submenu: [
          { label: 'Options', enabled: Boolean(options), click: () => tabs.create(`${ext.url}${options}`) },
          { label: 'Web Store page', click: () => tabs.create(`${WEB_STORE}/detail/${ext.id}`) },
          { type: 'separator' },
          { label: 'Remove…', click: () => removeExtension(browseSession, window, ext) },
        ],
      };
    }) : [{ label: 'None installed', enabled: false }]),
  ];
}

/**
 * @param {import('electron').Session} browseSession
 * @param {import('electron').BaseWindow} window
 * @param {import('electron').Extension} ext
 */
async function removeExtension(browseSession, window, ext) {
  const { response } = await dialog.showMessageBox(/** @type {any} */ (window), {
    type: 'question',
    buttons: ['Remove', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    message: `Remove ${ext.name}?`,
    detail: 'It is uninstalled from Houston. You can add it again from the Web Store.',
  });
  if (response !== 0) return;
  try {
    // Deletes it from Extensions/ as well as unloading it, so it doesn't come back at start.
    await uninstallExtension(ext.id, { session: browseSession });
  } catch (err) {
    console.error(`[extensions] removing ${ext.id} failed:`, err);
    dialog.showErrorBox('Couldn’t remove the extension', err instanceof Error ? err.message : String(err));
  }
}

/** @param {import('electron').Session} browseSession */
export function listExtensions(browseSession) {
  return browseSession.extensions.getAllExtensions().map((e) => ({ id: e.id, name: e.name, version: e.version }));
}
