// The window's own MCP server: started once there are tabs for its tools to look at, its address and
// token handed to every terminal (so `claude` in one can reach the app), and offered to the Core's
// gateway, which serves it to sessions. A Core that starts after the app is offered it at its next
// Connections check. Split from main.js (HOU-ARCH-001).

/** @typedef {{ url: string, token: string, close: () => void }} Server */

/**
 * @param {{
 *   start: () => Promise<Server>,
 *   core: { offerMcp: (server: Server, onError: (e: unknown) => void) => Promise<boolean> },
 *   terminals: { env: Record<string, string> },
 *   onReady: (server: Server) => void,
 *   logError: (where: string, err: unknown) => void,
 *   log?: (...args: unknown[]) => void,
 *   warn?: (...args: unknown[]) => void,
 * }} deps `start`: the server, with its tools; it may fail, and the app runs without it
 */
export function createAppMcp({ start, core, terminals, onReady, logError, log = console.log, warn = console.error }) {
  /** @type {Server | null} */
  let server = null;
  let offered = false;
  /** Offer the server to the Core's gateway until it takes it. */
  const offer = () => {
    if (server && !offered) core.offerMcp(server, (e) => logError('core.offerMcp', e)).then((ok) => { offered = ok; });
  };
  const ready = start()
    .then((m) => {
      server = m;
      onReady(m);
      // HOUSTON_APP_MCP_* is the name (the window's own server; HOUSTON_MCP_* is a session's gateway). ACC_MCP_* stays one more release (HOU-DEVEX-002).
      terminals.env = { HOUSTON_APP_MCP_URL: m.url, HOUSTON_APP_MCP_TOKEN: m.token, ACC_MCP_URL: m.url, ACC_MCP_TOKEN: m.token };
      log(`[mcp] listening on ${m.url}`);
      offer();
    })
    .catch((err) => warn('[mcp] failed to start; the app runs without it:', err));
  return { ready, offer };
}
