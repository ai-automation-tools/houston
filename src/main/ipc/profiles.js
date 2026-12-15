// The profile and workspace IPC: the 🧭 menu's profiles (list, New profile, switch) and the
// workspaces (switch, add, pick a folder, remove). Switching profiles relaunches the app, so what
// would close is said first, Cancel the default (HOU-UX-012). Split from main.js (HOU-ARCH-001).
import { newProfileSpec, switchWarning } from '../../shared/profiles.js';

/** @typedef {{ id: string, displayName: string, preset?: string | null }} Profile */

/**
 * @param {{
 *   handle: (channel: string, fn: (...args: any[]) => unknown) => void,
 *   core: { call: (method: string, params?: object, timeoutMs?: number) => Promise<any> },
 *   workspaces: { info: () => unknown, switchTo: (id: string) => unknown, add: (input: unknown) => unknown, remove: (id: string) => unknown },
 *   activeProfile: () => string,
 *   pickFolder: (title: string, defaultPath?: string) => Promise<string | null>,
 *   confirm: (warn: { message: string, detail?: string, type?: 'question' | 'warning' }, yes: string) => Promise<boolean>,
 *   startFolder: () => Promise<string | undefined>,
 *   open: () => { terminals: number, devServers: number },
 *   relaunchInto: (id: string) => void,
 *   onWindows?: boolean,
 * }} deps `startFolder`: where the folder dialog opens; `open`: what a switch would close; `relaunchInto`: restart in that profile
 */
export function registerProfileIpc({ handle, core, workspaces, activeProfile, pickFolder, confirm, startFolder, open, relaunchInto, onWindows = process.platform === 'win32' }) {
  /** The active profile and the Core's list, for the 🧭 menu and Settings. The list is just the active one when the Core is down. */
  const profileInfo = async () => {
    const id = activeProfile();
    const list = onWindows ? await core.call('profile.list', {}, 3000).catch(() => null) : null;
    const all = /** @type {Profile[]} */ (list ?? [{ id, displayName: id }]).map((p) => ({ id: p.id, displayName: p.displayName, preset: p.preset ?? null }));
    return { active: id, name: all.find((p) => p.id === id)?.displayName ?? id, list: all };
  };
  handle('workspace:info', () => workspaces.info());
  handle('profile:info', () => profileInfo());
  // New profile in the 🧭 menu (HOU-UX-001): the id comes from the name, so the dialog never asks for one.
  handle('profile:create', async (input) => {
    const known = await core.call('profile.list');
    return core.call('profile.create', newProfileSpec(input ?? {}, known.map((/** @type {Profile} */ p) => p.id)));
  });
  // Switching relaunches: every file, the browser partition and every Core query start over in the new profile.
  handle('profile:switch', async (id) => {
    const want = String(id);
    if (want === activeProfile()) return false;
    const known = await core.call('profile.list').catch(() => []);
    const target = known.find((/** @type {Profile} */ p) => p.id === want);
    if (!target) throw new Error(`The Core has no profile ${want}. Make one with New profile in the 🧭 menu.`);
    const warn = switchWarning({ name: target.displayName ?? want, ...open() });
    if (warn && !(await confirm({ type: 'question', ...warn }, 'Switch and restart'))) return false;
    relaunchInto(want);
    return true;
  });
  handle('workspace:switch', (id) => workspaces.switchTo(String(id)));
  handle('workspace:add', (input) => workspaces.add(input));
  // Add a workspace (Home, the 🧭 menu): Windows' own folder dialog, opened in the sidebar's first
  // folder. Only the folder the user picks comes back; workspace:add checks it again.
  handle('workspace:pick', async () => pickFolder('Open a folder as a workspace', await startFolder()));
  handle('workspace:remove', (id) => workspaces.remove(String(id)));
  return { profileInfo };
}
