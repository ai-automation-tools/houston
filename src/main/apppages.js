// The app's own pages: what each acc:// host renders (docs.js serves them in the browse session,
// and src/shared/url.js says which may open which), and the Settings page's data. Split from main.js (HOU-ARCH-001).
import { docPage, escapeHtml } from '../shared/docs.js';
import { projectsBody, projectsData } from '../shared/projects.js';
import { settingsBody } from '../shared/scopes.js';

/** @typedef {(url: string) => unknown} Render */

/**
 * The acc://settings/ page: every control, its value now, its scope and where it's changed.
 * @param {{
 *   store: { settings: () => { quickLinks: unknown[], newsSources: unknown[], feedIndex: unknown }, layout: () => { bookmarkSource: unknown, adBlock: boolean, closeToTray: boolean } },
 *   chat: () => unknown, cronsole: () => unknown, mcpUrl: () => string,
 *   workspace: () => { count: number, name: string, folder: string, tabs: number, terminals: number },
 *   coreSettings: () => Promise<unknown>, profileInfo: () => Promise<unknown>,
 *   remote?: () => { enabled: boolean, host: string, devices: number } | undefined,
 * }} deps `workspace`: the active one, with how many workspaces there are; `remote`: the remote window's state (ADR-007)
 */
export function createSettings({ store, chat, cronsole, mcpUrl, workspace, coreSettings, profileInfo, remote = () => undefined }) {
  const data = async () => {
    const settings = store.settings();
    const layout = store.layout();
    const { count, ...ws } = workspace();
    return {
      quickLinks: settings.quickLinks.length, newsSources: settings.newsSources.length, feedIndex: settings.feedIndex, bookmarkSource: layout.bookmarkSource,
      adBlock: layout.adBlock, closeToTray: layout.closeToTray,
      chat: chat(), cronsole: cronsole(), mcpUrl: mcpUrl(),
      workspaces: count,
      workspace: ws,
      core: await coreSettings(),
      profile: await profileInfo(),
      remote: remote(),
    };
  };
  const page = async () => docPage({ title: 'Settings', trail: 'Houston › Settings', body: settingsBody(await data(), escapeHtml) });
  return { data, page };
}

/**
 * Each acc:// host's title and renderer.
 * @param {{
 *   cron: { page: Render }, devs: { page: Render }, tracker: { page: Render }, health: () => { page: () => unknown },
 *   gitDiff: (folder: string | undefined, url: string) => unknown, folder: () => string | undefined,
 *   transcriptPage: Render, sessionPage: Render, identitiesPage: () => unknown, settingsPage: () => unknown,
 *   hub: { overview: () => Promise<any> }, now?: () => number,
 * }} deps `health`: a getter, since the Health page is made after the pages are served
 */
export function appPages({ cron, devs, tracker, health, gitDiff, folder, transcriptPage, sessionPage, identitiesPage, settingsPage, hub, now = Date.now }) {
  return {
    run: { title: 'Cronsole run', render: (/** @type {string} */ url) => cron.page(url) },
    git: { title: 'Git diff', render: (/** @type {string} */ url) => gitDiff(folder(), url) },
    dev: { title: 'Dev server', render: async (/** @type {string} */ url) => devs.page(url) },
    runlog: { title: 'Run', render: async (/** @type {string} */ url) => tracker.page(url) },
    transcript: { title: 'Transcript', render: transcriptPage },
    session: { title: 'Session', render: sessionPage },
    settings: { title: 'Settings', render: () => settingsPage() },
    health: { title: 'Health', render: () => health().page() },
    identities: { title: 'Identity Center', render: () => identitiesPage() },
    projects: { title: 'Projects', render: async () => docPage({ title: 'Projects', trail: 'Houston › Projects', body: projectsBody(projectsData(await hub.overview()), escapeHtml, now()) }) },
  };
}
