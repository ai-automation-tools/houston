// The remote window's rules (ADR-007): which window calls a paired device may make, the checks
// every request passes, how long an unlock lasts, pairing codes and the settings the window
// saves. No Node or DOM imports: the main process and the tests use it.

/**
 * Every IPC channel the window uses, by class. `look` reads, `act` is the operator's own hands
 * (as at the PC), `elevated` needs a passkey step-up per call, `pc` never crosses the wire.
 * A channel missing here is refused, and a test fails until it's classified.
 * @type {Readonly<Record<string, 'look' | 'act' | 'elevated' | 'pc'>>}
 */
export const CHANNEL_CLASS = Object.freeze({
  'activity:list': 'act', 'agents:info': 'look', 'agents:plan': 'look', 'app:info': 'look', 'app:shells': 'look',
  'approvals:list': 'look', 'bookmarks:get': 'look', 'chat:info': 'act', 'chat:list': 'act', 'connections:check': 'act',
  'cronsole:grant': 'look', 'cronsole:history': 'look', 'cronsole:info': 'look', 'cronsole:tasks': 'look', 'dev:info': 'look',
  'feed:list': 'look', 'git:status': 'look', 'home:info': 'look', 'hub:health': 'look', 'hub:scan': 'look', 'hub:webmarks': 'look',
  'integrations:info': 'look', 'logs:explain': 'look', 'logs:query': 'look', 'mcp:log': 'act', 'news:list': 'look',
  'prefs:get': 'look', 'prefs:hub': 'look', 'profile:info': 'look', 'recent:list': 'look', 'remote:devices': 'look', 'runs:list': 'look',
  'workspace:info': 'look',

  'agents:open': 'act', 'agents:start': 'act', 'agents:stop': 'act', 'agents:stopAll': 'act', 'bookmarks:do': 'act',
  'chat:attach': 'act', 'chat:delete': 'act', 'chat:new': 'act', 'chat:open': 'act', 'chat:rename': 'act', 'chat:send': 'act', 'chat:stop': 'act',
  'dev:restart': 'act', 'dev:start': 'act', 'dev:stop': 'act', 'feed:bookmark': 'act', 'hub:open': 'act',
  'recent:add': 'act', 'recent:clear': 'act',
  // A device may take its own access away, or everyone's, but never give any.
  'remote:revoke': 'act', 'remote:turnOff': 'act',
  'tabs:activate': 'act', 'tabs:close': 'act', 'tabs:command': 'act', 'tabs:create': 'act', 'tabs:find': 'act', 'tabs:mute': 'act', 'tabs:navigate': 'act',
  'tabs:openExternal': 'act', 'tabs:order': 'act', 'tabs:pin': 'act', 'tabs:stopFind': 'act',
  'term:active': 'act', 'term:create': 'act', 'term:kill': 'act', 'term:list': 'act', 'term:resize': 'act', 'term:share': 'act', 'term:write': 'act',
  'workspace:add': 'act', 'workspace:remove': 'act', 'workspace:switch': 'act',

  'agents:create': 'elevated', 'agents:lifecycle': 'elevated', 'approvals:decide': 'elevated', 'feed:discover': 'elevated',
  'integrations:deleteSecret': 'elevated', 'integrations:disable': 'elevated', 'integrations:install': 'elevated', 'integrations:pauseGrant': 'elevated',
  'integrations:pin': 'elevated', 'integrations:remove': 'elevated', 'integrations:resumeGrant': 'elevated', 'integrations:reviewMemory': 'elevated',
  'integrations:revokeGrant': 'elevated', 'mcp:answer': 'elevated', 'prefs:hub-depth': 'elevated', 'prefs:hub-folder': 'elevated',
  'prefs:restart': 'elevated', 'prefs:set': 'elevated', 'profile:create': 'elevated', 'profile:switch': 'elevated',

  // Windows' own dialogs, native menus and the PC's tab views open on the PC's screen; the remote
  // window's own settings decide who gets in, so a stolen device can't change them.
  'agents:pickFolder': 'pc', 'downloads:show': 'pc', 'ext:list': 'pc', 'menu:popup': 'pc', 'prefs:hub-import': 'pc',
  'tabs:bounds': 'pc', 'tabs:hidden': 'pc', 'workspace:pick': 'pc',
  // The PC's window state: a device opening the window must not restore the PC's tabs or save its own
  // panel sizes over the PC's.
  'layout:save': 'pc', 'tabs:restore': 'pc',
  'remote:info': 'pc', 'remote:configure': 'pc', 'remote:pair': 'pc', 'remote:signOutAll': 'pc',
});

