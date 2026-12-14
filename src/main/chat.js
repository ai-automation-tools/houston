// The chat panel's one conversation, held in the main process so the API key never
// reaches the shell UI. The turn logic is in src/shared/chat.js; tools go through the
// app's MCP server, so every call the chat makes is logged like any other client's.
// The open conversation is saved after every turn and loaded again whenever the
// workspace or the open conversation changes (main.js holds which one that is).

import { ATTACH_TOOLS, chatAttach, chatConfig, chatText, mcpClient, messagesApi, runTurn, transcript, trayItem } from '../shared/chat.js';
import { env } from './env.js';

/**
 * @typedef {import('../shared/chat.js').Message} Message
 * @param {{
 *   mcp: () => { url: string, token: string } | null,
 *   send: (channel: string, ...args: unknown[]) => void,
 *   load: () => Message[],
 *   save: (messages: Message[]) => void,
 *   attachRead: (tool: 'read_tab' | 'terminal_read') => Promise<unknown>,
 * }} opts
 */
export function chat({ mcp, send, load, save, attachRead }) {
  /** @type {Message[]} */
  let messages = load();
  let busy = false;
  /** The running turn's Stop. @type {AbortController | null} */
  let stopper = null;
  /** The context tray: attachments read but not sent yet, by id. What's here is what goes. @type {Map<number, { kind: string, text: string, isError: false }>} */
  const tray = new Map();
  let trayId = 0;

  /** Saving is best-effort: a full disk shouldn't turn an answered message into an error. */
  const persist = () => {
    try {
      save(messages);
    } catch (err) {
      console.error('[chat] could not save the conversation:', err);
    }
  };

  return {
    /** What the panel needs to know: the model, or which variables to set, and the saved conversation. Never the key. */
    info() {
      const { model, missing } = chatConfig(env);
      return { model, missing, mcp: Boolean(mcp()), history: transcript(messages) };
    },

    /**
     * + page or + terminal: read it now, through read_tab or terminal_read, and keep the
     * snapshot for the next message. The click on + is the user's consent, so the read
     * goes straight to the tool (`attachRead`), not through the MCP server, where the user's
     * own tab would ask and their own terminal would be refused (HOU-SEC-001, HOU-SEC-002). A second read of the
     * same kind replaces the first. Returns what the tray shows, the exact text included.
     * @param {unknown} kind
     */
    async attach(kind) {
      const [k] = chatAttach([kind]);
      if (!k) throw new Error('Attachments are page and terminal only.');
      /** @type {{ text: string, isError: boolean }} */
      let out;
      try {
        out = { text: JSON.stringify(await attachRead(ATTACH_TOOLS[k])), isError: false };
      } catch (err) {
        throw new Error(`Couldn't attach the ${k}: ${err instanceof Error ? err.message : err}`);
      }
      for (const [id, t] of tray) if (t.kind === k) tray.delete(id);
      const id = ++trayId;
      tray.set(id, { kind: k, text: out.text, isError: false });
      return { id, ...trayItem(k, out.text) };
    },

    /** @param {unknown} input @param {unknown} [ids] the tray rows still showing, in order */
    async send(input, ids = []) {
      const text = chatText(input);
      if (!Array.isArray(ids) || ids.some((id) => !tray.has(id))) throw new Error('An attachment is no longer in the tray; add it again.');
      const { apiKey, model, missing } = chatConfig(env);
      if (missing.length) throw new Error(`Set ${missing.join(' and ')} in .env, then restart the app.`);
      const server = mcp();
      if (!server) throw new Error("The app's MCP server isn't running, so the chat has no tools.");
      if (busy) throw new Error('Wait for the answer to the last message.');
      const attached = [...new Set(ids)].map((id) => /** @type {{ kind: string, text: string, isError: false }} */ (tray.get(id)));
      tray.clear();
      busy = true;
      const ctrl = new AbortController();
      stopper = ctrl;
      try {
        const client = mcpClient(server.url, server.token);
        await runTurn({
          messages,
          text,
          attached,
          model,
          tools: await client.list(ctrl.signal),
          post: messagesApi(apiKey),
          callTool: (name, args, signal) => client.call(name, args, signal),
          onEvent: (e) => send('chat:event', e),
          signal: ctrl.signal,
        });
      } catch (err) {
        if (!ctrl.signal.aborted) throw err;
        send('chat:event', { type: 'note', text: 'Stopped. A command that had already started keeps running in its terminal.' });
      } finally {
        busy = false;
        stopper = null;
        persist();
      }
    },

    /** The Stop button: aborts the model request and any tool call, which withdraws a pending confirm bar. */
    stop() {
      stopper?.abort();
    },

    get busy() {
      return busy;
    },

    /** Load the conversation again, after the workspace or the open conversation changed. */
    reload() {
      if (busy) throw new Error('Wait for the answer to the last message, or press Stop.');
      messages = load();
      tray.clear();
    },
  };
}
