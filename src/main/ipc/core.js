// The IPC for the tabs the Core answers: Agents, Logs, Integrations and the approval inbox. The
// renderer names an identity, a session, a server or a grant; the Core decides. Split from main.js
// (HOU-ARCH-001).
import { unconfinedInstallWarning } from '../../shared/integrations.js';

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   agents: Record<string, (...args: any[]) => unknown>,
 *   integrations: Record<string, (...args: any[]) => any>,
 *   approvals: { list: () => unknown, decide: (id: unknown, answer: unknown) => unknown },
 *   stopAll: () => unknown,
 *   pickFolder: (title: string) => Promise<string | null>,
 *   confirm: (warn: { message: string, detail?: string }, yes: string) => Promise<boolean>,
 * }} deps `pickFolder`: Windows' own folder dialog; `confirm`: a box with Cancel first, true for `yes`
 */
export function registerCoreIpc({ handle, agents, integrations, approvals, stopAll, pickFolder, confirm }) {
  handle('agents:info', () => agents.info());
  handle('agents:start', (identity) => agents.start(identity));
  handle('agents:open', (session) => agents.open(session));
  handle('agents:stop', (session) => agents.stop(session));
  handle('agents:lifecycle', (identity, action) => agents.lifecycle(identity, action));
  handle('agents:stopAll', () => stopAll());
  handle('agents:plan', (draft) => agents.plan(draft));
  handle('agents:create', (input) => agents.create(input));
  // New agent's folder: only the folder picked comes back, and create checks it again.
  handle('agents:pickFolder', () => pickFolder('Choose the folder this agent may read and change'));
  handle('logs:query', (filter) => agents.logs(filter));
  handle('logs:explain', (req) => agents.explain(req));
  handle('integrations:info', () => integrations.info());
  handle('integrations:install', async (name) => {
    // A server that will run as you is confirmed on its own, Cancel first (HOU-SEC-004).
    const warn = unconfinedInstallWarning(await integrations.get(name));
    if (warn && !(await confirm(warn, 'Run it outside a container'))) return false;
    return integrations.install(name);
  });
  handle('integrations:pin', (name, hash) => integrations.pin(name, hash));
  handle('integrations:disable', (name) => integrations.disable(name));
  handle('integrations:remove', (name) => integrations.remove(name));
  handle('integrations:deleteSecret', (name) => integrations.deleteSecret(name));
  handle('integrations:pauseGrant', (id) => integrations.pauseGrant(id));
  handle('integrations:resumeGrant', (id) => integrations.resumeGrant(id));
  handle('integrations:revokeGrant', (id) => integrations.revokeGrant(id));
  handle('integrations:reviewMemory', (id, decision) => integrations.reviewMemory(id, decision));
  handle('approvals:list', () => approvals.list());
  handle('approvals:decide', (id, answer) => approvals.decide(id, answer));
}
