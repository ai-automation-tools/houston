// The chat panel's conversations: Claude with the window's MCP server as its tools. Each workspace
// has its own (shared/conversations.js); `convs.active` is the open one, null for a new one until
// its first message. Split from main.js (HOU-ARCH-001); the turn itself is chat.js.
import { conversationText, isConversationId, removeConversation, renameConversation, searchConversations, titleFrom, touchConversation } from '../shared/conversations.js';
import { chat as makeChat } from './chat.js';

/** @typedef {import('../shared/conversations.js').ConversationIndex} ConversationIndex */

/**
 * @param {{
 *   store: {
 *     conversations: (ws: string) => ConversationIndex, saveConversations: (ws: string, ix: ConversationIndex) => void,
 *     chat: (ws: string, id: string | null) => any[], saveChat: (ws: string, id: string, m: any[]) => void, deleteChat: (ws: string, id: string) => void,
 *   },
 *   workspace: () => string,
 *   mcp: () => any, send: (channel: string, ...args: any[]) => void, attachRead: (name: string) => Promise<unknown>,
 *   chat?: typeof makeChat,
 * }} deps `workspace`: the active workspace's id; `chat`: the turn's maker, swapped in tests
 */
export function createConversations({ store, workspace, mcp, send, attachRead, chat = makeChat }) {
  let convs = store.conversations(workspace());
  const conversation = chat({
    mcp, attachRead, send,
    load: () => store.chat(workspace(), convs.active),
    save: (/** @type {any[]} */ m) => {
      if (!m.length) return;
      convs = touchConversation(convs, m, Date.now());
      store.saveChat(workspace(), /** @type {string} */ (convs.active), m);
      store.saveConversations(workspace(), convs);
    },
  });
  /** The Chat tab's list, every word of `query` matched against names and text. @param {unknown} query */
  const list = (query) => {
    const q = typeof query === 'string' ? query.slice(0, 200) : '';
    const items = convs.list.map((e) => ({ ...e, text: q.trim() ? conversationText(store.chat(workspace(), e.id)) : '' }));
    return { active: convs.active, name: convs.list.find((e) => e.id === convs.active)?.name ?? '', list: searchConversations(items, q) };
  };
  /** Change which conversation is open, then load it; never while Claude is answering. @param {(ix: ConversationIndex) => ConversationIndex} change */
  const switchTo = (change) => {
    if (conversation.busy) throw new Error('Wait for the answer to the last message, or press Stop.');
    convs = change(convs);
    store.saveConversations(workspace(), convs);
    conversation.reload();
    return list('');
  };
  return {
    conversation,
    list,
    /** A new conversation, empty until its first message. */
    create: () => switchTo((ix) => ({ ...ix, active: null })),
    /** @param {unknown} id */
    open: (id) => switchTo((ix) => {
      if (!ix.list.some((e) => e.id === id)) throw new Error('No such conversation.');
      return { ...ix, active: /** @type {string} */ (id) };
    }),
    /** @param {unknown} id @param {unknown} name */
    rename: (id, name) => {
      convs = renameConversation(convs, id, name, isConversationId(id) ? titleFrom(store.chat(workspace(), String(id))) : '');
      store.saveConversations(workspace(), convs);
      return list('');
    },
    /** @param {unknown} id */
    remove: (id) => {
      const out = switchTo((ix) => removeConversation(ix, id));
      store.deleteChat(workspace(), String(id));
      return out;
    },
    /** The workspace changed: its conversations, and the open one loaded. */
    switched: () => { convs = store.conversations(workspace()); conversation.reload(); },
  };
}