/** The events main sends the window, by the class that may see them. Unlisted events aren't sent. */
export const EVENT_CLASS = Object.freeze({
  'activity:changed': 'act', 'agents:changed': 'look', 'agents:stopped': 'look', 'approvals:changed': 'look', 'chat:event': 'act',
  'dev:changed': 'look', 'downloads:event': 'look', 'hub:changed': 'look', 'mcp:cancel': 'look', 'mcp:confirm': 'act', 'mcp:logged': 'act',
  'recent:changed': 'look', 'runs:changed': 'look', 'tab:activated': 'look', 'tab:closed': 'look', 'tab:created': 'look',
  'tab:found': 'look', 'tab:update': 'look', 'workspace:changed': 'look',
  'term:data': 'act', 'term:exit': 'act', 'term:opened': 'act',
  // remote:changed carries the pairing code: a device must never see it, or it could pair another.
  'a11y:changed': 'pc', 'remote:changed': 'pc', 'shortcut': 'pc',
});

/** What this build serves: all three classes since R4 (ROADMAP Milestone R); *elevated* only with a passkey step-up per call. */
// *look* holds no tool-call arguments, asked commands or chat text (they can carry secrets) and starts
// no probe: those are *act*.
export const SERVED = Object.freeze(new Set(['look', 'act', 'elevated']));

/** Why a class isn't served, for the refusal the remote window shows. */
export const REFUSED_WHY = Object.freeze({
  pc: 'Only at the PC.',
  unknown: 'Not a call the remote window knows.',
});

/**
 * Whether a channel may be called remotely, with its class, or the reason it's refused.
 * @param {unknown} channel
 * @returns {{ ok: boolean, cls: string, why?: string }}
 */
export function channelAccess(channel) {
  const cls = typeof channel === 'string' && Object.hasOwn(CHANNEL_CLASS, channel) ? CHANNEL_CLASS[channel] : 'unknown';
  if (SERVED.has(cls)) return { ok: true, cls };
  return { ok: false, cls, why: REFUSED_WHY[/** @type {keyof typeof REFUSED_WHY} */ (cls)] };
}

/** Whether an event goes to the remote window. @param {string} channel */
export const eventServed = (channel) => Object.hasOwn(EVENT_CLASS, channel) && SERVED.has(EVENT_CLASS[/** @type {keyof typeof EVENT_CLASS} */ (channel)]);

export const IDLE_MS = 15 * 60_000;
export const UNLOCK_MAX_MS = 8 * 60 * 60_000;
export const DEVICE_TTL_MS = 30 * 24 * 60 * 60_000;
export const CODE_TTL_MS = 2 * 60_000;
export const CHALLENGE_TTL_MS = 2 * 60_000;
export const LOCKOUT_FAILURES = 5;
/** A step-up is good for its one call for this long (ADR-007); a device may have this many waiting. */
export const STEP_UP_TTL_MS = 60_000;
export const STEP_UPS_PER_DEVICE = 4;
export const CODE_TRIES = 5;
export const BODY_MAX = 1024 * 1024;
/** Calls a device may make, as a burst and per second after it. */
// Typing goes through it (batched every 16 ms by the remote window), so it allows a fast typist plus
// the window's own calls.
export const CALL_BURST = 120;
export const CALLS_PER_SECOND = 60;
/** Refusals logged a minute, so forged requests can't flood remote.log. */
export const REFUSALS_LOGGED_PER_MINUTE = 30;
export const DEFAULT_PORT = 47821;
export const COOKIE = '__Host-houston';

/**
 * Whether an unlock still holds: 15 minutes without a request, or 8 hours at most.
 * @param {{ unlockedAt?: number, lastActive?: number } | undefined} u @param {number} now
 */
export const unlocked = (u, now) => Boolean(u?.unlockedAt && u.lastActive
  && now - u.lastActive < IDLE_MS && now - u.unlockedAt < UNLOCK_MAX_MS);

/** A paired device that may still unlock: not locked out, not expired. @param {{ expires: number, locked?: boolean }} d @param {number} now */
export const deviceLive = (d, now) => !d.locked && d.expires > now;

/**
 * The checks before anything else (ADR-007): the Host, the tailnet login, and that a POST or the
 * event stream came from the remote window's own page. The device cookie is checked by the server.
 * Returns why it's refused, or null.
 * @param {{ method: string, path: string, host?: string, login?: string, origin?: string, fetchSite?: string }} req
 * @param {{ host: string, login: string }} config
 */
