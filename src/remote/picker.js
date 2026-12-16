// The remote window's folder picker (ADR-007, R3): what workspace.pick() and agents.pickFolder() open
// there, in place of Windows' folder dialog, which would open on the PC's screen. It offers the
// folders of the sidebar's Files tree (hub.scan), filtered as you type; nothing outside the tree.

import { folderChoices } from '../shared/tree.js';

/**
 * @param {{ hub: { scan: () => Promise<any> } }} acc the remote window's API
 * @param {string} title what the folder is for
 * @returns {Promise<string | null>} the folder's path on the PC, or null when cancelled
 */
export async function pickFolder(acc, title) {
  const scan = await acc.hub.scan();
  const dlg = document.createElement('dialog');
  dlg.className = 'folder-picker';
  dlg.setAttribute('closedby', 'any');
  const heading = Object.assign(document.createElement('h2'), { id: 'folder-picker-title', textContent: title });
  dlg.setAttribute('aria-labelledby', heading.id);
  const filter = Object.assign(document.createElement('input'), { type: 'search', placeholder: 'Filter folders', autocomplete: 'off', spellcheck: false });
  filter.setAttribute('aria-label', 'Filter folders');
  filter.setAttribute('aria-controls', 'folder-picker-list');
  const list = Object.assign(document.createElement('ul'), { id: 'folder-picker-list' });
  list.setAttribute('aria-label', 'Folders');
  const none = Object.assign(document.createElement('p'), { className: 'pref-hint', textContent: 'No folder in the Files tree matches.' });
  const cancel = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Cancel' });
  dlg.append(heading, filter, list, none, cancel);

  return new Promise((resolve) => {
    let picked = /** @type {string | null} */ (null);
    const show = () => {
      const rows = folderChoices(scan, filter.value).map((f) => {
        const b = Object.assign(document.createElement('button'), { type: 'button', title: f.dir });
        b.append(Object.assign(document.createElement('b'), { textContent: f.name }));
        if (f.trail) b.append(Object.assign(document.createElement('span'), { textContent: f.trail }));
        b.addEventListener('click', () => { picked = f.dir; dlg.close(); });
        const li = document.createElement('li');
        li.append(b);
        return li;
      });
      list.replaceChildren(...rows);
      none.hidden = rows.length > 0;
    };
    filter.addEventListener('input', show);
    cancel.addEventListener('click', () => dlg.close());
    dlg.addEventListener('close', () => { dlg.remove(); resolve(picked); });
    show();
    document.body.append(dlg);
    dlg.showModal();
  });
}
