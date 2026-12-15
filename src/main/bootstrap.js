// What the app sets up before its window: which data folder it runs on, a smoke run's switches, the
// app folder restricted to the operator, and the key that pairs this window with the Core
// (HOU-SEC-004). Electron's pieces come in as parameters. Split from main.js (HOU-ARCH-001).
import path from 'node:path';
import { secureDirOnce } from '../../core/acl.js';
import { renamedWarnings } from './env.js';
import { windowKeyLoader } from './window-key.js';

/**
 * A smoke run keeps painting and running timers while its window is covered or minimized, so its
 * checks don't depend on the desktop being left alone. The real app keeps Chromium's throttling.
 */
export const SMOKE_SWITCHES = ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows', 'disable-background-timer-throttling'];

/**
 * The data folder: HOUSTON_USER_DATA (or its old name ACC_USER_DATA) runs on another profile, as npm
 * run smoke's throwaway one does. It keeps its first name while the app is called Houston, until the
 * move is decided before the installer (HOU-DEVEX-002). A smoke run's downloads stay in its profile.
 * @param {Record<string, string | undefined>} env @param {string} appData
 * @returns {{ userData: string, downloads: string | null }}
 */
export function dataFolders(env, appData) {
  const userData = env.HOUSTON_USER_DATA || env.ACC_USER_DATA || path.join(appData, 'ai-command-center');
  return { userData, downloads: env.ACC_SMOKE_DIR ? path.join(userData, 'downloads') : null };
}

/**
 * The MCP server's token goes in the app folder (mcp.json), and its settings say what terminals run.
 * It inherits %APPDATA%'s access, which can name other local accounts, so it becomes the operator's
 * alone, as the Core's folder is. Renamed environment variables are logged with it.
 * @param {{ userData: string, log: (line: string) => void, logError: (where: string, err: unknown) => void, secure?: (dir: string) => boolean, warnings?: string[], now?: () => Date }} deps
 */
export function secureAppFolder({ userData, log, logError, secure = secureDirOnce, warnings = renamedWarnings, now = () => new Date() }) {
  try {
    if (secure(userData)) log(`${now().toISOString()} acl restricted the app folder to the operator and SYSTEM\n`);
    for (const w of warnings) log(`${now().toISOString()} env ${w}\n`);
  } catch (err) { logError('acl', err); }
}

/**
 * The key that pairs this window with the Core (HOU-SEC-004). A key that can't be read is logged
 * once and calls go without it: the window then can't answer approvals, and says so.
 * @param {{ core: { useWindowKey: (get: () => Promise<string | undefined>) => void }, userData: string, storage: any, logError: (where: string, err: unknown) => void, loader?: typeof windowKeyLoader }} deps
 */
export function pairWithCore({ core, userData, storage, logError, loader = windowKeyLoader }) {
  const loadKey = loader({ file: path.join(userData, 'core-window.key'), storage });
  let logged = false;
  core.useWindowKey(() => loadKey().catch((err) => { if (!logged) { logged = true; logError('window-key', err); } return undefined; }));
}