export function requestRefusal(req, config) {
  if (!config.host || !config.login) return 'no host name or login set';
  const host = (req.host ?? '').toLowerCase().replace(/:443$/, '');
  if (host !== config.host) return 'wrong Host';
  if ((req.login ?? '').toLowerCase() !== config.login) return 'not the allowed Tailscale login';
  const origin = `https://${config.host}`;
  if (req.method === 'POST' && req.origin !== origin) return 'wrong Origin';
  // An EventSource on the same origin sends no Origin header; Fetch Metadata says where it came from.
  if (req.path === '/api/events') {
    const crossSite = req.origin !== undefined ? req.origin !== origin : req.fetchSite !== undefined && req.fetchSite !== 'same-origin';
    if (crossSite) return 'wrong Origin';
  }
  return null;
}

/**
 * The device cookie's value from a Cookie header, or ''.
 * @param {string | undefined} header
 */
export function cookieToken(header) {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === COOKIE) return part.slice(at + 1).trim();
  }
  return '';
}

/** @param {string} token @param {number} maxAgeMs */
export const setCookie = (token, maxAgeMs) => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}`;

// Crockford's base32 without I, L, O and U: nothing to misread off a screen.
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A one-time pairing code, shown as XXXX-XXXX. @param {(n: number) => Uint8Array} [random] */
export function pairCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const s = [...random(8)].map((b) => CODE_ALPHABET[b % 32]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Whether a typed code is this one: case, spaces and the dash don't matter; compared in constant time. @param {unknown} typed @param {string} code */
export function codeMatches(typed, code) {
  const a = String(typed ?? '').toUpperCase().replace(/[\s-]/g, '');
  const b = code.replace('-', '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a.charCodeAt(i) || 0) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A device's name as its owner typed it: 1 to 40 visible characters. @param {unknown} input */
export function deviceName(input) {
  const name = String(input ?? '').trim();
  if (!name || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) throw new Error('A device name is 1 to 40 characters.');
  return name;
}

/**
 * The remote window's settings, checked before they're saved. The MagicDNS name and the login are
 * lowercased; the port is 1024 to 65535.
 * @param {unknown} input
 * @returns {{ enabled: boolean, port: number, host: string, login: string }}
 */
export function remoteConfig(input) {
  const o = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {});
  const port = o.port === undefined || o.port === '' ? DEFAULT_PORT : Number(o.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port is a whole number from 1024 to 65535.');
  const host = String(o.host ?? '').trim().toLowerCase();
  if (host && !/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    throw new Error("The host name is the PC's MagicDNS name, such as my-pc.tail1234.ts.net.");
  }
  const login = String(o.login ?? '').trim().toLowerCase();
  if (login && (login.length > 254 || /[\s\p{Cc}]/u.test(login))) throw new Error('The login is your Tailscale login, such as you@github.');
  const enabled = o.enabled === true;
  if (enabled && (!host || !login)) throw new Error('Set the host name and the login before turning the remote window on.');
  return { enabled, port, host, login };
}

/** The line `tailscale serve` needs, for Settings to show. @param {number} port */
export const serveCommand = (port) => `tailscale serve --bg --https=443 http://127.0.0.1:${port}`;

/**
 * One line of logs/remote.log. Never a call's arguments: keystrokes and prompts can hold secrets.
 * @param {{ time: string, device?: string, channel?: string, cls?: string, outcome: string }} e
 */
export const remoteLogLine = (e) => `${JSON.stringify({ time: e.time, device: e.device ?? null, channel: e.channel ?? null, class: e.cls ?? null, outcome: e.outcome })}\n`;

/** What the PC's notification says a device did, for the elevated calls an operator would recognise. */
const ELEVATED_WHAT = /** @type {Record<string, string>} */ ({
  'mcp:answer': "answered an agent's command", 'approvals:decide': 'answered an approval card', 'agents:create': 'created an agent',
  'agents:lifecycle': 'changed an agent', 'integrations:install': 'installed an MCP server', 'integrations:remove': 'removed an MCP server',
  'integrations:deleteSecret': 'deleted a secret', 'prefs:set': 'changed a setting', 'prefs:restart': 'restarted Houston',
  'profile:switch': 'switched profile', 'profile:create': 'created a profile',
});
/** @param {string} channel */
export const elevatedWhat = (channel) => ELEVATED_WHAT[channel] ?? `ran ${channel}`;
