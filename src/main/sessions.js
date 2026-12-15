// The browser sessions' hardening: the browse session and the MCP agent's both run untrusted pages,
// so every permission is denied but the few src/shared/permissions.js allows, and every file:
// request is checked before it's read. Split from main.js (HOU-ARCH-001).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isPermissionAllowed } from '../shared/permissions.js';
import { fileListing, isLocalFileUrl } from '../shared/url.js';

/** A folder listing is plain HTML the page can't script or style from outside. */
const LISTING_CSP = "default-src 'none'; style-src 'unsafe-inline'";

/**
 * A tab's file: request, a page's image as much as a navigation. One naming a host (an SMB sign-in
 * that sends the user's NTLM hash) is refused, a folder gets a plain listing, and anything else is
 * read as Chromium would (`passthrough`).
 * @param {Request} req
 * @param {(req: Request) => Promise<Response>} passthrough
 */
export async function fileResponse(req, passthrough) {
  if (!isLocalFileUrl(req.url)) return new Response(null, { status: 403 });
  const where = fileURLToPath(req.url);
  if (fs.statSync(where, { throwIfNoEntry: false })?.isDirectory()) {
    const entries = (await fs.promises.readdir(where, { withFileTypes: true })).map((d) => ({ name: d.name, dir: d.isDirectory() }));
    return new Response(fileListing(req.url, entries), { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': LISTING_CSP } });
  }
  return passthrough(req);
}

/**
 * Deny-by-default permissions and the file: check on one session. Without these handlers
 * Electron grants whatever a page asks for.
 * @param {Electron.Session} ses
 * @param {(req: Request) => Promise<Response>} passthrough Chromium's own file: read
 */
export function hardenSession(ses, passthrough) {
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(isPermissionAllowed(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => isPermissionAllowed(permission));
  ses.setDevicePermissionHandler(() => false);
  ses.protocol.handle('file', (req) => fileResponse(req, passthrough));
}
