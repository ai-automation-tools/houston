// The chat panel's IPC (each workspace's conversations, conversations.js) and the MCP panel's: its
// call log, the agent work behind the confirm bar, the runs, and the bar's answer. Split from main.js (HOU-ARCH-001).

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   chats: { conversation: { info: () => unknown, attach: (kind: unknown) => unknown, send: (text: unknown, ids: unknown) => unknown, stop: () => unknown },
 *            list: (query: unknown) => unknown, create: () => unknown, open: (id: unknown) => unknown, rename: (id: unknown, name: unknown) => unknown, remove: (id: unknown) => unknown },
 *   callLog: { entries: unknown },
 *   activity: () => unknown,
 *   runs: (query: unknown) => unknown,
 *   confirmations: { settle: (id: number, yes: boolean) => unknown },
 * }} deps
 */
export function registerChatIpc({ handle, chats, callLog, activity, runs, confirmations }) {
  const { conversation } = chats;
  handle('chat:info', () => conversation.info());
  handle('chat:attach', (kind) => conversation.attach(kind));
  handle('chat:send', (text, ids) => conversation.send(text, ids));
  handle('chat:stop', () => conversation.stop());
  handle('chat:list', (query) => chats.list(query));
  handle('chat:new', () => chats.create());
  handle('chat:open', (id) => chats.open(id));
  handle('chat:rename', (id, name) => chats.rename(id, name));
  handle('chat:delete', (id) => chats.remove(id));

  handle('mcp:log', () => callLog.entries);
  handle('activity:list', () => activity());
  handle('runs:list', (query) => runs(query));
  // Only a real yes allows: anything else the window sends is a no.
  handle('mcp:answer', (id, answer) => confirmations.settle(Number(id), answer === true));
}
