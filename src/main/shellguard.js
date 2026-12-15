// The shell's two boundaries: which files acc://shell/ serves, and which senders the IPC channels
// answer. Browser tabs run untrusted pages; they have no preload that exposes these channels, and
// these checks refuse them even if they did. Split from main.js (HOU-ARCH-001).
import fs from 'node:fs';
import path from 'node:path';

/** @typedef {[prefix: string, dir: string][]} Routes */

/**
 * acc://shell/... serves the shell UI from these folders only, first match wins.
 * @param {string} root the checkout
 * @returns {Routes}
 */
export const shellRoutes = (root) => [
  ['/vendor/xterm/', path.join(root, 'node_modules', '@xterm', 'xterm')],
  ['/vendor/addon-fit/', path.join(root, 'node_modules', '@xterm', 'addon-fit')],
  ['/vendor/addon-search/', path.join(root, 'node_modules', '@xterm', 'addon-search')],
  ['/shared/', path.join(root, 'src', 'shared')],
  ['/', path.join(root, 'src', 'renderer')],
];

/**
 * The file an acc://shell/ address names, or null. Every resolved path is checked to stay under
 * its folder, so a crafted URL (`..`, an encoded `%2e%2e%5c`, a drive letter) can't read anything else on disk.
 * @param {string} url
 * @param {Routes} routes
 * @param {(file: string) => boolean} [exists]
 */
export function shellFile(url, routes, exists = fs.existsSync) {
  const u = new URL(url);
  if (u.protocol !== 'acc:' || u.host !== 'shell') return null;
  let pathname;
  try { pathname = decodeURIComponent(u.pathname); } catch { return null; }
  const route = routes.find(([prefix]) => pathname.startsWith(prefix));
  if (!route) return null;
  const [prefix, dir] = route;
  const file = path.resolve(dir, pathname.slice(prefix.length) || 'index.html');
  return file.startsWith(dir + path.sep) && exists(file) ? file : null;
}

/**
 * True only for the shell's own main frame on acc://shell, not just its webContents: a subframe can't speak for it.
 * @param {{ sender: unknown, senderFrame?: { url: string } | null }} e
 * @param {{ webContents: { mainFrame: unknown } } | null} view
 */
export const fromShell = (e, view) => view !== null && e.sender === view.webContents
  && e.senderFrame === view.webContents.mainFrame && Boolean(e.senderFrame?.url.startsWith('acc://shell/'));

/**
 * `handle` and `on` that answer the shell only: anyone else's invoke is refused, their send dropped.
 * @param {{ handle: (ch: string, fn: (e: any, ...a: any[]) => unknown) => void, on: (ch: string, fn: (e: any, ...a: any[]) => void) => void }} ipc
 * @param {(e: any) => boolean} isShell
 */
export function guardedIpc(ipc, isShell) {
  return {
    /** @param {string} channel @param {(...args: any[]) => unknown} fn */
    handle: (channel, fn) => ipc.handle(channel, (e, ...args) => {
      if (!isShell(e)) throw new Error('refused');
      return fn(...args);
    }),
    /** @param {string} channel @param {(...args: any[]) => void} fn */
    on: (channel, fn) => ipc.on(channel, (e, ...args) => { if (isShell(e)) fn(...args); }),
  };
}
