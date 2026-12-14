// The Connections view, the Health page (acc://health/) and the diagnostics bundle: each service's
// row (the Core, Hub, Cronsole, each shell, the chat model, the MCP server), the Core's own checks
// and the versions. Split from main.js (HOU-ARCH-001); the rows and the bundle text are shared/.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { tailLines } from '../../core/health.js';
import { chatRow, coreRow, cronsoleRow, hubRow, mcpRow, shellRows } from '../shared/connections.js';
import { docPage, escapeHtml } from '../shared/docs.js';
import { bundleName, coreHealthRows, diagnosticsBundle, healthBody } from '../shared/health.js';
import { appSecretValues, childEnv } from './env.js';

const execFileAsync = promisify(execFile);
/** core.log and app.log lines a diagnostics bundle keeps. */
const LOG_LINES = 200;

/**
 * @param {{
 *   core: any, hub: any, cron: any, terminals: any, conversation: { info: () => any },
 *   mcp: () => any, offerMcp: () => void, activeProfile: () => string,
 *   root: string, version: string, userData: string,
 * }} deps `mcp`: the window's MCP server once it listens, else null; `root`: the app's folder
 */
export function createHealth({ core, hub, cron, terminals, conversation, mcp, offerMcp, activeProfile, root, version, userData }) {
  /**
   * The Connections rows. Given a row's id it checks that one again (Retry), given a group ('shells') every row in it, and with none, all of them.
   * @param {string} [id]
   */
  const connectionRows = async (id) => {
    const want = (/** @type {string} */ key) => !id || id === key || (key === 'shells' && String(id).startsWith('shell:'));
    const cronRow = async () => {
      const info = cron.info();
      if (!info.configured) return cronsoleRow(info, null);
      try {
        return cronsoleRow(info, { count: (await cron.tasks()).length });
      } catch (err) {
        return cronsoleRow(info, { error: err instanceof Error ? err.message : String(err) });
      }
    };
    const groups = await Promise.all([
      want('core') ? core.status().then((/** @type {any} */ s) => { if (s && !('error' in s)) offerMcp(); return [coreRow(s)]; }) : [],
      want('hub') ? hub.health().then((/** @type {any} */ h) => [hubRow(h)]) : [],
      want('cronsole') ? cronRow().then((r) => [r]) : [],
      want('shells') ? shellRows(terminals.rescanShells()) : [],
      want('chat') ? [chatRow(conversation.info())] : [],
      want('mcp') ? [mcpRow(mcp())] : [],
    ]);
    return groups.flat().filter((r) => !id || r.id === id || (id === 'shells' && r.id.startsWith('shell:')));
  };

  /** @param {number} [log] core.log lines to ask the Core for */
  const coreHealth = (log = 0) => (process.platform !== 'win32' ? Promise.resolve(null)
    : core.call('core.health', { log }, 30_000).catch((/** @type {Error & { code?: string }} */ e) => ({ error: e.message, code: e.code })));
  // The commit it runs from: there are no tagged versions yet, so the version alone says little (HOU-RELEASE-002).
  // An installed build has no .git: npm run dist stamps buildCommit into its package.json (ADR-006).
  const built = /** @type {{ buildCommit?: string }} */ (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))).buildCommit;
  const commit = () => (built ? Promise.resolve(built) : execFileAsync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { env: childEnv(process.env), windowsHide: true, timeout: 5000 })
    .then(({ stdout }) => stdout.trim(), () => 'unknown'));
  /** @param {number} [log] */
  const snapshot = async (log = 0) => {
    const [rows, h, sha] = await Promise.all([connectionRows(), coreHealth(log), commit()]);
    const info = {
      Houston: `${version} (${sha})`, Electron: process.versions.electron, Chromium: process.versions.chrome, Node: process.versions.node,
      Windows: `${os.version()} (${os.release()})`, Profile: activeProfile(), 'Data folder': userData,
      Licence: 'GPL-3.0-or-later; third-party licences in THIRD_PARTY_NOTICES.txt on each release, or npm run notices',
    };
    return { app: info, rows: [...rows, ...coreHealthRows(h)], core: h };
  };

  return {
    connectionRows,
    /** The Health page. */
    page: async () => docPage({ title: 'Health', trail: 'Houston › Health', body: healthBody(await snapshot(), escapeHtml, { home: os.homedir(), secrets: appSecretValues() }) }),
    /** Write the diagnostics bundle, with home and secrets taken out; its path. */
    saveDiagnostics: async () => {
      const now = new Date();
      const { app: info, rows, core: h } = await snapshot(LOG_LINES);
      const text = diagnosticsBundle({
        created: now.toISOString(), app: info, rows, core: h, appLog: tailLines(path.join(userData, 'logs', 'app.log'), LOG_LINES),
      }, { home: os.homedir(), secrets: appSecretValues() });
      const dir = path.join(userData, 'diagnostics');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, bundleName(now));
      fs.writeFileSync(file, text);
      return file;
    },
  };
}
