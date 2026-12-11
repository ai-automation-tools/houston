// The sidebar's twelve tabs in four sections, one shown at a time (audit 2026-12-09, HOU-UX-014).
// Each tab stays a tab: Ctrl+K's "Show …" actions and a tab's own shortcut still reach it,
// and showing one switches to its section.

/** @type {readonly { id: string, label: string, tabs: readonly string[] }[]} */
export const SIDE_GROUPS = [
  { id: 'work', label: 'Work', tabs: ['files', 'git', 'dev'] },
  { id: 'browse', label: 'Browse', tabs: ['bookmarks', 'recent', 'news', 'feed'] },
  { id: 'agents', label: 'Agents', tabs: ['agents', 'mcp', 'logs', 'integrations'] },
  { id: 'schedule', label: 'Schedule', tabs: ['cron'] },
];

/** The section a tab is in; an unknown tab is in Work. @param {string} panel */
export const groupOf = (panel) => SIDE_GROUPS.find((g) => g.tabs.includes(panel))?.id ?? 'work';
