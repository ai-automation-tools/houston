// The workspace tools' IPC: the Cronsole tab (its tasks, history and the standing grant a task runs
// under), the Git tab (read-only) and the Dev tab's servers. The folder is always the active
// workspace's; the renderer names only a task, a script or a server id. Split from main.js (HOU-ARCH-001).

/** Why the Core couldn't say which standing grant a task runs under, in words for the Cronsole panel. @param {any} e */
export function grantError(e) {
  const code = e?.code;
  if (code === 'not_found') return 'the Core has no standing grant by that name';
  if (code === 'ENOENT') return 'the Houston Core is not running';
  if (code === 'unknown_method') return 'the Core runs older code: restart it';
  return e instanceof Error ? e.message : String(e);
}

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   cron: { info: () => unknown, tasks: () => unknown, history: (taskId: unknown) => unknown, grant: (taskId: unknown) => Promise<string | null> },
 *   core: { call: (method: string, params?: object) => Promise<any> },
 *   gitStatus: (folder: string) => unknown,
 *   devs: { scripts: (folder: string) => object, list: () => unknown, start: (folder: string, script: string) => unknown, stop: (id: number) => unknown, restart: (id: number) => unknown },
 *   folder: () => string,
 * }} deps
 */
export function registerToolIpc({ handle, cron, core, gitStatus, devs, folder }) {
  // Cronsole: its task list through its own MCP server, its UI in a pinned tab.
  handle('cronsole:info', () => cron.info());
  handle('cronsole:tasks', () => cron.tasks());
  handle('cronsole:history', (taskId) => cron.history(taskId));
  // The identity and standing grant a task runs under (H4): its command's --grant, then the Core's record of it.
  handle('cronsole:grant', async (taskId) => {
    const id = await cron.grant(taskId);
    if (!id) return null;
    try {
      return { id, standing: await core.call('standing.get', { id }) };
    } catch (e) {
      return { id, error: grantError(e) };
    }
  });

  // The Git tab: the active workspace's repo, read-only (src/main/git.js).
  handle('git:status', () => gitStatus(folder()));

  // The Dev tab: servers started from the active workspace's package.json scripts (src/main/devservers.js).
  handle('dev:info', () => ({ folder: folder(), ...devs.scripts(folder()), servers: devs.list() }));
  handle('dev:start', (script) => devs.start(folder(), String(script)));
  handle('dev:stop', (id) => devs.stop(Number(id)));
  handle('dev:restart', (id) => devs.restart(Number(id)));
}
